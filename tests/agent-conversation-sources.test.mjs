import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const { agentConversationSources } = createTsRequire(process.cwd())('./components/agent-conversation-sources-model');

test('conversation sources group real attachments, deliveries and recorded searches by their originating message', () => {
  const file = { id: 'doc', name: 'Brief.txt', mimeType: 'text/plain', content: 'Attachment text' };
  const imageFile = { id: 'image-file', name: 'Source.png', mimeType: 'image/png', downloadUrl: '/api/artifacts/source-image' };
  const html = { id: 'result', name: 'Delivery.html', mimeType: 'text/html', content: '<p>Delivery</p>' };
  const model = agentConversationSources([
    { id: 'question', role: 'user', content: 'Use the brief', files: [file, imageFile], references: [
      { id: file.id, kind: 'text', name: file.name },
      { id: 'image', kind: 'image', name: 'Reference.png', url: 'data:image/png;base64,fixture' },
    ] },
    { id: 'answer', role: 'assistant', content: 'Result', files: [html], webSearch: { source: 'external', query: 'design reference', resultCount: 2 } },
    { id: 'next', role: 'user', content: 'Next', references: [{ id: 'image', name: 'Reference.png' }] },
  ]);
  assert.deepEqual(model.attachments.map(({ messageId, title }) => [messageId, title]), [
    ['next', 'Reference.png'], ['question', 'Brief.txt'], ['question', 'Source.png'], ['question', 'Reference.png'],
  ]);
  assert.equal(model.attachments.find(({ messageId, title }) => messageId === 'question' && title === 'Reference.png')?.previewUrl, 'data:image/png;base64,fixture');
  assert.equal(model.attachments.find(({ title }) => title === 'Source.png')?.previewUrl, '/api/artifacts/source-image');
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

test('search sources contain only recorded safe links and keep legacy search summaries', () => {
  const query = (id, resultCount, sourceLinks) => ({ id, role: 'assistant', content: 'Answer',
    webSearch: { source: 'external', query: id, resultCount, sourceLinks } });
  const safe = { url: 'https://example.test/read?lang=zh#details', title: '原文' };
  const { searches } = agentConversationSources([
    query('legacy', 2),
    query('current', 6, [safe, { ...safe, title: 'Repeated' },
      { url: 'javascript:alert(0)', title: 'Invalid' },
      { url: 'https://user:credential@example.test/', title: 'Credentials' },
      { url: 'https://example.test/private?access_token=fixture', title: 'Confidential' },
      { url: 'https://example.test/#/callback?accessToken=fixture', title: 'Confidential fragment' },
    ]),
    query('failed', 0),
  ]);
  assert.deepEqual(searches.map(({ messageId }) => messageId), ['current', 'legacy']);
  assert.deepEqual(searches[0].links, [safe]);
  assert.match(searches[1].detail, /无网页链接记录/);
  assert.deepEqual(searches[1].links, []);
});
