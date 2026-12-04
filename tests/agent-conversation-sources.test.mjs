import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const { agentConversationSources } = createTsRequire(process.cwd())('./components/agent-conversation-sources-model');

test('conversation sources group real attachments, deliveries and recorded searches by their originating message', () => {
  const file = { id: 'doc', name: 'Brief.txt', mimeType: 'text/plain', content: 'Attachment text' };
  const html = { id: 'result', name: 'Delivery.html', mimeType: 'text/html', content: '<p>Delivery</p>' };
  const model = agentConversationSources([
    { id: 'question', role: 'user', content: 'Use the brief', files: [file], references: [
      { id: file.id, kind: 'text', name: file.name },
      { id: 'image', kind: 'image', name: 'Reference.png' },
    ] },
    { id: 'answer', role: 'assistant', content: 'Result', files: [html], webSearch: { source: 'external', query: 'design reference', resultCount: 2 } },
    { id: 'next', role: 'user', content: 'Next', references: [{ id: 'image', name: 'Reference.png' }] },
  ]);
  assert.deepEqual(model.attachments.map(({ messageId, title }) => [messageId, title]), [
    ['next', 'Reference.png'], ['question', 'Brief.txt'], ['question', 'Reference.png'],
  ]);
  assert.equal(model.deliveries[0].file, html);
  assert.equal(model.deliveries[0].messageId, 'answer');
  assert.deepEqual(model.searches.map(({ messageId, title }) => [messageId, title]), [['answer', 'design reference']]);
});

test('unsubmitted and inferred sources are not shown as conversation activity', () => {
  const model = agentConversationSources([
    { id: 'answer', role: 'assistant', content: '[Link](https://example.com)', webSearchDecision: { status: 'failed' } },
    { id: 'queued', role: 'user', queued: true, content: 'Later', references: [{ id: 'image', name: 'Draft.png' }] },
  ]);
  assert.deepEqual(model, { attachments: [], deliveries: [], searches: [] });
});
