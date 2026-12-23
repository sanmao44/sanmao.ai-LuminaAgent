import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { packageAgentHtml } = load('./apps/api/agent-html-bundle');

test('HTML 交付包使用已经校验的正文，并保留原文件名', async () => {
  const html = '<!doctype html><html><body>交付</body></html>';
  let input;
  const result = await packageAgentHtml({ name: '页面.html', mimeType: 'text/html', content: html, encoding: 'utf8' }, async (value) => {
    input = value;
    return { artifact: { id: 'zip-id', name: '页面-交付包.zip', mimeType: 'application/zip', size: 123, downloadUrl: '/api/artifacts/zip-id' }, warnings: [] };
  });
  assert.equal(input.filename, '页面-交付包.zip');
  assert.equal(input.entries[0].name, '页面.html');
  assert.deepEqual([...input.entries[0].data], [...new TextEncoder().encode(html)]);
  assert.equal(result.artifactId, 'zip-id');
  assert.equal(result.downloadUrl, '/api/artifacts/zip-id');
});

test('ZIP 打包异常不允许伪造一个可下载结果', async () => {
  await assert.rejects(
    () => packageAgentHtml({ name: '页面.html', content: '<html></html>', encoding: 'utf8' }, async () => ({
      artifact: { id: '', name: '页面-交付包.zip', mimeType: 'application/zip', size: 0 },
      warnings: [],
    })),
    /ZIP 生成后未返回有效文件/,
  );
});
