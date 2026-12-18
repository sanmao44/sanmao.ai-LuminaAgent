import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const requireTs = createTsRequire(process.cwd());
const { createAgentFilesystemReadReceipt } = requireTs('./lib/agent/filesystem-read-receipt');

test('local filesystem reads retain only an authorized relative path and digest presence', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'sanmao-agent-read-receipt-'));
  const otherRoot = await mkdtemp(path.join(os.tmpdir(), 'sanmao-agent-read-outside-'));
  const serverName = '本地文件';
  const base = { catalogId: 'filesystem', transport: 'stdio', serverName, readRoots: [root], toolName: 'read_text_file' };
  try {
    const receipt = createAgentFilesystemReadReceipt({
      ...base,
      args: { path: path.join(root, 'src', 'agent.ts') },
      outcome: { ok: true, source: `MCP · ${serverName}`, fileTextSha256: 'a'.repeat(64), content: 'secret file body' },
    });
    assert.deepEqual(receipt, {
      path: { role: 'target', rootLabel: path.basename(root), path: 'src/agent.ts' },
      status: 'succeeded',
      content_digest_recorded: true,
    });
    assert.doesNotMatch(JSON.stringify(receipt), /secret file body|[a-f0-9]{64}/u);

    const withoutDigest = createAgentFilesystemReadReceipt({
      ...base,
      args: { path: path.join(root, 'readme.md') },
      outcome: { ok: true, source: `MCP · ${serverName}`, content: 'body is never retained' },
    });
    assert.equal(withoutDigest?.content_digest_recorded, false);

    assert.equal(createAgentFilesystemReadReceipt({
      ...base, args: { path: path.join(otherRoot, 'secret.txt') },
      outcome: { ok: true, source: `MCP · ${serverName}`, fileTextSha256: 'a'.repeat(64) },
    }), undefined);
    assert.equal(createAgentFilesystemReadReceipt({
      ...base, args: { path: path.join(root, 'agent.ts') },
      outcome: { ok: false, source: `MCP · ${serverName}`, fileTextSha256: 'a'.repeat(64) },
    }), undefined);
    assert.equal(createAgentFilesystemReadReceipt({
      ...base, transport: 'http', args: { path: path.join(root, 'agent.ts') },
      outcome: { ok: true, source: `MCP · ${serverName}`, fileTextSha256: 'a'.repeat(64) },
    }), undefined);
    assert.equal(createAgentFilesystemReadReceipt({
      ...base, args: { path: path.join(root, 'agent.ts') },
      outcome: { ok: true, source: 'MCP · 其他服务', fileTextSha256: 'a'.repeat(64) },
    }), undefined);
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(otherRoot, { recursive: true, force: true });
  }
});
