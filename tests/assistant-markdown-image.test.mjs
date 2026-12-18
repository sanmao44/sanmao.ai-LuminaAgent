import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(new URL('..', import.meta.url).pathname);
const AssistantMarkdown = load('./components/AssistantMarkdown').default;
const Icon = ({ name }) => createElement('i', { 'data-icon': name });
const render = (content) => renderToStaticMarkup(createElement(AssistantMarkdown, { content, Icon, onNotify: () => {} }));

test('renders a safe local generated-image reference as an image', () => {
  const ref = '/api/storage/file?name=1797007653193-81238600-55a1-4181-825e-c08d1b648480.png';
  const markup = render(`已根据提示词生成： ![拟人化牛羊对抗漫画](${ref})`);
  assert.match(markup, /<img[^>]+src="\/api\/storage\/file\?name=1797007653193-[^"]+"/u);
  assert.match(markup, /alt="拟人化牛羊对抗漫画"/u);
  assert.doesNotMatch(markup, /!\[拟人化牛羊对抗漫画\]/u);
});

test('does not load external or traversal image references from model Markdown', () => {
  const markup = render('![外部图](https://example.invalid/image.png)\n![越界图](/api/storage/file?name=..%2Fsecret.png)');
  assert.doesNotMatch(markup, /<img\b/u);
  assert.match(markup, /外部图/u);
  assert.match(markup, /越界图/u);
});
