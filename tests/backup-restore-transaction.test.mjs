import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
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
