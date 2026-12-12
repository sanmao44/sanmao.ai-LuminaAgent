import { copyFile, mkdir, readFile, readdir, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { cancelRuntimeDrain, beginRuntimeDrain, waitForRuntimeIdle } from './runtime-operation';
import { withSnapshotMediaStoreLock } from './local-snapshot-media-store';

/** Serialize all restore entrypoints with snapshot publication and media GC. */
export function withBackupRestoreLock<T>(dataRoot: string, action: () => Promise<T>) {
  return withSnapshotMediaStoreLock(path.join(dataRoot, 'backups', 'auto'), action);
}

/** Stop new tracked writes, wait for in-flight work, then serialize restore/snapshot maintenance. */
export async function withStorageMaintenance<T>(dataRoot: string, action: () => Promise<T>, timeoutMs = 60_000): Promise<T> {
  const operationId = `storage-maintenance-${randomUUID()}`;
  const drain = await beginRuntimeDrain(operationId);
  if (!drain) throw new Error('已有运行时维护任务正在进行，请稍后重试');
  try {
    const idle = await waitForRuntimeIdle(timeoutMs);
    if (idle.activeRequests > 0) throw new Error('仍有任务正在写入，已取消恢复；请稍后重试');
    return await withBackupRestoreLock(dataRoot, action);
  } finally {
    await cancelRuntimeDrain(operationId);
  }
}
type RestorePhase = 'active' | 'committed' | 'rolled-back';
type CleanupResult = { cleanupWarning?: 'RESTORE_CLEANUP_PENDING' };

async function copyFileAtomically(source: string, target: string) {
  const temporary = `${target}.tmp-${process.pid}-${randomUUID()}`;
  try {
    await mkdir(path.dirname(temporary), { recursive: true });
    await copyFile(source, temporary);
    try {
      await rename(temporary, target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== 'EEXIST' && (error as NodeJS.ErrnoException)?.code !== 'EPERM') throw error;
      await rm(target, { force: true });
      await rename(temporary, target);
    }
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

/**
 * Staged file restore transaction shared by full backups and local snapshots.
 * Incoming files are written under the rollback tree first. The live targets
 * are captured and replaced only at commit, keeping validation and cutover
 * separate while avoiding large media buffers.
 */
export class BackupRestoreTransaction {
  private readonly root: string;
  private readonly journal: string;
  private phase: RestorePhase = 'active';
  private readonly captured = new Map<string, { target: string; existed: boolean; backup?: string; captured: boolean }>();
  private readonly operations = new Map<string, { target: string; type: 'write' | 'remove'; stage?: string }>();

  constructor(private readonly dataRoot: string, id = `${process.pid}-${Date.now()}`) {
    this.root = path.join(dataRoot, `.restore-rollback-${id}`);
    this.journal = path.join(this.root, 'journal.json');
  }

  private async writeJournal(phase: RestorePhase = this.phase) {
    await mkdir(this.root, { recursive: true });
    const temporary = `${this.journal}.tmp`;
    await writeFile(temporary, JSON.stringify({ phase, entries: [...this.captured.values()], operations: [...this.operations.values()] }, null, 2), { flush: true });
    await rename(temporary, this.journal);
  }

  private assertActive() {
    if (this.phase !== 'active') throw new Error('Restore transaction is already finalized');
  }

  private async cleanup(): Promise<CleanupResult> {
    try {
      // Keep the terminal journal until payload cleanup succeeds, so recovery
      // can distinguish leftovers from a transaction that still needs undo.
      for (const name of await readdir(this.root)) {
        if (name !== 'journal.json') await rm(path.join(this.root, name), { recursive: true, force: true });
      }
      await rm(this.root, { recursive: true, force: true });
      return {};
    } catch {
      // Cleanup is maintenance after the durable outcome, never a reason to
      // undo it. Do not log filesystem errors containing private paths/data.
      console.warn('[backup-restore] RESTORE_CLEANUP_PENDING: transaction finalized; cleanup will be retried during recovery.');
      return { cleanupWarning: 'RESTORE_CLEANUP_PENDING' };
    }
  }

  private backupPath(target: string) {
    const rawRelative = path.relative(this.dataRoot, target);
    const relative = rawRelative.replace(/\\/g, '/');
    if (rawRelative && !path.isAbsolute(rawRelative) && rawRelative !== '..' && !relative.startsWith('../')) return path.join(this.root, relative);
    return path.join(this.root, 'external', Buffer.from(path.resolve(target), 'utf8').toString('base64url'));
  }

  private stagePath(target: string) {
    const rawRelative = path.relative(this.dataRoot, target);
    const relative = rawRelative.replace(/\\/g, '/');
    const safe = rawRelative && !path.isAbsolute(rawRelative) && rawRelative !== '..' && !relative.startsWith('../')
      ? relative
      : path.join('external', Buffer.from(path.resolve(target), 'utf8').toString('base64url'));
    return path.join(this.root, 'staged', safe);
  }

  private async capture(target: string) {
    if (this.captured.has(target)) return;
    try {
      const info = await stat(target);
      if (!info.isFile()) throw new Error(`恢复目标不是普通文件：${target}`);
      const backup = this.backupPath(target);
      await mkdir(path.dirname(backup), { recursive: true });
      this.captured.set(target, { target, existed: true, backup, captured: false });
      await this.writeJournal();
      try {
        await rename(target, backup);
      } catch (error) {
        if ((error as NodeJS.ErrnoException)?.code !== 'EXDEV') throw error;
        await copyFileAtomically(target, backup);
        await unlink(target);
      }
      this.captured.set(target, { target, existed: true, backup, captured: true });
      await this.writeJournal();
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
        this.captured.set(target, { target, existed: false, captured: true });
        await this.writeJournal();
        return;
      }
      throw error;
    }
  }

  async write(target: string, data: Buffer | string) {
    this.assertActive();
    const stage = this.stagePath(target);
    await mkdir(path.dirname(stage), { recursive: true });
    await writeFile(stage, data, { flush: true });
    this.operations.set(target, { target, type: 'write', stage });
    await this.writeJournal();
  }

  async copy(source: string, target: string) {
    this.assertActive();
    const stage = this.stagePath(target);
    await mkdir(path.dirname(stage), { recursive: true });
    await copyFile(source, stage);
    this.operations.set(target, { target, type: 'write', stage });
    await this.writeJournal();
  }

  async remove(target: string) {
    this.assertActive();
    this.operations.set(target, { target, type: 'remove' });
    await this.writeJournal();
  }

  async rollback() {
    // A caller may enter catch after cutover (or call rollback twice). Neither
    // terminal outcome permits touching live targets again.
    if (this.phase !== 'active') return;
    for (const entry of [...this.captured.values()].reverse()) {
      // A journal entry is written before the live file is moved. If the
      // process fails after the move but before the second journal write, the
      // rollback file is the evidence that capture completed.
      if (entry.existed && entry.backup) {
        try { if (!(await stat(entry.backup)).isFile()) throw new Error(`恢复回滚副本不是普通文件：${entry.target}`); }
        catch (error) {
          if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') continue;
          throw error;
        }
      } else if (!entry.captured) {
        continue;
      }
      if (!entry.existed) {
        await rm(entry.target, { force: true });
      } else if (entry.backup) {
        await rm(entry.target, { force: true });
        await mkdir(path.dirname(entry.target), { recursive: true });
        try {
          await rename(entry.backup, entry.target);
        } catch (error) {
          if ((error as NodeJS.ErrnoException)?.code !== 'EXDEV') throw error;
          await copyFileAtomically(entry.backup, entry.target);
          await unlink(entry.backup);
        }
      }
      // Persist progress so a failed rollback can resume without removing
      // targets already restored by an earlier attempt.
      this.captured.delete(entry.target);
      await this.writeJournal();
    }
    this.captured.clear();
    await this.writeJournal('rolled-back');
    this.phase = 'rolled-back';
    await this.cleanup();
  }

  async commit(options: { failAfterCapture?: boolean } = {}): Promise<{ committed: true } & CleanupResult> {
    this.assertActive();
    for (const operation of this.operations.values()) await this.capture(operation.target);
    if (options.failAfterCapture) throw new Error('Injected restore cutover failure after multi-root capture');
    for (const operation of this.operations.values()) {
      if (operation.type === 'remove') {
        await rm(operation.target, { force: true });
        continue;
      }
      if (!operation.stage) throw new Error(`缺少 staged restore 文件：${operation.target}`);
      await mkdir(path.dirname(operation.target), { recursive: true });
      try { await rename(operation.stage, operation.target); }
      catch (error) {
        if ((error as NodeJS.ErrnoException)?.code !== 'EXDEV') throw error;
        await copyFileAtomically(operation.stage, operation.target);
        await unlink(operation.stage);
      }
    }
    // This is the durable cutover point. Set the in-memory terminal state
    // before cleanup: failures after this marker cannot undo the new state.
    await this.writeJournal('committed');
    this.phase = 'committed';
    return { committed: true, ...await this.cleanup() };
  }

  /** Recover a transaction interrupted by process termination. If a journal
   * was written before a rename, the target is left untouched when no backup
   * exists. If the backup exists, the old file is restored atomically where
   * possible. */
  static async recover(dataRoot: string) {
    const candidates = await readdir(dataRoot, { withFileTypes: true }).catch((error) => (error as NodeJS.ErrnoException)?.code === 'ENOENT' ? [] : Promise.reject(error));
    for (const candidate of candidates) {
      if (!candidate.isDirectory() || !candidate.name.startsWith('.restore-rollback-')) continue;
      const root = path.join(dataRoot, candidate.name);
      const journal = path.join(root, 'journal.json');
      let entries: Array<{ target: string; existed: boolean; backup?: string; captured: boolean }>;
      let phase: RestorePhase = 'active';
      try {
        const parsed = JSON.parse(await readFile(journal, 'utf8')) as { phase?: RestorePhase; entries?: typeof entries } | typeof entries;
        if (Array.isArray(parsed)) entries = parsed;
        else {
          entries = Array.isArray(parsed.entries) ? parsed.entries : [];
          phase = parsed.phase === 'committed' || parsed.phase === 'rolled-back' ? parsed.phase : 'active';
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') throw new Error(`恢复事务日志缺失：${candidate.name}`, { cause: error });
        throw new Error(`恢复事务日志损坏：${candidate.name}`, { cause: error });
      }
      const transaction = new BackupRestoreTransaction(dataRoot, candidate.name.slice('.restore-rollback-'.length));
      transaction.phase = phase;
      if (phase !== 'active') {
        await transaction.cleanup();
        continue;
      }
      for (const entry of entries) transaction.captured.set(entry.target, entry);
      await transaction.rollback();
    }
  }
}
