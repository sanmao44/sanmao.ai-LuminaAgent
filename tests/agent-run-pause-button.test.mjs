import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd(), { './AgentRunPauseButton.module.css': { default: {} } });
const RunPauseButton = load('./components/AgentRunPauseButton').default;
const render = (state, options = {}) => renderToStaticMarkup(createElement(RunPauseButton, {
  status: { runId: 'run-test', state, completedToolCalls: 0, updatedAt: '2026-12-02T00:00:00Z' },
  onAction() {},
  ...options,
}));

test('a busy run that asks a question still presents an enabled, labeled form', () => {
  const html = render('waiting_for_input', {
    busy: true,
    showWaitingStop: false,
    async onSubmitGuidance() {},
    status: {
      runId: 'run-test', state: 'waiting_for_input', completedToolCalls: 0, updatedAt: '2026-12-02T00:00:00Z',
      inputRequest: { questionId: 'q-1', prompt: '分镜要保留对白吗？', placeholder: '在这里回答', askedAt: '2026-12-02T00:00:00Z' },
    },
  });
  assert.match(html, /<form/);
  assert.match(html, /<label for="[^"]+">分镜要保留对白吗？<\/label>/);
  assert.match(html, /<input[^>]+placeholder="在这里回答"/);
  assert.match(html, /<button type="submit"[^>]*>补充并继续/);
  assert.doesNotMatch(html, /\bdisabled\b|停止任务/);
});

test('a surface with its own answer editor still has a stop control', () => {
  const html = render('waiting_for_input', { busy: true });
  assert.match(html, /停止任务/);
  assert.doesNotMatch(html, /<form|<input|\bdisabled\b/);
});

test('running and paused main Agent tasks still have a stop control when pause lives in the send button', () => {
  const props = { busy: true, showLifecycleControls: false, onStop() {} };
  for (const state of ['running', 'pausing', 'paused']) {
    assert.match(render(state, props), /aria-label="停止当前任务"/);
  }
  assert.doesNotMatch(render('cancelling', props), /停止当前任务/);
});

test('a successful run has no redundant card and other task controls remain', () => {
  assert.equal(render('succeeded'), '');
  assert.match(render('failed'), /role="status"/);
  assert.match(render('cancelled'), /role="status"/);
  assert.match(render('paused'), /继续任务/);
  assert.match(render('running'), /暂停任务/);
});
