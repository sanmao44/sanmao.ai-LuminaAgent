import assert from 'node:assert/strict';
import { Children } from 'react';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTsRequire } from './ts-require.mjs';

const requireTs = createTsRequire(process.cwd(), { './PluginMarketManager.module.css': {} });
const { PluginMarketSearch } = requireTs('./components/PluginMarketManager');

function searchField(value = '') {
  const changes = [];
  const element = PluginMarketSearch({ value, onChange: (query) => changes.push(query) });
  const markup = renderToStaticMarkup(element);
  const controls = Children.toArray(element.props.children);
  const input = controls.find(({ props }) => props['aria-label'] === '搜索插件').props;
  return { form: element.props, markup, input, changes, clear: controls.find(({ props }) => props['aria-label'] === '清除搜索词') };
}

function edit(value, { focused = true, autoFilled = false, isTrusted = true, inputType = 'insertText' } = {}) {
  const field = { value, ownerDocument: { activeElement: null }, matches: () => autoFilled };
  if (focused) field.ownerDocument.activeElement = field;
  return { currentTarget: field, nativeEvent: { isTrusted, inputType } };
}

test('marketplace search is an initially blank, autocomplete-disabled search form', () => {
  const { form, markup, input } = searchField();
  assert.equal(form.role, 'search');
  assert.equal(form.autoComplete, 'off');
  assert.equal(input.type, 'search');
  assert.equal(input.name, 'plugin-market-query');
  assert.equal(input.autoComplete, 'off');
  assert.equal(input.value, '');
  assert.match(markup, /<form[^>]*role="search"[^>]*autocomplete="off"/iu);
  assert.match(markup, /<input[^>]*type="search"[^>]*name="plugin-market-query"[^>]*value=""/iu);
});

test('autofill or a background field update cannot set the initial marketplace filter', () => {
  const { input, changes } = searchField();
  for (const options of [{ focused: false }, { autoFilled: true }, { isTrusted: false }]) {
    const event = edit('自动回填内容', options);
    input.onChange(event);
    assert.equal(event.currentTarget.value, '');
  }
  assert.deepEqual(changes, []);
});

test('late autofill without an input event does not overwrite a manually entered query', () => {
  const { input, changes } = searchField('开发工具');
  const autoFill = edit('自动回填内容', { autoFilled: true });
  input.onAnimationStart(autoFill);
  assert.equal(autoFill.currentTarget.value, '开发工具');
  const silentEdit = edit('自动回填内容');
  input.onFocus(silentEdit);
  assert.equal(silentEdit.currentTarget.value, '开发工具');
  assert.deepEqual(changes, []);
});

test('typing, pasting and IME edits update the query and the clear button clears it', () => {
  const { input, changes, clear } = searchField('开发工具');
  assert.ok(clear);
  for (const [value, inputType] of [['git', 'insertText'], ['文档', 'insertFromPaste'], ['办公', 'insertCompositionText']]) {
    input.onChange(edit(value, { inputType }));
  }
  clear.props.onClick();
  assert.deepEqual(changes, ['git', '文档', '办公', '']);
});
