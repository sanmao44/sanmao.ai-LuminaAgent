/**
 * 长任务存储基座。
 *
 * 视频任务和高清任务的存储层原先各自复制了一份「读 JSON → 改 → 原子写回」的实现，
 * 其中串行化写入和「临时文件 + rename」是最容易写错的部分。这里抽成一份共用：
 * 只读查询按文件身份共享短时快照，事务只用锁内新读到的数据；成功写回立即使快照失效。
 * 磁盘格式（顶层数组、缩进 2、结尾换行、临时文件原子替换）与并发写入语义都保持原样。
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { resolveLocalDataDir } from './data-paths';
import { renameWithRetry, withFileLock } from './file-lock';

export { renameWithRetry } from './file-lock';

export type TaskRecord = { id: string; createdAt: string; idempotencyKey?: string };

export type TaskPageOptions<T> = {
  page?: number;
  pageSize?: number;
  /** 调用方未提供 pageSize 时的默认值。 */
  defaultPageSize?: number;
  maxPageSize?: number;
  ids?: readonly string[];
  statuses?: readonly string[];
  /** 领域过滤（按来源、关键词等），分页计算由存储层统一负责。 */
  matches?: (task: T) => boolean;
  /** 匹配后、分页前的稳定排序。 */
  compare?: (left: T, right: T) => number;
};

export type TaskPage<T> = { tasks: T[]; total: number; page: number; pageSize: number; totalPages: number };

const DATA_DIR = resolveLocalDataDir();

export function createTaskStore<T extends TaskRecord>(options: { fileName: string; fileMode?: number; maxList?: number; cacheReads?: boolean }) {
  const taskPath = path.join(DATA_DIR, options.fileName);
  const maxList = Math.max(1, options.maxList ?? 500);
  // Instance-local queuing avoids unnecessary lock contention; the filesystem
  // lock below also serializes independently loaded bundles and processes.
  let mutationChain: Promise<unknown> = Promise.resolve();

  async function readBytes() {
    try { return await readFile(taskPath); }
    catch (error) {
      if ((error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') return null;
      throw error;
    }
  }
  function parseRows(raw: Buffer | null): T[] {
    if (!raw) return [];
    // A damaged or unreadable store must never become an empty write base.
    const value: unknown = JSON.parse(raw.toString('utf8'));
    if (!Array.isArray(value)) throw new Error('任务存储格式无效：应为 JSON 数组。');
    return value as T[];
  }
  async function readAll() { return parseRows(await readBytes()); }

  // One bounded, read-only projection per store. Re-stat on EVERY lookup, including
  // concurrently queued requests. A replacement gets a different file identity even
  // if its size and mtime match. Only detached rows may escape to callers/callbacks.
  let snapshot: { key: string; rows: Promise<T[]> } | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  function invalidate() {
    snapshot = undefined;
    if (expiry) clearTimeout(expiry);
    expiry = undefined;
  }
  async function snapshotIdentity() {
    const info = await stat(taskPath, { bigint: true }).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    if (!info) return null;
    if (!info.isFile() || !info.ino || info.size > 48n * 1024n * 1024n) return undefined;
    return {
      key: [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs, info.birthtimeNs, info.mode].join(':'),
      ttl: info.size > 16n * 1024n * 1024n ? 10_000 : 60_000,
    };
  }
  async function readSnapshot(): Promise<T[]> {
    if (options.cacheReads === false) return readAll();
    const identity = await snapshotIdentity();
    if (!identity) { invalidate(); return identity === null ? [] : readAll(); }
    const { key, ttl } = identity;
    if (snapshot?.key === key) return snapshot.rows;
    invalidate();
    // A different process can atomically replace the file between stat and read.
    // Never attach those bytes to the previous identity or clobber a newer entry.
    const rows = readAll().then(async tasks => {
      if ((await snapshotIdentity())?.key === key) return tasks;
      if (snapshot === entry) invalidate();
      return readAll(); // One uncached retry, bounded even under continuous writes.
    });
    const entry = { key, rows };
    snapshot = entry;
    expiry = setTimeout(invalidate, ttl);
    expiry.unref();
    try { return await entry.rows; }
    catch (error) {
      if (snapshot === entry) invalidate();
      throw error;
    }
  }

  // Only a byte range + digest, never a second write base. A run often writes
  // the same row dozens of times. Verify ALL on-disk bytes under the file lock
  // before reusing a range from our own canonical JSON; otherwise parse normally.
  type RowHint = { id: string; start: number; end: number; digest: string };
  let lastRow: RowHint | undefined;
  const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
  const encodeRows = (tasks: T[]) => Buffer.from(`${JSON.stringify(tasks, null, 2)}\n`);
  // Keep the leading newline and indentation, remove '[' and the final '\n]'.
  const encodeRow = (task: T) => Buffer.from(JSON.stringify([task], null, 2).slice(1, -2));

  async function replaceFile(payload: Buffer, hint?: RowHint) {
    await mkdir(DATA_DIR, { recursive: true });
    const temporary = `${taskPath}.${process.pid}.${Date.now()}.tmp`;
    try {
      await writeFile(temporary, payload, options.fileMode ? { encoding: 'utf8', mode: options.fileMode } : 'utf8');
      await renameWithRetry(temporary, taskPath);
      lastRow = hint;
      invalidate();
    } catch (error) {
      // 写不进去也不能把数据目录留成垃圾场：临时文件已经没有价值，删掉再把真实错误抛上去。
      await unlink(temporary).catch(() => undefined);
      throw error;
    }
  }

  function locked<R>(fn: () => Promise<R>): Promise<R> {
    const operation = mutationChain.then(() => withFileLock(taskPath, async () => {
      invalidate(); // Release the read projection before allocating a full write base.
      return fn();
    }));
    mutationChain = operation.then(() => undefined, () => undefined);
    return operation;
  }

  function mutate<R>(fn: (tasks: T[]) => R | Promise<R>, shouldWrite?: (result: R) => boolean): Promise<R> {
    return locked(async () => {
      const tasks = await readAll();
      const result = await fn(tasks);
      if (!shouldWrite || shouldWrite(result)) await replaceFile(encodeRows(tasks));
      return result;
    });
  }

  function updateIf(id: string, change: (current: T) => Partial<T> | null) {
    return locked(async () => {
      const raw = await readBytes();
      if (!raw) return null;
      const hint = lastRow?.id === id && sha256(raw) === lastRow.digest ? lastRow : undefined;
      const tasks = hint ? [] : parseRows(raw);
      const index = tasks.findIndex(task => task.id === id);
      const current: T | undefined = hint ? JSON.parse(raw.toString('utf8', hint.start, hint.end)) : tasks[index];
      if (!current || current.id !== id) return null;
      const patch = change(current);
      if (!patch) return null;
      const next = { ...current, ...patch, id };
      if (hint) {
        const row = encodeRow(next);
        const bytes = Buffer.concat([raw.subarray(0, hint.start), row, raw.subarray(hint.end)]);
        await replaceFile(bytes, { id, start: hint.start, end: hint.start + row.length, digest: sha256(bytes) });
      } else {
        tasks[index] = next;
        const bytes = encodeRows(tasks);
        let nextHint: RowHint | undefined;
        if (bytes.length >= 1024 * 1024 && options.cacheReads !== false) {
          // Match a complete, top-level object including its indentation. Nested
          // objects are indented further and JSON strings contain no raw LF.
          const row = encodeRow(next);
          const start = bytes.indexOf(row);
          if (start >= 0) nextHint = { id, start, end: start + row.length, digest: sha256(bytes) };
        }
        await replaceFile(bytes, nextHint);
      }
      return next;
    });
  }

  return {
    updateIf,
    /** 只读全部记录；返回的是磁盘快照，改动它不会落盘。 */
    readAll,
    /** 需要读—改—写多步时用它，回调内直接改数组即可，写完自动落盘。 */
    mutate,
    async find(id: string) { return structuredClone((await readSnapshot()).find((task) => task.id === id) || null); },
    async findByKey(key: string) { return structuredClone((await readSnapshot()).find((task) => task.idempotencyKey === key) || null); },
    async list(limit = 100) { return structuredClone((await readSnapshot()).slice(0, Math.min(maxList, Math.max(1, limit)))); },
    async page(pageOptions: TaskPageOptions<T> = {}): Promise<TaskPage<T>> {
      const maxPageSize = Math.max(1, pageOptions.maxPageSize ?? 100);
      const pageSize = Math.min(maxPageSize, Math.max(1, Math.round(Number(pageOptions.pageSize) || pageOptions.defaultPageSize || 12)));
      const ids = pageOptions.ids && new Set(pageOptions.ids);
      const statuses = pageOptions.statuses && new Set(pageOptions.statuses);
      const snapshot = await readSnapshot();
      const candidates = ids || statuses ? snapshot.filter((task) => (!ids || ids.has(task.id))
        && (!statuses || statuses.has((task as T & { status: string }).status))) : snapshot;
      const tasks = pageOptions.matches || pageOptions.compare ? structuredClone(candidates) : candidates;
      const matched = pageOptions.matches ? tasks.filter(pageOptions.matches) : tasks;
      const filtered = pageOptions.compare ? matched.sort(pageOptions.compare) : matched;
      const total = filtered.length;
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const page = Math.min(Math.max(1, Math.round(Number(pageOptions.page) || 1)), totalPages);
      const start = (page - 1) * pageSize;
      const selected = filtered.slice(start, start + pageSize);
      return { tasks: tasks === candidates ? structuredClone(selected) : selected, total, page, pageSize, totalPages };
    },
    /** 带幂等键的任务只会写入一次，重复提交返回已存在的记录。 */
    async insert(task: T) {
      return mutate((tasks) => {
        const existing = task.idempotencyKey ? tasks.find((item) => item.idempotencyKey === task.idempotencyKey) : undefined;
        if (existing) return { task: existing, created: false };
        tasks.unshift(task);
        return { task, created: true };
      }, (result) => result.created);
    },
    async update(id: string, patch: Partial<T>) { return updateIf(id, () => patch); },
    async remove(id: string) {
      return mutate((tasks) => {
        const index = tasks.findIndex((task) => task.id === id);
        if (index < 0) return null;
        const [removed] = tasks.splice(index, 1);
        return removed;
      }, (result) => result !== null);
    },
  };
}
