import { createTaskStore, type TaskRecord } from '../task-store';
import type { TaskRepository } from './types';
import { isSqliteActive, sqliteAuthorityId, withSqliteAuthority, withSqliteTransaction } from '../database/sqlite';
import type { DatabaseSync } from 'node:sqlite';

export type TaskRepositoryOptions = {
  fileName: string;
  fileMode?: number;
  maxList?: number;
  /** Disable file projections for authorization records. */
  cacheReads?: boolean;
};

/**
 * Bind one task repository to the active authority at creation. The legacy
 * JSON path and SQLite domain are mutually exclusive, including after cutover.
 */
export function createTaskRepository<TTask extends TaskRecord>(options: TaskRepositoryOptions): TaskRepository<TTask> {
  if (isSqliteActive()) return createSqliteTaskRepository<TTask>(options);
  const store = createTaskStore<TTask>(options);
  const assertStoreUnchanged = () => {
    if (isSqliteActive()) throw new Error('Database cutover activated SQLite; restart the application before using this repository instance');
  };
  return {
    mutate: async (fn) => { assertStoreUnchanged(); return store.mutate(fn); },
    updateIf: async (id, change) => { assertStoreUnchanged(); return store.updateIf(id, change); },
    find: async (id) => { assertStoreUnchanged(); return store.find(id); },
    findByIdempotencyKey: async (key) => { assertStoreUnchanged(); return store.findByKey(key); },
    list: async (limit) => { assertStoreUnchanged(); return store.list(limit); },
    page: async (options) => { assertStoreUnchanged(); return store.page(options); },
    insert: async (task) => { assertStoreUnchanged(); return store.insert(task); },
    update: async (id, patch) => { assertStoreUnchanged(); return store.update(id, patch); },
    remove: async (id) => { assertStoreUnchanged(); return store.remove(id); },
  };
}

function createSqliteTaskRepository<TTask extends TaskRecord>(options: TaskRepositoryOptions): TaskRepository<TTask> {
  const domain = `task:${options.fileName}`;
  const authorityId = sqliteAuthorityId();
  if (!authorityId) throw new Error('SQLite database is not active');
  const read = <R>(fn: (db: DatabaseSync) => R) => withSqliteAuthority(authorityId, fn);
  let mutationChain: Promise<unknown> = Promise.resolve();
  const write = <R>(fn: (db: DatabaseSync) => R | Promise<R>) => {
    const operation = mutationChain.then(() => withSqliteTransaction(fn, undefined, authorityId));
    mutationChain = operation.then(() => undefined, () => undefined);
    return operation;
  };
  const decode = (row?: { value?: unknown }): TTask | null => row ? JSON.parse(String(row.value)) as TTask : null;
  const get = (db: DatabaseSync, id: string) => decode(db.prepare(
    'SELECT value FROM sanmao_records WHERE domain = ? AND record_key = ?',
  ).get(domain, id));
  const getByKey = (db: DatabaseSync, key: string) => decode(db.prepare(`SELECT value FROM sanmao_records
    WHERE domain = ? AND domain GLOB 'task:*' AND json_extract(value, '$.idempotencyKey') = ?
    ORDER BY sort_order DESC LIMIT 1`).get(domain, key));
  const updateIf = (id: string, change: (current: TTask) => Partial<TTask> | null) => write((db) => {
    const current = get(db, id);
    if (!current) return null;
    const patch = change(current);
    if (!patch) return null;
    const next = { ...current, ...patch, id };
    db.prepare('UPDATE sanmao_records SET value = ?, updated_at = ? WHERE domain = ? AND record_key = ?')
      .run(JSON.stringify(next), new Date().toISOString(), domain, id);
    return next;
  });

  // Multi-record operations (retry claims, pruning) retain their atomic array contract.
  // Keep the original serialized values: callbacks can modify nested objects in place.
  const mutate = <R>(fn: (tasks: TTask[]) => R | Promise<R>) => write(async (db) => {
    const rows = db.prepare('SELECT record_key AS id, value, sort_order FROM sanmao_records WHERE domain = ? ORDER BY sort_order DESC')
      .all(domain) as Array<{ id: string; value: string; sort_order: number }>;
    const tasks = rows.map((row) => JSON.parse(row.value) as TTask);
    const result = await fn(tasks);
    const original = new Map(rows.map((row) => [row.id, row]));
    const sameOrder = tasks.length === rows.length && tasks.every((task, i) => task.id === rows[i].id);
    const insert = db.prepare(`INSERT INTO sanmao_records(domain, record_key, value, updated_at, sort_order)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(domain, record_key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, sort_order = excluded.sort_order`);
    const now = new Date().toISOString();
    tasks.forEach((task, i) => {
      const old = original.get(task.id);
      const order = sameOrder ? rows[i].sort_order : tasks.length - i;
      const value = JSON.stringify(task);
      if (!old || old.value !== value || old.sort_order !== order) insert.run(domain, task.id, value, now, order);
      original.delete(task.id);
    });
    for (const id of original.keys()) db.prepare('DELETE FROM sanmao_records WHERE domain = ? AND record_key = ?').run(domain, id);
    return result;
  });
  const maxList = Math.max(1, options.maxList ?? 500);
  return {
    mutate, updateIf,
    async find(id) { return read((db) => get(db, id)); },
    async findByIdempotencyKey(key) { return read((db) => getByKey(db, key)); },
    async list(limit = 100) {
      const size = Math.trunc(Math.min(maxList, Math.max(1, limit))) || 0;
      return read((db) => db.prepare('SELECT value FROM sanmao_records WHERE domain = ? ORDER BY sort_order DESC LIMIT ?')
        .all(domain, size).map((row) => decode(row)!));
    },
    async page(pageOptions = {}) {
      const maxPageSize = Math.max(1, pageOptions.maxPageSize ?? 100);
      const pageSize = Math.min(maxPageSize, Math.max(1, Math.round(Number(pageOptions.pageSize) || pageOptions.defaultPageSize || 12)));
      return read((db) => {
        const filters = ["domain = ? AND domain GLOB 'task:*'"];
        const args = [domain];
        if (pageOptions.ids) {
          filters.push('record_key IN (SELECT value FROM json_each(?))');
          args.push(JSON.stringify(pageOptions.ids));
        }
        if (pageOptions.statuses) {
          filters.push("json_extract(value, '$.status') IN (SELECT value FROM json_each(?))");
          args.push(JSON.stringify(pageOptions.statuses));
        }
        const from = `FROM sanmao_records WHERE ${filters.join(' AND ')}`;
        // A plain ORDER BY makes SQLite scan the entire domain-order index for
        // an IN list. Sort only the status/key candidates, including on v1 images.
        const order = pageOptions.ids || pageOptions.statuses ? '+sort_order' : 'sort_order';
        const query = `SELECT value ${from} ORDER BY ${order} DESC`;
        // Count and rows must describe the same version even with other process writers.
        db.exec('BEGIN');
        try {
          const candidates = pageOptions.matches || pageOptions.compare
            ? db.prepare(query).all(...args).map((row) => decode(row)!) : undefined;
          const matched = pageOptions.matches ? candidates?.filter(pageOptions.matches) : candidates;
          const total = matched?.length ?? Number(db.prepare(`SELECT COUNT(*) AS n ${from}`).get(...args)?.n);
          const totalPages = Math.max(1, Math.ceil(total / pageSize));
          const page = Math.min(Math.max(1, Math.round(Number(pageOptions.page) || 1)), totalPages);
          const start = (page - 1) * pageSize;
          if (pageOptions.compare) matched?.sort(pageOptions.compare);
          const tasks = matched ? matched.slice(start, start + pageSize) : db.prepare(`${query} LIMIT ? OFFSET ?`)
            .all(...args, pageSize, start).map((row) => decode(row)!);
          return { tasks, total, page, pageSize, totalPages };
        } finally { db.exec('ROLLBACK'); }
      });
    },
    async insert(task) {
      return write((db) => {
        const existing = task.idempotencyKey ? getByKey(db, task.idempotencyKey) : null;
        if (existing) return { task: existing, created: false };
        db.prepare(`INSERT INTO sanmao_records(domain, record_key, value, updated_at, sort_order)
          SELECT ?, ?, ?, ?, COALESCE(MAX(sort_order), 0) + 1 FROM sanmao_records WHERE domain = ?`)
          .run(domain, task.id, JSON.stringify(task), new Date().toISOString(), domain);
        return { task, created: true };
      });
    },
    async update(id, patch) { return updateIf(id, () => patch); },
    async remove(id) {
      return write((db) => decode(db.prepare('DELETE FROM sanmao_records WHERE domain = ? AND record_key = ? RETURNING value').get(domain, id)));
    },
  };
}
