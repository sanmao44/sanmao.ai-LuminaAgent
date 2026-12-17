import { copyFile, mkdir, open, readFile, readdir, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { cancelRuntimeDrain, beginRuntimeDrain, waitForRuntimeIdle } from './runtime-operation';
import { withSnapshotMediaStoreLock } from './local-snapshot-media-store';
import { sha256File } from './backup-archive';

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
const RESTORE_TRANSACTION_PREFIX = '.restore-rollback-';

async function restoreTransactionDirectories(dataRoot: string) {
  const entries = await readdir(dataRoot, { withFileTypes: true }).catch((error) => {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return [];
    throw error;
  });
  return entries.filter((entry) => entry.isDirectory() && entry.name.startsWith(RESTORE_TRANSACTION_PREFIX));
}

/** Recovery precedes any production worker work; a clean startup does not write runtime state. */
export async function recoverInterruptedStorageRestore(dataRoot: string) {
  if (!(await restoreTransactionDirectories(dataRoot)).length) return;
  const recovery = await withStorageMaintenance(dataRoot, () => BackupRestoreTransaction.recover(dataRoot));
  if (recovery.integrityWarning || recovery.cleanupWarning) {
    console.warn('[backup-restore] startup recovery retained transaction evidence:', recovery.integrityWarning ?? recovery.cleanupWarning);
  }
}

type RestorePhase = 'active' | 'committed' | 'rolled-back';
const JOURNAL_RENAME_RETRY_DELAYS_MS = [20, 50, 100] as const;
const RETRYABLE_JOURNAL_RENAME_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);

async function renameJournalWithRetry(temporary: string, journal: string) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      await rename(temporary, journal);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      const delayMs = JOURNAL_RENAME_RETRY_DELAYS_MS[attempt];
      if (!code || !RETRYABLE_JOURNAL_RENAME_CODES.has(code) || delayMs === undefined) throw error;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}
type CleanupResult = { cleanupWarning?: 'RESTORE_CLEANUP_PENDING' };
type RecoveryResult = CleanupResult & { integrityWarning?: 'RESTORE_LEGACY_INTEGRITY_UNVERIFIED' };
type CapturedEntry = { target: string; existed: boolean; backup?: string; captured: boolean; sha256?: string; rollbackStarted?: boolean };

function validateCapturedEntries(value: unknown, transactionRoot: string, version: 1 | undefined): CapturedEntry[] {
  if (!Array.isArray(value)) throw new Error('恢复事务日志条目无效');
  const targets = new Set<string>();
  const root = path.resolve(transactionRoot);
  return value.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('恢复事务日志条目无效');
    const entry = item as Partial<CapturedEntry>;
    if (typeof entry.target !== 'string' || !path.isAbsolute(entry.target)
      || typeof entry.existed !== 'boolean' || typeof entry.captured !== 'boolean'
      || targets.has(path.resolve(entry.target))) throw new Error('恢复事务日志条目无效');
    targets.add(path.resolve(entry.target));
    if (entry.existed) {
      if (typeof entry.backup !== 'string' || !path.isAbsolute(entry.backup)) throw new Error('恢复事务日志条目无效');
      const relativeBackup = path.relative(root, path.resolve(entry.backup));
      if (!relativeBackup || relativeBackup === '..' || relativeBackup.startsWith('..' + path.sep) || path.isAbsolute(relativeBackup)) {
        throw new Error('恢复事务日志回滚路径无效');
      }
    } else if (entry.backup !== undefined) {
      throw new Error('恢复事务日志条目无效');
    }
    if ((entry.sha256 !== undefined && (typeof entry.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(entry.sha256)))
      || (version === 1 && entry.existed && entry.sha256 === undefined)
      || (entry.rollbackStarted !== undefined && entry.rollbackStarted !== true)
      || (entry.rollbackStarted && !entry.sha256)
      || (!entry.existed && (entry.sha256 !== undefined || entry.rollbackStarted !== undefined))) {
      throw new Error('恢复事务日志摘要或回滚进度无效；事务现场已保留');
    }
    return { target: entry.target, existed: entry.existed, backup: entry.backup, captured: entry.captured,
      sha256: entry.sha256, rollbackStarted: entry.rollbackStarted };
  });
}

async function syncDirectory(directory: string) {
  // Windows does not expose directory fsync through Node. Journal file data is
  // still flushed there; directory durability depends on the filesystem.
  if (process.platform === 'win32') return;
  const handle = await open(directory, 'r');
  try { await handle.sync(); } finally { await handle.close(); }
}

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
  private version: 1 | undefined = 1;
  private legacyUnverifiedTargets: string[] = [];
  private readonly captured = new Map<string, CapturedEntry>();
  private readonly operations = new Map<string, { target: string; type: 'write' | 'remove'; stage?: string }>();

  constructor(private readonly dataRoot: string, id = `${process.pid}-${Date.now()}`) {
    this.root = path.join(dataRoot, RESTORE_TRANSACTION_PREFIX + id);
    this.journal = path.join(this.root, 'journal.json');
  }

  private async writeJournal(phase: RestorePhase = this.phase) {
    await mkdir(this.root, { recursive: true });
    const temporary = `${this.journal}.tmp`;
    await writeFile(temporary, JSON.stringify({ version: this.version, phase, entries: [...this.captured.values()], operations: [...this.operations.values()],
      ...(this.legacyUnverifiedTargets.length ? { legacyUnverifiedTargets: this.legacyUnverifiedTargets } : {}) }, null, 2), { flush: true });
    await renameJournalWithRetry(temporary, this.journal);
    await syncDirectory(this.root);
  }

  private assertActive() {
    if (this.phase !== 'active') throw new Error('Restore transaction is already finalized');
  }

  private async cleanup(): Promise<RecoveryResult> {
    if (this.legacyUnverifiedTargets.length) {
      // Legacy logs cannot prove integrity at capture. A digest computed now
      // protects retries only; a missing-backup target is merely presumed restored.
      // Retain the terminal journal for manual inspection; retries must not
      // touch later writes or silently discard this uncertainty.
      console.warn('[backup-restore] RESTORE_LEGACY_INTEGRITY_UNVERIFIED: legacy rollback has no original digest; journal retained for manual verification.');
      return { integrityWarning: 'RESTORE_LEGACY_INTEGRITY_UNVERIFIED' };
    }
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

  private relativeTargetPath(target: string) {
    const relative = path.relative(this.dataRoot, target);
    if (relative && !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep)) return relative;
    // Encoding the full external path can exceed a single filename's length limit.
    // Recovery reads the exact backup path recorded in the journal, including old paths.
    const key = createHash('sha256').update(path.resolve(target)).digest('hex');
    return path.join('external', key);
  }

  private backupPath(target: string) {
    return path.join(this.root, this.relativeTargetPath(target));
  }

  private stagePath(target: string) {
    return path.join(this.root, 'staged', this.relativeTargetPath(target));
  }

  private async capture(target: string) {
    if (this.captured.has(target)) return;
    const info = await stat(target).catch((error) => {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return null;
      throw error;
    });
    if (!info) {
      this.captured.set(target, { target, existed: false, captured: true });
      await this.writeJournal();
      return;
    }
    if (!info.isFile()) throw new Error(`恢复目标不是普通文件：${target}`);
    const backup = this.backupPath(target);
    const entry: CapturedEntry = { target, existed: true, backup, captured: false, sha256: await sha256File(target) };
    await mkdir(path.dirname(backup), { recursive: true });
    this.captured.set(target, entry);
    await this.writeJournal();
    try {
      await rename(target, backup);
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== 'EXDEV') throw error;
      await copyFileAtomically(target, backup);
      await unlink(target);
    }
    entry.captured = true;
    await this.writeJournal();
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
      if (entry.existed) {
        if (!entry.backup) throw new Error('恢复回滚副本路径缺失；事务现场已保留');
        let backupExists = false;
        try {
          const backupInfo = await stat(entry.backup);
          if (!backupInfo.isFile()) throw new Error('恢复回滚副本不是普通文件；事务现场已保留');
          backupExists = true;
        } catch (error) {
          if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') throw error;
        }
        if (!backupExists) {
          // New journals need either a pre-capture target or durable rollback
          // intent AND a matching original digest to explain a missing backup.
          // Unversioned logs cannot prove the old rename already restored it.
          if (!entry.captured || entry.rollbackStarted || (this.version === undefined && !entry.sha256)) {
            const targetInfo = await stat(entry.target).catch((error) => {
              if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return null;
              throw error;
            });
            if (targetInfo?.isFile()) {
              if (entry.sha256) {
                if (await sha256File(entry.target) !== entry.sha256) throw new Error('恢复回滚目标摘要不匹配；事务现场已保留');
              } else if (!this.legacyUnverifiedTargets.includes(entry.target)) {
                this.legacyUnverifiedTargets.push(entry.target);
              }
              await this.recordRollbackProgress(entry);
              continue;
            }
          }
          throw new Error('恢复回滚副本缺失；事务现场已保留，拒绝清理');
        }
        const digest = await sha256File(entry.backup);
        if (entry.sha256 && digest !== entry.sha256) throw new Error('恢复回滚副本摘要不匹配；事务现场已保留');
        if (this.version === undefined && !entry.sha256 && !this.legacyUnverifiedTargets.includes(entry.target)) {
          this.legacyUnverifiedTargets.push(entry.target);
        }
        const previousDigest = entry.sha256;
        const previousStarted = entry.rollbackStarted;
        entry.sha256 = digest;
        entry.rollbackStarted = true;
        // Flush intent and digest BEFORE consuming the backup. A crash after
        // rename is retryable by hashing the target, without a second disk copy.
        try { await this.writeJournal(); }
        catch (error) {
          entry.sha256 = previousDigest;
          entry.rollbackStarted = previousStarted;
          throw error;
        }
        await mkdir(path.dirname(entry.target), { recursive: true });
        try {
          try { await rename(entry.backup, entry.target); }
          catch (error) {
            if ((error as NodeJS.ErrnoException)?.code !== 'EEXIST' && (error as NodeJS.ErrnoException)?.code !== 'EPERM') throw error;
            await rm(entry.target, { force: true });
            await rename(entry.backup, entry.target);
          }
        } catch (error) {
          if ((error as NodeJS.ErrnoException)?.code !== 'EXDEV') throw error;
          // Cross-volume restores still need a copy. Keep the backup until the
          // progress marker is durable, including when copy fails with ENOSPC.
          await copyFileAtomically(entry.backup, entry.target);
        }
        await syncDirectory(path.dirname(entry.target));
        await syncDirectory(path.dirname(entry.backup));
      } else {
        if (!entry.captured) throw new Error('恢复事务日志状态无效；事务现场已保留');
        await rm(entry.target, { force: true });
      }
      // Persist progress so a failed rollback can resume without removing
      // targets already restored by an earlier attempt.
      await this.recordRollbackProgress(entry);
    }
    this.captured.clear();
    await this.writeJournal('rolled-back');
    this.phase = 'rolled-back';
    return this.cleanup();
  }

  private async recordRollbackProgress(entry: CapturedEntry) {
    this.captured.delete(entry.target);
    try { await this.writeJournal(); }
    catch (error) {
      // Keep the same instance retryable as well as the on-disk journal.
      this.captured.set(entry.target, entry);
      throw error;
    }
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

  /** Recover interrupted capture/rollback using the persisted original digest.
   * Legacy entries without an original digest remain explicitly unverified:
   * return a warning and retain their terminal journal for manual verification. */
  static async recover(dataRoot: string) {
    const result: RecoveryResult = {};
    for (const candidate of await restoreTransactionDirectories(dataRoot)) {
      const root = path.join(dataRoot, candidate.name);
      const journal = path.join(root, 'journal.json');
      let entries: CapturedEntry[];
      let phase: RestorePhase = 'active';
      let version: 1 | undefined;
      let legacyUnverifiedTargets: string[] = [];
      let parsed: unknown;
      try { parsed = JSON.parse(await readFile(journal, 'utf8')) as unknown; }
      catch (error) {
        if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') throw new Error('恢复事务日志缺失：' + candidate.name, { cause: error });
        throw new Error('恢复事务日志损坏：' + candidate.name, { cause: error });
      }
      if (Array.isArray(parsed)) {
        entries = validateCapturedEntries(parsed, root, undefined);
      } else if (parsed && typeof parsed === 'object') {
        const journalState = parsed as { version?: unknown; phase?: unknown; entries?: unknown; legacyUnverifiedTargets?: unknown };
        if (Object.hasOwn(journalState, 'version')) {
          if (journalState.version !== 1) throw new Error('恢复事务日志版本无效；事务现场已保留');
          version = 1;
        }
        if (!Array.isArray(journalState.entries)) throw new Error('恢复事务日志条目无效；事务现场已保留');
        if (journalState.phase !== 'active' && journalState.phase !== 'committed' && journalState.phase !== 'rolled-back') {
          throw new Error('恢复事务日志阶段无效；事务现场已保留');
        }
        entries = validateCapturedEntries(journalState.entries, root, version);
        phase = journalState.phase;
        if (journalState.legacyUnverifiedTargets !== undefined) {
          const targets = journalState.legacyUnverifiedTargets;
          if (version !== undefined || phase === 'committed' || !Array.isArray(targets)
            || !targets.every((target: unknown) => typeof target === 'string' && path.isAbsolute(target))
            || new Set(targets).size !== targets.length) throw new Error('恢复事务旧日志核验状态无效；事务现场已保留');
          legacyUnverifiedTargets = targets;
        }
      } else {
        throw new Error('恢复事务日志格式无效；事务现场已保留');
      }
      const transaction = new BackupRestoreTransaction(dataRoot, candidate.name.slice(RESTORE_TRANSACTION_PREFIX.length));
      transaction.phase = phase;
      transaction.version = version;
      transaction.legacyUnverifiedTargets = legacyUnverifiedTargets;
      if (phase !== 'active') {
        Object.assign(result, await transaction.cleanup());
        continue;
      }
      for (const entry of entries) transaction.captured.set(entry.target, entry);
      Object.assign(result, await transaction.rollback());
    }
    return result;
  }
}
