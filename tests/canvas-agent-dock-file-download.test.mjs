import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTsRequire } from './ts-require.mjs';

const requireTs = createTsRequire(process.cwd());
const CanvasAgentDockFileDownload = requireTs('./components/canvas/CanvasAgentDockFileDownload').default;

test('managed Canvas deliverables render as a named one-click download link', () => {
  const markup = renderToStaticMarkup(createElement(CanvasAgentDockFileDownload, {
    file: { name: 'PS2AE-最终版.zip', mimeType: 'application/zip', size: 12, artifactId: 'artifact-1' },
    onDownload: () => assert.fail('managed artifacts should use the direct delivery link'),
  }));
  assert.match(markup, /<a href="\/api\/artifacts\/artifact-1" download="PS2AE-最终版\.zip" title="下载 PS2AE-最终版\.zip">/u);
  assert.match(markup, /下载 PS2AE-最终版\.zip/u);
});

test('unmanaged and external files keep the controlled download fallback', () => {
  const file = { name: 'legacy.zip', mimeType: 'application/zip', size: 12, downloadUrl: 'https://example.invalid/file.zip' };
  const markup = renderToStaticMarkup(createElement(CanvasAgentDockFileDownload, { file, onDownload: () => {} }));
  assert.match(markup, /<button type="button">下载<\/button>/u);
  assert.doesNotMatch(markup, /href=/u);
});
