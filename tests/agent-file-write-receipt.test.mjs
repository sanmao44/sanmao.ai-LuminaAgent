import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const requireTs = createTsRequire(process.cwd());
const { createAgentFilesystemWriteReceipt } = requireTs('./lib/agent/filesystem-write-receipt');

test('local filesystem write receipts expose authorized relative paths and distinguish verification evidence', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-agent-write-receipt-'));
  const otherRoot = await mkdtemp(path.join(os.tmpdir(), 'sanmao-agent-write-outside-'));
  const serverName = '本地文件';
  const base = {
    catalogId: 'filesystem', transport: 'stdio', serverName, writeRoots: [root],
  };
  try {
    const edit = createAgentFilesystemWriteReceipt({
      ...base,
      toolName: 'edit_file',
      args: { path: path.join(root, 'src', 'agent.ts') },
      outcome: {
        ok: true, source: `MCP · ${serverName}`, editVerified: true, editBaseSha256: 'a'.repeat(64),
        content: `--- ${path.join(root, 'src', 'agent.ts')}\n+++ ${path.join(root, 'src', 'agent.ts')}\n@@ -1 +1 @@\n-old\n+new`,
      },
    });
    assert.deepEqual(edit, {
      operation: 'edit_file', mode: 'mutation', status: 'succeeded',
      paths: [{ role: 'target', path: 'src/agent.ts', rootLabel: path.basename(root) }],
      verification: 'readback_verified',
      diff: `--- ${path.basename(root)}/src/agent.ts\n+++ ${path.basename(root)}/src/agent.ts\n@@ -1 +1 @@\n-old\n+new`,
    });
    assert.doesNotMatch(edit.diff, new RegExp(root.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')));

    const write = createAgentFilesystemWriteReceipt({
      ...base,
      toolName: 'write_file',
      args: { path: path.join(root, 'new.txt') },
      outcome: { ok: true, source: `MCP · ${serverName}` },
    });
    assert.equal(write?.verification, 'tool_reported_success');

    const preview = createAgentFilesystemWriteReceipt({
      ...base,
      toolName: 'edit_file',
      args: { path: path.join(root, 'src', 'agent.ts'), dryRun: true },
      outcome: { ok: true, source: `MCP · ${serverName}` },
    });
    assert.equal(preview?.mode, 'preview');
    assert.equal(preview?.verification, 'preview_only');

    const failed = createAgentFilesystemWriteReceipt({
      ...base,
      toolName: 'write_file',
      args: { path: path.join(root, 'new.txt') },
      outcome: { ok: false, source: `MCP · ${serverName}`, error: 'write failed' },
    });
    assert.equal(failed?.status, 'failed');
    assert.equal(failed?.verification, 'not_verified');

    const move = createAgentFilesystemWriteReceipt({
      ...base,
      toolName: 'move_file',
      args: { source: path.join(root, 'old.txt'), destination: path.join(root, 'new.txt') },
      outcome: { ok: true, source: `MCP · ${serverName}`, moveVerified: true },
    });
    assert.deepEqual(move?.paths.map(({ role, path: filePath }) => [role, filePath]), [
      ['source', 'old.txt'], ['destination', 'new.txt'],
    ]);
    assert.equal(move?.verification, 'move_verified');

    assert.equal(createAgentFilesystemWriteReceipt({
      ...base, catalogId: 'remote-filesystem', toolName: 'write_file',
      args: { path: path.join(root, 'new.txt') }, outcome: { ok: true, source: `MCP · ${serverName}` },
    }), undefined);
    assert.equal(createAgentFilesystemWriteReceipt({
      ...base, toolName: 'write_file', args: { path: path.join(root, 'new.txt') },
      outcome: { ok: true, source: 'MCP · unrelated server' },
    }), undefined);
    assert.equal(createAgentFilesystemWriteReceipt({
      ...base, toolName: 'write_file', args: { path: path.join(otherRoot, 'secret.txt') },
      outcome: { ok: true, source: `MCP · ${serverName}` },
    }), undefined);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(otherRoot, { recursive: true, force: true });
  }
});
