import assert from 'node:assert/strict';
import { realpathSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const requireTs = createTsRequire(process.cwd());
const { createAssetDiscoveryPort } = requireTs('./lib/asset-discovery');
const { assetDiscoveryTool } = requireTs('./lib/tools/asset-discovery');
const { kindForTool } = requireTs('./lib/tools/executor');
const { executeAssetDiscoveryCapability } = requireTs('./packages/tool-runtime/asset-discovery-capability');
const { ToolRuntime } = requireTs('./packages/tool-runtime/runtime');
const { likelyAssetDiscoveryRequest } = requireTs('./lib/agent-intent');

const sharp = (await import('sharp')).default;

const context = {
  fileGeneration: false,
  deliveryRequest: false,
  skillsEnabled: false,
  imageAllowed: false,
  mcpAdmin: false,
  canvas: false,
  assetDiscovery: true,
};

async function writeImage(filePath, format, width = 4, height = 3) {
  await sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 24, g: 80, b: 140 },
    },
  })[format]().toFile(filePath);
}

async function withAssetRoot(run) {
  const base = await mkdtemp(path.join(os.tmpdir(), 'sanmao-asset-discovery-'));
  const root = path.join(base, 'assets');
  await mkdir(root);
  try {
    return await run({ base, root });
  } finally {
    await rm(base, { recursive: true, force: true });
  }
}

function runtimeFor(result) {
  const policy = {
    allowed: true,
    reason: '',
    name: assetDiscoveryTool.name,
    source: assetDiscoveryTool.source,
    permissions: assetDiscoveryTool.permissions,
    tool: assetDiscoveryTool,
  };
  return new ToolRuntime({
    context,
    extraTools: [assetDiscoveryTool],
    resolvePolicy: () => policy,
    execute: async () => ({
      results: [{ role: 'tool', tool_call_id: 'asset-runtime', content: JSON.stringify(result) }],
    }),
  });
}

function assetCall(args = {}) {
  return {
    id: 'asset-runtime',
    function: { name: assetDiscoveryTool.name, arguments: JSON.stringify(args) },
  };
}

test('asset discovery selects real images and probed videos, and explains exclusions', async () => {
  await withAssetRoot(async ({ root }) => {
    await writeImage(path.join(root, 'hero.png'), 'png', 16, 9);
    await writeImage(path.join(root, 'product.jpg'), 'jpeg', 8, 8);
    await writeFile(path.join(root, 'clip.mp4'), Buffer.from('not-a-real-video'));
    await writeFile(path.join(root, 'notes.txt'), '素材说明');
    await writeFile(path.join(root, 'broken.png'), 'not an image');
    await writeFile(path.join(root, '.env'), 'SECRET=must-not-be-read');

    const port = createAssetDiscoveryPort({
      listAuthorizedRoots: () => [root],
      probeVideo: async (filePath) => {
        assert.equal(path.basename(filePath), 'clip.mp4');
        return { width: 1920, height: 1080, durationSeconds: 3.5 };
      },
    });
    const result = await port.scan({ directory: root });

    assert.equal(result.ok, true);
    assert.deepEqual(result.selected.map((item) => item.relativePath), ['clip.mp4', 'hero.png', 'product.jpg']);
    assert.deepEqual(result.selected.find((item) => item.relativePath === 'hero.png'), {
      path: realpathSync.native(path.join(root, 'hero.png')),
      relativePath: 'hero.png',
      name: 'hero.png',
      entryKind: 'file',
      kind: 'image',
      sizeBytes: result.selected.find((item) => item.relativePath === 'hero.png').sizeBytes,
      modifiedAtMs: result.selected.find((item) => item.relativePath === 'hero.png').modifiedAtMs,
      mimeType: 'image/png',
      width: 16,
      height: 9,
      metadataStatus: 'complete',
      reason: { code: 'IMAGE_DECODED', message: '已通过图片格式和尺寸解析，可作为参考素材。' },
    });
    assert.equal(result.selected.find((item) => item.relativePath === 'clip.mp4').durationSeconds, 3.5);
    assert.equal(result.excluded.find((item) => item.relativePath === 'notes.txt').reason.code, 'UNSUPPORTED_FORMAT');
    assert.equal(result.excluded.find((item) => item.relativePath === '.env').reason.code, 'SENSITIVE_PATH');
    assert.equal(result.unknown.find((item) => item.relativePath === 'broken.png').reason.code, 'MEDIA_DECODE_FAILED');
    assert.match(result.unknown.find((item) => item.relativePath === 'broken.png').reason.message, /未把它冒充为可用素材/);
  });
});

test('asset discovery is deterministic and does not follow links or read unauthorized roots', async () => {
  await withAssetRoot(async ({ base, root }) => {
    await writeImage(path.join(root, 'stable.png'), 'png');
    const outside = path.join(base, 'outside');
    await mkdir(outside);
    const outsideFile = path.join(outside, 'outside.png');
    await writeFile(outsideFile, 'outside');
    await symlink(outside, path.join(root, 'linked'), process.platform === 'win32' ? 'junction' : 'dir');

    const port = createAssetDiscoveryPort({ listAuthorizedRoots: () => [root] });
    const first = await port.scan({ directory: root });
    const second = await port.scan({ directory: root });
    const comparable = (value) => JSON.stringify({
      selected: value.selected.map(({ relativePath, reason }) => [relativePath, reason.code]),
      excluded: value.excluded.map(({ relativePath, reason }) => [relativePath, reason.code]),
      unknown: value.unknown.map(({ relativePath, reason }) => [relativePath, reason.code]),
    });
    assert.equal(comparable(first), comparable(second));
    assert.equal(first.excluded.find((item) => item.relativePath === 'linked').reason.code, 'SYMLINK_NOT_FOLLOWED');

    const before = await readFile(outsideFile);
    const unauthorized = await port.scan({ directory: outside });
    assert.equal(unauthorized.ok, false);
    assert.equal(unauthorized.errorCode, 'ASSET_DIRECTORY_REJECTED');
    assert.equal(unauthorized.scannedFiles, 0);
    assert.deepEqual(await readFile(outsideFile), before);
  });
});

test('asset directory selection refuses ambiguity and only uses authorized roots', () => withAssetRoot(async ({ base, root }) => {
  const otherRoot = path.join(base, 'other assets');
  await mkdir(otherRoot);
  const authorizedRoots = [root, otherRoot].map((directory) => realpathSync.native(directory));
  const port = createAssetDiscoveryPort({ listAuthorizedRoots: () => authorizedRoots });
  const select = (instruction) => port.selectDirectory({ instruction, cwd: base, authorizedRoots });
  const ambiguous = {
    ok: false,
    reason: '当前有多个已授权目录，无法自动判断素材目录；请在 asset_discovery 的 directory 参数中指定一个：' + authorizedRoots.join('、'),
    errorCode: 'ASSET_DIRECTORY_AMBIGUOUS',
  };
  assert.deepEqual(select('盘点素材目录'), ambiguous);
  assert.deepEqual(select('盘点 "' + authorizedRoots[1] + '"'), { ok: true, directory: authorizedRoots[1] });
  assert.deepEqual(select('盘点 "' + path.join(base, 'outside') + '"'), ambiguous);
}));

test('asset discovery capability and tool metadata keep read-only authorization explicit', async () => {
  assert.deepEqual(assetDiscoveryTool.permissions, ['fs:read']);
  assert.deepEqual(assetDiscoveryTool.tags, ['file']);
  assert.equal(assetDiscoveryTool.risk, 'read');
  assert.equal(assetDiscoveryTool.gating(context), true);
  assert.equal(assetDiscoveryTool.gating({ ...context, assetDiscovery: false }), false);
  assert.equal(kindForTool(assetDiscoveryTool), 'asset-discovery');
  assert.equal(assetDiscoveryTool.schema.additionalProperties, false);

  const missing = await executeAssetDiscoveryCapability({
    call: assetCall(),
    args: {},
    signal: new AbortController().signal,
  });
  assert.equal(JSON.parse(missing.message.content).errorCode, 'CAPABILITY_MISSING');

  const invalid = await executeAssetDiscoveryCapability({
    call: assetCall(),
    args: { directory: 123 },
    signal: new AbortController().signal,
    port: { listAuthorizedRoots: () => [], selectDirectory: () => ({ ok: false, reason: 'unused', errorCode: 'ASSET_DIRECTORY_REJECTED' }), scan: async () => { throw new Error('must not scan'); } },
  });
  assert.equal(JSON.parse(invalid.message.content).errorCode, 'INVALID_TOOL_ARGUMENTS');
});

test('ToolRuntime classifies asset discovery failures by cause and recovery', async () => {
  const cases = [
    ['ASSET_DIRECTORY_REJECTED', 'policy_blocked', 'request_authorization'],
    ['ASSET_DIRECTORY_AMBIGUOUS', 'model_misuse', 'repair_arguments'],
    ['ASSET_DIRECTORY_NOT_FOUND', 'environment', 'inspect_and_retry'],
    ['ASSET_DIRECTORY_READ_FAILED', 'environment', 'inspect_and_retry'],
  ];
  for (const [errorCode, category, recovery] of cases) {
    const result = await runtimeFor({ ok: false, error: `failure ${errorCode}`, errorCode }).execute(assetCall());
    assert.equal(result.failure.code, errorCode);
    assert.equal(result.failure.category, category, errorCode);
    assert.equal(result.failure.recovery, recovery, errorCode);
    assert.ok(result.failure.evidence.some((item) => item.value === errorCode));
  }
});

test('prompt-only image requests do not open asset discovery or image execution paths', () => {
  assert.equal(likelyAssetDiscoveryRequest('帮我写一组生图提示词'), false);
  assert.equal(likelyAssetDiscoveryRequest('讨论一下生图提示词应该怎么写'), false);
  assert.equal(likelyAssetDiscoveryRequest('盘点这个素材目录，挑出可用图片并说明排除原因'), true);
});
