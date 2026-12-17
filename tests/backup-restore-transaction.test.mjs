import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as filesystem from 'node:fs/promises';
import { createTsRequire } from './ts-require.mjs';

const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-restore-transaction-'));
const transactionModule = createTsRequire(process.cwd())('./lib/backup-restore-transaction');
test.after(() => rm(root, { recursive: true, force: true }));

test('serializes concurrent backup restore critical sections with snapshot maintenance', async () => {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'sanmao-restore-lock-'));
  try {
    let active = 0;
    let maximumActive = 0;
    const enter = () => transactionModule.withBackupRestoreLock(dataRoot, async () => {
      active += 1;
      maximumActive = Math.max(maximumActive, active);
      await new Promise((resolve) => setTimeout(resolve, 30));
      active -= 1;
    });
    await Promise.all([enter(), enter(), enter()]);
    assert.equal(maximumActive, 1);
    await assert.rejects(readFile(path.join(dataRoot, 'backups', 'auto', '.media-store.lock')), { code: 'ENOENT' });
  } finally {
    await rm(dataRoot, { recursive: true, force: true });
  }
});

test('restore transaction rolls back replaced and newly created files', async () => {
  const existing = path.join(root, 'state.json');
  const created = path.join(root, 'nested', 'media.bin');
  await writeFile(existing, 'old-state');
  const transaction = new transactionModule.BackupRestoreTransaction(root, 'test');
  await transaction.write(existing, 'new-state');
  await transaction.write(created, Buffer.from([1, 2, 3]));
  await transaction.rollback();
  assert.equal(await readFile(existing, 'utf8'), 'old-state');
  await assert.rejects(() => readFile(created));
});

test('successful restore removes rollback files and keeps new content', async () => {
  const existing = path.join(root, 'settings.json');
  await writeFile(existing, 'before');
  const transaction = new transactionModule.BackupRestoreTransaction(root, 'commit');
  await transaction.write(existing, 'after');
  await transaction.commit();
  assert.equal(await readFile(existing, 'utf8'), 'after');
  await assert.rejects(() => readFile(path.join(root, '.restore-rollback-commit', 'settings.json')));
});

test('committed restore survives partial cleanup failure and caller catch rollback', async (t) => {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'sanmao-transaction-cleanup-'));
  t.after(() => rm(dataRoot, { recursive: true, force: true }));
  const target = path.join(dataRoot, 'state.json');
  const rollbackRoot = path.join(dataRoot, '.restore-rollback-cleanup');
  const warnings = [];
  t.mock.method(console, 'warn', (message) => warnings.push(message));
  let cleanupAttempts = 0;
  const { BackupRestoreTransaction } = createTsRequire(process.cwd(), {
    'node:fs/promises': {
      ...filesystem,
      async rm(filename, options) {
        if (filename === rollbackRoot) {
          cleanupAttempts += 1;
          assert.equal(JSON.parse(await readFile(path.join(rollbackRoot, 'journal.json'), 'utf8')).phase, 'committed');
          await rm(path.join(rollbackRoot, 'state.json'), { force: true });
          throw new Error('Injected cleanup failure with private path and content');
        }
        return rm(filename, options);
      },
    },
  })('./lib/backup-restore-transaction');
  await writeFile(target, 'before');
  const tx = new BackupRestoreTransaction(dataRoot, 'cleanup');
  await tx.write(target, 'after');
  let result;
  let commitError;
  let rollbackError;
  try {
    result = await tx.commit();
  } catch (error) {
    commitError = error;
    try { await tx.rollback(); } catch (error) { rollbackError = error; }
  }
  assert.equal(await readFile(target, 'utf8'), 'after');
  assert.equal(commitError, undefined);
  assert.equal(rollbackError, undefined);
  assert.deepEqual(result, { committed: true, cleanupWarning: 'RESTORE_CLEANUP_PENDING' });
  assert.equal(cleanupAttempts, 1);
  assert.equal(warnings.length, 1);
  assert.doesNotMatch(warnings[0], /private path|content|state\.json/);
  await tx.rollback();
  await tx.rollback();
  assert.equal(await readFile(target, 'utf8'), 'after');
  await transactionModule.BackupRestoreTransaction.recover(dataRoot);
  await transactionModule.BackupRestoreTransaction.recover(dataRoot);
  assert.equal(await readFile(target, 'utf8'), 'after');
  await assert.rejects(() => readFile(path.join(rollbackRoot, 'journal.json')), { code: 'ENOENT' });
});

test('rollback after successful commit is an idempotent no-op for existing and new files', async (t) => {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'sanmao-transaction-finalized-'));
  t.after(() => rm(dataRoot, { recursive: true, force: true }));
  const existing = path.join(dataRoot, 'existing.json');
  const created = path.join(dataRoot, 'created.json');
  await writeFile(existing, 'old');
  const tx = new transactionModule.BackupRestoreTransaction(dataRoot, 'finalized');
  await tx.write(existing, 'new');
  await tx.write(created, 'created');
  let result;
  await assert.rejects(async () => {
    try {
      result = await tx.commit();
      throw new Error('Injected caller failure after commit');
    } catch (error) {
      await tx.rollback();
      throw error;
    }
  }, /Injected caller failure after commit/);
  assert.deepEqual(result, { committed: true });
  await tx.rollback();
  assert.equal(await readFile(existing, 'utf8'), 'new');
  assert.equal(await readFile(created, 'utf8'), 'created');
});

test('repeated rollback preserves restored originals and subsequently created targets', async (t) => {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'sanmao-transaction-repeat-'));
  t.after(() => rm(dataRoot, { recursive: true, force: true }));
  const existing = path.join(dataRoot, 'existing.json');
  const created = path.join(dataRoot, 'created.json');
  await writeFile(existing, 'old');
  const tx = new transactionModule.BackupRestoreTransaction(dataRoot, 'repeat');
  await tx.write(existing, 'new');
  await tx.write(created, 'staged');
  await assert.rejects(() => tx.commit({ failAfterCapture: true }), /Injected restore cutover failure/);
  await tx.rollback();
  await writeFile(created, 'subsequent-write');
  await tx.rollback();
  assert.equal(await readFile(existing, 'utf8'), 'old');
  assert.equal(await readFile(created, 'utf8'), 'subsequent-write');
});

test('failed committed marker remains rollbackable and never starts cleanup', async (t) => {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'sanmao-transaction-marker-'));
  t.after(() => rm(dataRoot, { recursive: true, force: true }));
  const target = path.join(dataRoot, 'state.json');
  const created = path.join(dataRoot, 'created.json');
  const journal = path.join(dataRoot, '.restore-rollback-marker', 'journal.json');
  const { BackupRestoreTransaction } = createTsRequire(process.cwd(), {
    'node:fs/promises': {
      ...filesystem,
      async rename(source, destination) {
        if (destination === journal && JSON.parse(await readFile(source, 'utf8')).phase === 'committed') {
          throw new Error('Injected committed marker failure');
        }
        return filesystem.rename(source, destination);
      },
    },
  })('./lib/backup-restore-transaction');
  await writeFile(target, 'old');
  const tx = new BackupRestoreTransaction(dataRoot, 'marker');
  await tx.write(target, 'new');
  await tx.write(created, 'created');
  await assert.rejects(() => tx.commit(), /Injected committed marker failure/);
  assert.equal(JSON.parse(await readFile(journal, 'utf8')).phase, 'active');
  assert.equal(await readFile(path.join(path.dirname(journal), 'state.json'), 'utf8'), 'old');
  await tx.rollback();
  await tx.rollback();
  assert.equal(await readFile(target, 'utf8'), 'old');
  await assert.rejects(() => readFile(created), { code: 'ENOENT' });
});

test('journal replacement retries transient Windows locks and keeps the previous durable journal', async (t) => {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'sanmao-transaction-journal-retry-'));
  t.after(() => rm(dataRoot, { recursive: true, force: true }));
  const target = path.join(dataRoot, 'state.json');
  const journal = path.join(dataRoot, '.restore-rollback-journal-retry', 'journal.json');
  let transientFailures = 0;
  let committedJournalPhase = null;
  const { BackupRestoreTransaction } = createTsRequire(process.cwd(), {
    'node:fs/promises': {
      ...filesystem,
      async rename(source, destination) {
        if (destination === journal && JSON.parse(await readFile(source, 'utf8')).phase === 'committed') {
          committedJournalPhase = JSON.parse(await readFile(source, 'utf8')).phase;
          if (transientFailures < 2) {
            transientFailures += 1;
          const previous = JSON.parse(await readFile(journal, 'utf8'));
          assert.equal(previous.phase, 'active', 'a failed replacement must leave the last durable journal readable');
          const error = new Error('Temporary journal file lock');
          Object.assign(error, { code: 'EPERM' });
            throw error;
          }
        }
        return filesystem.rename(source, destination);
      },
    },
  })('./lib/backup-restore-transaction');
  await writeFile(target, 'before');
  const tx = new BackupRestoreTransaction(dataRoot, 'journal-retry');
  await tx.write(target, 'after');
  await tx.commit();
  assert.equal(transientFailures, 2);
  assert.equal(committedJournalPhase, 'committed');
  assert.equal(await readFile(target, 'utf8'), 'after');
  await assert.rejects(() => readFile(journal), { code: 'ENOENT' }, 'successful cleanup removes the terminal journal');
});

test('partial rollback resumes without touching already undone targets', async (t) => {
  for (const resume of ['rollback', 'recover']) {
    await t.test(resume, async (t) => {
      const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'sanmao-transaction-resume-'));
      t.after(() => rm(dataRoot, { recursive: true, force: true }));
      const target = path.join(dataRoot, 'state.json');
      const created = path.join(dataRoot, 'created.json');
      const rollbackRoot = path.join(dataRoot, '.restore-rollback-resume');
      let failRollback = true;
      const { BackupRestoreTransaction } = createTsRequire(process.cwd(), {
        'node:fs/promises': {
          ...filesystem,
          async rename(source, destination) {
            if (source === path.join(rollbackRoot, 'state.json') && destination === target && failRollback) {
              failRollback = false;
              throw new Error('Injected rollback interruption');
            }
            return filesystem.rename(source, destination);
          },
        },
      })('./lib/backup-restore-transaction');
      await writeFile(target, 'old');
      const tx = new BackupRestoreTransaction(dataRoot, 'resume');
      await tx.write(target, 'new');
      await tx.write(created, 'created');
      await assert.rejects(() => tx.commit({ failAfterCapture: true }), /Injected restore cutover failure/);
      await assert.rejects(() => tx.rollback(), /Injected rollback interruption/);
      const journal = JSON.parse(await readFile(path.join(rollbackRoot, 'journal.json'), 'utf8'));
      assert.deepEqual(journal.entries.map((entry) => entry.target), [target]);
      await writeFile(created, 'subsequent-write');
      if (resume === 'rollback') {
        await tx.rollback();
        await tx.rollback();
      } else {
        await transactionModule.BackupRestoreTransaction.recover(dataRoot);
        await transactionModule.BackupRestoreTransaction.recover(dataRoot);
      }
      assert.equal(await readFile(target, 'utf8'), 'old');
      assert.equal(await readFile(created, 'utf8'), 'subsequent-write');
    });
  }
});

test('rollback cleanup warning preserves its terminal journal and recovery never undoes later writes', async (t) => {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'sanmao-transaction-rollback-cleanup-'));
  t.after(() => rm(dataRoot, { recursive: true, force: true }));
  const target = path.join(dataRoot, 'state.json');
  const created = path.join(dataRoot, 'created.json');
  const rollbackRoot = path.join(dataRoot, '.restore-rollback-rollback-cleanup');
  const warnings = [];
  t.mock.method(console, 'warn', (message) => warnings.push(message));
  const { BackupRestoreTransaction } = createTsRequire(process.cwd(), {
    'node:fs/promises': {
      ...filesystem,
      async rm(filename, options) {
        if (filename === rollbackRoot) throw new Error('Injected rollback cleanup failure');
        return rm(filename, options);
      },
    },
  })('./lib/backup-restore-transaction');
  await writeFile(target, 'old');
  const tx = new BackupRestoreTransaction(dataRoot, 'rollback-cleanup');
  await tx.write(target, 'new');
  await tx.write(created, 'created');
  await assert.rejects(() => tx.commit({ failAfterCapture: true }), /Injected restore cutover failure/);
  await tx.rollback();
  assert.equal(warnings.length, 1);
  assert.equal(await readFile(target, 'utf8'), 'old');
  assert.equal(JSON.parse(await readFile(path.join(rollbackRoot, 'journal.json'), 'utf8')).phase, 'rolled-back');
  await writeFile(target, 'later-state');
  await writeFile(created, 'later-created');
  await tx.rollback();
  await transactionModule.BackupRestoreTransaction.recover(dataRoot);
  await transactionModule.BackupRestoreTransaction.recover(dataRoot);
  assert.equal(await readFile(target, 'utf8'), 'later-state');
  assert.equal(await readFile(created, 'utf8'), 'later-created');
});

test('committed recovery tolerates partial payload cleanup failure and retries without rollback', async (t) => {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'sanmao-transaction-recovery-cleanup-'));
  t.after(() => rm(dataRoot, { recursive: true, force: true }));
  const target = path.join(dataRoot, 'state.json');
  const rollbackRoot = path.join(dataRoot, '.restore-rollback-recovery-cleanup');
  const backup = path.join(rollbackRoot, 'state.json');
  await mkdir(rollbackRoot);
  await writeFile(target, 'new');
  await writeFile(backup, 'old');
  await writeFile(path.join(rollbackRoot, 'journal.json'), JSON.stringify({
    phase: 'committed', entries: [{ target, existed: true, backup, captured: true }], operations: [],
  }));
  const warnings = [];
  t.mock.method(console, 'warn', (message) => warnings.push(message));
  const { BackupRestoreTransaction } = createTsRequire(process.cwd(), {
    'node:fs/promises': {
      ...filesystem,
      async rm(filename, options) {
        if (filename === backup) {
          await rm(filename, options);
          throw new Error('Injected partial payload cleanup failure');
        }
        return rm(filename, options);
      },
    },
  })('./lib/backup-restore-transaction');
  await BackupRestoreTransaction.recover(dataRoot);
  assert.equal(await readFile(target, 'utf8'), 'new');
  assert.equal(warnings.length, 1);
  assert.equal(JSON.parse(await readFile(path.join(rollbackRoot, 'journal.json'), 'utf8')).phase, 'committed');
  await BackupRestoreTransaction.recover(dataRoot);
  assert.equal(await readFile(target, 'utf8'), 'new');
  await assert.rejects(() => readFile(path.join(rollbackRoot, 'journal.json')), { code: 'ENOENT' });
});

test('finalized transactions reject staging and repeated commit without altering live files', async (t) => {
  for (const outcome of ['committed', 'rolled-back']) {
    await t.test(outcome, async (t) => {
      const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'sanmao-transaction-terminal-'));
      t.after(() => rm(dataRoot, { recursive: true, force: true }));
      const target = path.join(dataRoot, 'state.json');
      await writeFile(target, 'old');
      const tx = new transactionModule.BackupRestoreTransaction(dataRoot, 'terminal');
      await tx.write(target, 'new');
      if (outcome === 'committed') await tx.commit();
      else await tx.rollback();
      await assert.rejects(() => tx.write(target, 'invalid'), /already finalized/);
      await assert.rejects(() => tx.copy(target, target), /already finalized/);
      await assert.rejects(() => tx.remove(target), /already finalized/);
      await assert.rejects(() => tx.commit(), /already finalized/);
      assert.equal(await readFile(target, 'utf8'), outcome === 'committed' ? 'new' : 'old');
    });
  }
});

test('recovers a rollback journal left by an interrupted restore', async () => {
  const journalRoot = await mkdtemp(path.join(os.tmpdir(), 'sanmao-transaction-journal-'));
  try {
    const target = path.join(journalRoot, 'state.json');
    const rollback = path.join(journalRoot, '.restore-rollback-crash', 'state.json');
    const journal = path.join(journalRoot, '.restore-rollback-crash', 'journal.json');
    await writeFile(target, 'new-state');
    await mkdir(path.join(journalRoot, '.restore-rollback-crash'), { recursive: true });
    await writeFile(rollback, 'old-state');
    await writeFile(journal, JSON.stringify([{ target, existed: true, backup: rollback, captured: true }]));
    await transactionModule.BackupRestoreTransaction.recover(journalRoot);
    assert.equal(await readFile(target, 'utf8'), 'old-state');
  } finally {
    await rm(journalRoot, { recursive: true, force: true });
  }
});

test('does not delete a live file when capture was journaled before the move completed', async () => {
  const journalRoot = await mkdtemp(path.join(os.tmpdir(), 'sanmao-transaction-pre-capture-'));
  try {
    const target = path.join(journalRoot, 'state.json');
    const rollbackRoot = path.join(journalRoot, '.restore-rollback-pre-capture');
    await writeFile(target, 'original');
    await mkdir(rollbackRoot, { recursive: true });
    await writeFile(path.join(rollbackRoot, 'journal.json'), JSON.stringify({
      phase: 'active',
      entries: [{ target, existed: true, backup: path.join(rollbackRoot, 'state.json'), captured: false }],
      operations: [],
    }));
    await transactionModule.BackupRestoreTransaction.recover(journalRoot);
    assert.equal(await readFile(target, 'utf8'), 'original');
  } finally {
    await rm(journalRoot, { recursive: true, force: true });
  }
});

test('recovers when the old file was moved before the capture marker was flushed', async () => {
  const journalRoot = await mkdtemp(path.join(os.tmpdir(), 'sanmao-transaction-mid-capture-'));
  try {
    const target = path.join(journalRoot, 'state.json');
    const rollbackRoot = path.join(journalRoot, '.restore-rollback-mid-capture');
    const rollback = path.join(rollbackRoot, 'state.json');
    await mkdir(rollbackRoot, { recursive: true });
    await writeFile(rollback, 'original');
    await writeFile(path.join(rollbackRoot, 'journal.json'), JSON.stringify({
      phase: 'active',
      entries: [{ target, existed: true, backup: rollback, captured: false }],
      operations: [],
    }));
    await transactionModule.BackupRestoreTransaction.recover(journalRoot);
    assert.equal(await readFile(target, 'utf8'), 'original');
  } finally {
    await rm(journalRoot, { recursive: true, force: true });
  }
});

test('keeps a committed transaction and only removes its journal after cutover', async () => {
  const commitRoot = await mkdtemp(path.join(os.tmpdir(), 'sanmao-transaction-commit-'));
  try {
    const target = path.join(commitRoot, 'state.json');
    await writeFile(target, 'before');
    const tx = new transactionModule.BackupRestoreTransaction(commitRoot, 'durable');
    await tx.write(target, 'after');
    const journal = path.join(commitRoot, '.restore-rollback-durable', 'journal.json');
    const committed = JSON.parse(await readFile(journal, 'utf8'));
    assert.equal(committed.phase, 'active');
    await tx.commit();
    await assert.rejects(() => readFile(journal));
    await transactionModule.BackupRestoreTransaction.recover(commitRoot);
    assert.equal(await readFile(target, 'utf8'), 'after');
  } finally {
    await rm(commitRoot, { recursive: true, force: true });
  }
});

test('multi-root cutover failure after capture restores every physical root', async () => {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'sanmao-transaction-multi-root-'));
  const externalRoot = await mkdtemp(path.join(os.tmpdir(), 'sanmao-transaction-media-'));
  try {
    const state = path.join(dataRoot, 'state.json');
    const media = path.join(externalRoot, 'images', 'one.bin');
    await mkdir(path.dirname(media), { recursive: true });
    await writeFile(state, 'old-state');
    await writeFile(media, 'old-media');
    const tx = new transactionModule.BackupRestoreTransaction(dataRoot, 'multi-root');
    await tx.write(state, 'new-state');
    await tx.write(media, 'new-media');
    await assert.rejects(() => tx.commit({ failAfterCapture: true }), /Injected restore cutover failure/);
    await tx.rollback();
    assert.equal(await readFile(state, 'utf8'), 'old-state');
    assert.equal(await readFile(media, 'utf8'), 'old-media');
  } finally {
    await rm(dataRoot, { recursive: true, force: true });
    await rm(externalRoot, { recursive: true, force: true });
  }
});


test('long external media paths can commit and recover without sharing staging files', async (t) => {
  const sandbox = await mkdtemp(path.join(os.tmpdir(), 'sanmao-long-restore-'));
  t.after(() => rm(sandbox, { recursive: true, force: true }));
  const dataRoot = path.join(sandbox, 'data');
  const filename = 'image-'.repeat(14) + '.png';
  const left = path.join(sandbox, 'media', 'first-' + 'a'.repeat(94), filename);
  const right = path.join(sandbox, 'media', 'other-' + 'b'.repeat(94), filename);
  for (const file of [left, right]) {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, 'original');
  }
  const source = path.join(sandbox, 'incoming');
  await writeFile(source, 'left');

  const first = new transactionModule.BackupRestoreTransaction(dataRoot, 'long-commit');
  await first.copy(source, left);
  await first.write(right, 'right');
  assert.deepEqual(await first.commit(), { committed: true });
  assert.equal(await readFile(left, 'utf8'), 'left');
  assert.equal(await readFile(right, 'utf8'), 'right');

  const interrupted = new transactionModule.BackupRestoreTransaction(dataRoot, 'long-recover');
  await interrupted.write(left, 'new-left');
  await interrupted.write(right, 'new-right');
  await assert.rejects(() => interrupted.commit({ failAfterCapture: true }), /Injected restore cutover failure/);
  await assert.rejects(readFile(left), { code: 'ENOENT' });
  await assert.rejects(readFile(right), { code: 'ENOENT' });
  assert.deepEqual(await transactionModule.BackupRestoreTransaction.recover(dataRoot), {});
  assert.equal(await readFile(left, 'utf8'), 'left');
  assert.equal(await readFile(right, 'utf8'), 'right');
});

test('recovers an external backup recorded with the old encoded path', async (t) => {
  const sandbox = await mkdtemp(path.join(os.tmpdir(), 'sanmao-old-external-'));
  t.after(() => rm(sandbox, { recursive: true, force: true }));
  const dataRoot = path.join(sandbox, 'data');
  const target = path.join(sandbox, 'image.png');
  const root = path.join(dataRoot, '.restore-rollback-old-external');
  const backup = path.join(root, 'external', Buffer.from(target).toString('base64url'));
  await mkdir(path.dirname(backup), { recursive: true });
  await writeFile(backup, 'original');
  await writeFile(path.join(root, 'journal.json'), JSON.stringify({ version: 1, phase: 'active', entries: [{
    target, existed: true, backup, captured: true, sha256: createHash('sha256').update('original').digest('hex'),
  }] }));

  assert.deepEqual(await transactionModule.BackupRestoreTransaction.recover(dataRoot), {});
  assert.equal(await readFile(target, 'utf8'), 'original');
  await assert.rejects(readFile(backup), { code: 'ENOENT' });
});

test('missing captured backup refuses rollback and preserves live state and recovery journal', async (t) => {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'sanmao-transaction-missing-backup-'));
  t.after(() => rm(dataRoot, { recursive: true, force: true }));
  const target = path.join(dataRoot, 'state.json');
  const rollbackRoot = path.join(dataRoot, '.restore-rollback-missing-backup');
  const backup = path.join(rollbackRoot, 'state.json');
  await writeFile(target, 'old');
  const tx = new transactionModule.BackupRestoreTransaction(dataRoot, 'missing-backup');
  await tx.write(target, 'new');
  await assert.rejects(() => tx.commit({ failAfterCapture: true }), /Injected restore cutover failure/);
  await rm(backup, { force: true });
  await writeFile(target, 'live-after-interruption');

  await assert.rejects(() => tx.rollback(), /恢复回滚副本缺失/);
  assert.equal(await readFile(target, 'utf8'), 'live-after-interruption');
  assert.equal(JSON.parse(await readFile(path.join(rollbackRoot, 'journal.json'), 'utf8')).phase, 'active');
  await assert.rejects(() => transactionModule.BackupRestoreTransaction.recover(dataRoot), /恢复回滚副本缺失/);
  assert.equal(await readFile(target, 'utf8'), 'live-after-interruption');
  assert.equal(JSON.parse(await readFile(path.join(rollbackRoot, 'journal.json'), 'utf8')).phase, 'active');
});

test('malformed restore journal refuses recovery without cleaning transaction evidence', async (t) => {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'sanmao-transaction-malformed-journal-'));
  t.after(() => rm(dataRoot, { recursive: true, force: true }));
  const rollbackRoot = path.join(dataRoot, '.restore-rollback-malformed');
  const target = path.join(dataRoot, 'state.json');
  const journal = path.join(rollbackRoot, 'journal.json');
  await mkdir(rollbackRoot, { recursive: true });
  await writeFile(target, 'current');
  await writeFile(journal, JSON.stringify({ phase: 'active', entries: 'not-an-array', operations: [] }));

  await assert.rejects(() => transactionModule.BackupRestoreTransaction.recover(dataRoot), /恢复事务日志条目无效/);
  assert.equal(await readFile(target, 'utf8'), 'current');
  assert.equal((await readFile(journal, 'utf8')).includes('not-an-array'), true);
  assert.deepEqual((await readdir(dataRoot)).sort(), ['.restore-rollback-malformed', 'state.json']);
});

test('same-volume rollback needs no second payload copy when copies fail with ENOSPC', async (t) => {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'sanmao-rollback-enospc-'));
  t.after(() => rm(dataRoot, { recursive: true, force: true }));
  const target = path.join(dataRoot, 'large.bin');
  const original = Buffer.alloc(2 * 1024 * 1024, 17);
  let copies = 0;
  const { BackupRestoreTransaction } = createTsRequire(process.cwd(), {
    'node:fs/promises': {
      ...filesystem,
      async copyFile() {
        copies += 1;
        throw Object.assign(new Error('Injected full-volume copy failure'), { code: 'ENOSPC' });
      },
    },
  })('./lib/backup-restore-transaction');
  await writeFile(target, original);
  const tx = new BackupRestoreTransaction(dataRoot, 'enospc');
  await tx.write(target, 'replacement');
  await assert.rejects(() => tx.commit({ failAfterCapture: true }), /Injected restore cutover failure/);
  await writeFile(target, 'partial cutover');
  await tx.rollback();
  assert.deepEqual(await readFile(target), original);
  assert.equal(copies, 0);
  await assert.rejects(readFile(path.join(dataRoot, '.restore-rollback-enospc', 'journal.json')), { code: 'ENOENT' });
});

test('legacy rollback interrupted after moving its backup is explicitly unverified and keeps evidence', async (t) => {
  for (const format of ['array', 'object']) {
    await t.test(format, async (t) => {
      const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'sanmao-rollback-legacy-'));
      t.after(() => rm(dataRoot, { recursive: true, force: true }));
      const target = path.join(dataRoot, 'state.json');
      const rollbackRoot = path.join(dataRoot, '.restore-rollback-legacy');
      const backup = path.join(rollbackRoot, 'state.json');
      const journal = path.join(rollbackRoot, 'journal.json');
      const entries = [{ target, existed: true, backup, captured: true }];
      await mkdir(rollbackRoot);
      await writeFile(backup, 'original');
      await writeFile(journal, JSON.stringify(format === 'array' ? entries : { phase: 'active', entries, operations: [] }));
      // Reproduce the old implementation's rename-before-progress crash window.
      await filesystem.rename(backup, target);
      const warnings = [];
      t.mock.method(console, 'warn', (message) => warnings.push(message));
      assert.deepEqual(await transactionModule.BackupRestoreTransaction.recover(dataRoot), {
        integrityWarning: 'RESTORE_LEGACY_INTEGRITY_UNVERIFIED',
      });
      assert.equal(await readFile(target, 'utf8'), 'original');
      const recovered = JSON.parse(await readFile(journal, 'utf8'));
      assert.equal(recovered.phase, 'rolled-back');
      assert.deepEqual(recovered.legacyUnverifiedTargets, [target]);
      assert.ok(warnings.some((message) => message.includes('RESTORE_LEGACY_INTEGRITY_UNVERIFIED')));
      assert.ok(warnings.every((message) => !message.includes(target)));
      await writeFile(target, 'later-write');
      await transactionModule.BackupRestoreTransaction.recover(dataRoot);
      assert.equal(await readFile(target, 'utf8'), 'later-write');
      assert.equal(JSON.parse(await readFile(journal, 'utf8')).phase, 'rolled-back');
    });
  }
});

test('durable digest and intent resume a consumed backup after rename or progress-write interruption', async (t) => {
  for (const interruption of ['rename', 'progress']) {
    for (const resume of ['rollback', 'recover', 'tampered target']) {
      await t.test(`${interruption}: ${resume}`, async (t) => {
        const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'sanmao-rollback-durable-'));
        t.after(() => rm(dataRoot, { recursive: true, force: true }));
        const target = path.join(dataRoot, 'state.json');
        const rollbackRoot = path.join(dataRoot, '.restore-rollback-durable');
        const backup = path.join(rollbackRoot, 'state.json');
        const journal = path.join(rollbackRoot, 'journal.json');
        const digest = createHash('sha256').update('original').digest('hex');
        let interrupt = true;
        let restored = false;
        const { BackupRestoreTransaction } = createTsRequire(process.cwd(), {
          'node:fs/promises': {
            ...filesystem,
            async writeFile(filename, contents, options) {
              if (filename === journal + '.tmp') assert.equal(options.flush, true);
              return writeFile(filename, contents, options);
            },
            async rename(source, destination) {
              if (source === backup && destination === target) {
                const durable = JSON.parse(await readFile(journal, 'utf8'));
                assert.equal(durable.version, 1);
                assert.equal(durable.entries[0].sha256, digest);
                assert.equal(durable.entries[0].rollbackStarted, true);
                await filesystem.rename(source, destination);
                restored = true;
                if (interrupt && interruption === 'rename') {
                  interrupt = false;
                  throw new Error('Injected interruption after rollback rename');
                }
                return;
              }
              if (interrupt && interruption === 'progress' && restored && destination === journal) {
                interrupt = false;
                throw new Error('Injected interruption before progress publication');
              }
              return filesystem.rename(source, destination);
            },
          },
        })('./lib/backup-restore-transaction');
        await writeFile(target, 'original');
        const tx = new BackupRestoreTransaction(dataRoot, 'durable');
        await tx.write(target, 'replacement');
        await assert.rejects(() => tx.commit({ failAfterCapture: true }), /Injected restore cutover failure/);
        await assert.rejects(() => tx.rollback(), /Injected interruption/);
        await assert.rejects(readFile(backup), { code: 'ENOENT' });
        assert.equal(await readFile(target, 'utf8'), 'original');
        assert.equal(JSON.parse(await readFile(journal, 'utf8')).entries[0].rollbackStarted, true);
        if (resume === 'tampered target') {
          await writeFile(target, 'tampered');
          await assert.rejects(() => transactionModule.BackupRestoreTransaction.recover(dataRoot), /目标摘要不匹配/);
          await assert.rejects(() => tx.rollback(), /目标摘要不匹配/);
          assert.equal(await readFile(target, 'utf8'), 'tampered');
          assert.equal(JSON.parse(await readFile(journal, 'utf8')).phase, 'active');
        } else {
          if (resume === 'rollback') await tx.rollback();
          else await transactionModule.BackupRestoreTransaction.recover(dataRoot);
          assert.equal(await readFile(target, 'utf8'), 'original');
          await assert.rejects(readFile(journal), { code: 'ENOENT' });
        }
      });
    }
  }
});

test('ENOSPC writing rollback intent preserves the original and allows a later retry', async (t) => {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'sanmao-rollback-intent-full-'));
  t.after(() => rm(dataRoot, { recursive: true, force: true }));
  const target = path.join(dataRoot, 'state.json');
  const rollbackRoot = path.join(dataRoot, '.restore-rollback-full');
  const journal = path.join(rollbackRoot, 'journal.json');
  let failIntent = true;
  const { BackupRestoreTransaction } = createTsRequire(process.cwd(), {
    'node:fs/promises': {
      ...filesystem,
      async writeFile(filename, contents, options) {
        if (filename === journal + '.tmp' && failIntent && JSON.parse(contents).entries.some((entry) => entry.rollbackStarted)) {
          failIntent = false;
          throw Object.assign(new Error('Injected metadata ENOSPC'), { code: 'ENOSPC' });
        }
        return writeFile(filename, contents, options);
      },
    },
  })('./lib/backup-restore-transaction');
  await writeFile(target, 'original');
  const tx = new BackupRestoreTransaction(dataRoot, 'full');
  await tx.write(target, 'replacement');
  await assert.rejects(() => tx.commit({ failAfterCapture: true }), /Injected restore cutover failure/);
  await writeFile(target, 'partial');
  await assert.rejects(() => tx.rollback(), { code: 'ENOSPC' });
  assert.equal(await readFile(path.join(rollbackRoot, 'state.json'), 'utf8'), 'original');
  assert.equal(await readFile(target, 'utf8'), 'partial');
  assert.equal(JSON.parse(await readFile(journal, 'utf8')).entries[0].rollbackStarted, undefined);
  await transactionModule.BackupRestoreTransaction.recover(dataRoot);
  assert.equal(await readFile(target, 'utf8'), 'original');
});

test('new journals reject a corrupted backup or missing backup without durable rollback intent', async (t) => {
  for (const scenario of ['corrupted backup', 'missing backup']) {
    await t.test(scenario, async (t) => {
      const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'sanmao-rollback-strict-'));
      t.after(() => rm(dataRoot, { recursive: true, force: true }));
      const target = path.join(dataRoot, 'state.json');
      const rollbackRoot = path.join(dataRoot, '.restore-rollback-strict');
      const backup = path.join(rollbackRoot, 'state.json');
      const journal = path.join(rollbackRoot, 'journal.json');
      await writeFile(target, 'original');
      const tx = new transactionModule.BackupRestoreTransaction(dataRoot, 'strict');
      await tx.write(target, 'replacement');
      await assert.rejects(() => tx.commit({ failAfterCapture: true }), /Injected restore cutover failure/);
      // Even a matching target cannot explain a consumed backup without intent.
      await writeFile(target, 'original');
      if (scenario === 'missing backup') await rm(backup);
      else await writeFile(backup, 'tampered');
      const unchangedJournal = await readFile(journal, 'utf8');
      const pattern = scenario === 'missing backup' ? /回滚副本缺失/ : /副本摘要不匹配/;
      await assert.rejects(() => tx.rollback(), pattern);
      await assert.rejects(() => transactionModule.BackupRestoreTransaction.recover(dataRoot), pattern);
      assert.equal(await readFile(target, 'utf8'), 'original');
      assert.equal(await readFile(journal, 'utf8'), unchangedJournal);
    });
  }
});

test('versioned journals cannot fall back to undigested legacy recovery', async (t) => {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'sanmao-rollback-version-'));
  t.after(() => rm(dataRoot, { recursive: true, force: true }));
  const target = path.join(dataRoot, 'state.json');
  const rollbackRoot = path.join(dataRoot, '.restore-rollback-version');
  const journal = path.join(rollbackRoot, 'journal.json');
  const entry = { target, backup: path.join(rollbackRoot, 'state.json'), existed: true, captured: true };
  await mkdir(rollbackRoot);
  await writeFile(target, 'preserve');
  for (const invalid of [
    { version: 1, phase: 'active', entries: [entry] },
    { version: 1, phase: 'active', entries: [{ ...entry, sha256: 'invalid' }] },
    { version: 1, phase: 'active', entries: [{ ...entry, rollbackStarted: true }] },
    { version: 1, phase: 'active', entries: [{ ...entry, sha256: '0'.repeat(64), rollbackStarted: 'yes' }] },
    { version: 1, phase: 'rolled-back', entries: [], legacyUnverifiedTargets: [target] },
    { version: 2, phase: 'committed', entries: [] },
    { version: null, phase: 'active', entries: [entry] },
    { version: '1', phase: 'active', entries: [entry] },
  ]) {
    const contents = JSON.stringify(invalid);
    await writeFile(journal, contents);
    await assert.rejects(() => transactionModule.BackupRestoreTransaction.recover(dataRoot), /日志.*无效/);
    assert.equal(await readFile(journal, 'utf8'), contents);
    assert.equal(await readFile(target, 'utf8'), 'preserve');
  }
});

test('legacy missing backups still refuse absent or non-file targets', async (t) => {
  for (const kind of ['missing', 'directory']) {
    await t.test(kind, async (t) => {
      const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'sanmao-rollback-legacy-missing-'));
      t.after(() => rm(dataRoot, { recursive: true, force: true }));
      const target = path.join(dataRoot, 'state.json');
      const rollbackRoot = path.join(dataRoot, '.restore-rollback-missing');
      const journal = path.join(rollbackRoot, 'journal.json');
      await mkdir(rollbackRoot);
      if (kind === 'directory') await mkdir(target);
      const contents = JSON.stringify([{ target, existed: true, captured: true, backup: path.join(rollbackRoot, 'state.json') }]);
      await writeFile(journal, contents);
      await assert.rejects(() => transactionModule.BackupRestoreTransaction.recover(dataRoot), /回滚副本缺失/);
      assert.equal(await readFile(journal, 'utf8'), contents);
    });
  }
});

test('cross-volume rollback keeps its backup across ENOSPC and interrupted progress', async (t) => {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'sanmao-rollback-exdev-'));
  t.after(() => rm(dataRoot, { recursive: true, force: true }));
  const target = path.join(dataRoot, 'state.json');
  const rollbackRoot = path.join(dataRoot, '.restore-rollback-exdev');
  const backup = path.join(rollbackRoot, 'state.json');
  const journal = path.join(rollbackRoot, 'journal.json');
  let failCopy = true;
  let copied = false;
  let failProgress = true;
  const { BackupRestoreTransaction } = createTsRequire(process.cwd(), {
    'node:fs/promises': {
      ...filesystem,
      async rename(source, destination) {
        if (source === backup && destination === target) throw Object.assign(new Error('Injected cross-device rename'), { code: 'EXDEV' });
        if (destination === journal && copied && failProgress) {
          failProgress = false;
          throw new Error('Injected cross-volume progress failure');
        }
        return filesystem.rename(source, destination);
      },
      async copyFile(source, destination) {
        if (failCopy) {
          failCopy = false;
          throw Object.assign(new Error('Injected cross-volume ENOSPC'), { code: 'ENOSPC' });
        }
        await filesystem.copyFile(source, destination);
        copied = true;
      },
    },
  })('./lib/backup-restore-transaction');
  await writeFile(target, 'original');
  const tx = new BackupRestoreTransaction(dataRoot, 'exdev');
  await tx.write(target, 'replacement');
  await assert.rejects(() => tx.commit({ failAfterCapture: true }), /Injected restore cutover failure/);
  await writeFile(target, 'partial');
  await assert.rejects(() => tx.rollback(), { code: 'ENOSPC' });
  assert.equal(await readFile(backup, 'utf8'), 'original');
  assert.equal(await readFile(target, 'utf8'), 'partial');
  await assert.rejects(() => tx.rollback(), /Injected cross-volume progress failure/);
  assert.equal(await readFile(backup, 'utf8'), 'original');
  assert.equal(await readFile(target, 'utf8'), 'original');
  assert.equal(JSON.parse(await readFile(journal, 'utf8')).entries[0].rollbackStarted, true);
  await transactionModule.BackupRestoreTransaction.recover(dataRoot);
  assert.equal(await readFile(target, 'utf8'), 'original');
  await assert.rejects(readFile(journal), { code: 'ENOENT' });
});

test('replacement fallback can recover a crash after removing the conflicting target', async (t) => {
  for (const code of ['EEXIST', 'EPERM']) {
    await t.test(code, async (t) => {
      const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'sanmao-rollback-replace-'));
      t.after(() => rm(dataRoot, { recursive: true, force: true }));
      const target = path.join(dataRoot, 'state.json');
      const backup = path.join(dataRoot, '.restore-rollback-replace', 'state.json');
      let attempts = 0;
      const { BackupRestoreTransaction } = createTsRequire(process.cwd(), {
        'node:fs/promises': {
          ...filesystem,
          async rename(source, destination) {
            if (source === backup && destination === target) {
              if (++attempts === 1) throw Object.assign(new Error('Injected target conflict'), { code });
              throw new Error('Injected interruption after target removal');
            }
            return filesystem.rename(source, destination);
          },
        },
      })('./lib/backup-restore-transaction');
      await writeFile(target, 'original');
      const tx = new BackupRestoreTransaction(dataRoot, 'replace');
      await tx.write(target, 'replacement');
      await assert.rejects(() => tx.commit({ failAfterCapture: true }), /Injected restore cutover failure/);
      await writeFile(target, 'partial');
      await assert.rejects(() => tx.rollback(), /Injected interruption after target removal/);
      await assert.rejects(readFile(target), { code: 'ENOENT' });
      assert.equal(await readFile(backup, 'utf8'), 'original');
      await transactionModule.BackupRestoreTransaction.recover(dataRoot);
      assert.equal(await readFile(target, 'utf8'), 'original');
    });
  }
});

test('versioned pre-capture journals require the unchanged original digest', async (t) => {
  for (const tampered of [false, true]) {
    await t.test(tampered ? 'mismatch' : 'matching original', async (t) => {
      const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'sanmao-rollback-pre-capture-'));
      t.after(() => rm(dataRoot, { recursive: true, force: true }));
      const target = path.join(dataRoot, 'state.json');
      const rollbackRoot = path.join(dataRoot, '.restore-rollback-pre-capture');
      const journal = path.join(rollbackRoot, 'journal.json');
      await mkdir(rollbackRoot);
      await writeFile(target, tampered ? 'tampered' : 'original');
      await writeFile(journal, JSON.stringify({ version: 1, phase: 'active', entries: [{
        target, existed: true, captured: false, backup: path.join(rollbackRoot, 'state.json'),
        sha256: createHash('sha256').update('original').digest('hex'),
      }] }));
      if (tampered) {
        await assert.rejects(() => transactionModule.BackupRestoreTransaction.recover(dataRoot), /目标摘要不匹配/);
        assert.equal(await readFile(target, 'utf8'), 'tampered');
        assert.equal(JSON.parse(await readFile(journal, 'utf8')).phase, 'active');
      } else {
        assert.deepEqual(await transactionModule.BackupRestoreTransaction.recover(dataRoot), {});
        assert.equal(await readFile(target, 'utf8'), 'original');
        await assert.rejects(readFile(journal), { code: 'ENOENT' });
      }
    });
  }
});

test('legacy backups gain a strict retry digest without claiming original integrity', async (t) => {
  const dataRoot = await mkdtemp(path.join(os.tmpdir(), 'sanmao-rollback-legacy-digest-'));
  t.after(() => rm(dataRoot, { recursive: true, force: true }));
  const target = path.join(dataRoot, 'state.json');
  const rollbackRoot = path.join(dataRoot, '.restore-rollback-legacy-digest');
  const backup = path.join(rollbackRoot, 'state.json');
  const journal = path.join(rollbackRoot, 'journal.json');
  const warnings = [];
  t.mock.method(console, 'warn', (message) => warnings.push(message));
  await mkdir(rollbackRoot);
  await writeFile(backup, 'original');
  await writeFile(journal, JSON.stringify([{ target, existed: true, captured: true, backup }]));
  const { BackupRestoreTransaction } = createTsRequire(process.cwd(), {
    'node:fs/promises': {
      ...filesystem,
      async rename(source, destination) {
        await filesystem.rename(source, destination);
        if (source === backup && destination === target) throw new Error('Injected legacy rename interruption');
      },
    },
  })('./lib/backup-restore-transaction');
  await assert.rejects(() => BackupRestoreTransaction.recover(dataRoot), /Injected legacy rename interruption/);
  const durable = JSON.parse(await readFile(journal, 'utf8'));
  assert.equal(durable.version, undefined);
  assert.equal(durable.entries[0].sha256, createHash('sha256').update('original').digest('hex'));
  assert.equal(durable.entries[0].rollbackStarted, true);
  assert.deepEqual(durable.legacyUnverifiedTargets, [target]);
  await writeFile(target, 'tampered');
  await assert.rejects(() => transactionModule.BackupRestoreTransaction.recover(dataRoot), /目标摘要不匹配/);
  assert.equal(await readFile(target, 'utf8'), 'tampered');
  assert.equal(JSON.parse(await readFile(journal, 'utf8')).phase, 'active');
  await writeFile(target, 'original');
  assert.deepEqual(await transactionModule.BackupRestoreTransaction.recover(dataRoot), {
    integrityWarning: 'RESTORE_LEGACY_INTEGRITY_UNVERIFIED',
  });
  assert.equal(JSON.parse(await readFile(journal, 'utf8')).phase, 'rolled-back');
  assert.ok(warnings.some((message) => message.includes('RESTORE_LEGACY_INTEGRITY_UNVERIFIED')));
});
