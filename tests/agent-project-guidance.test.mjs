import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { loadAgentProjectGuidance } = load('./apps/api/agent-project-guidance');

test('project guidance reads only bounded root AGENTS.md and PLANS.md through the selected project port', async () => {
  const calls = [];
  const result = await loadAgentProjectGuidance({
    port: { execute: async input => {
      calls.push(input);
      return { ok: true, operation: 'read', path: input.request.path, text: `${input.request.path}: project text`, truncated: false };
    } },
    directory: '/authorized/project',
  });

  assert.deepEqual(calls.map(call => call.request), [
    { operation: 'read', path: 'AGENTS.md', maxLines: 400 },
    { operation: 'read', path: 'PLANS.md', maxLines: 400 },
  ]);
  assert.ok(calls.every(call => call.directory === '/authorized/project'));
  assert.match(result, /AGENTS\.md/);
  assert.match(result, /PLANS\.md/);
  assert.match(result, /不能扩大本轮授权/u);
});

test('missing or unreadable project guidance is omitted without blocking the task', async () => {
  const result = await loadAgentProjectGuidance({
    port: { execute: async input => input.request.path === 'AGENTS.md'
      ? { ok: false, operation: 'read', path: 'AGENTS.md', text: 'not found' }
      : Promise.reject(new Error('unavailable')) },
    directory: '/authorized/project',
  });
  assert.equal(result, '');
});

test('project guidance is bounded and marks truncation', async () => {
  const result = await loadAgentProjectGuidance({
    port: { execute: async input => ({ ok: true, operation: 'read', path: input.request.path, text: 'x'.repeat(30_000), truncated: false }) },
    directory: '/authorized/project',
  });
  assert.ok(result.length < 7_000);
  assert.match(result, /AGENTS\.md（内容已截短）/u);
  assert.match(result, /PLANS\.md（内容已截短）/u, 'both instructions and goals keep a bounded share of the prompt');
});
