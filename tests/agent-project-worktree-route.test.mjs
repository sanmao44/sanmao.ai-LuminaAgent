import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

let trusted = true;
let listCalls = [];
let releaseCount = 0;
let runtimeAvailable = true;

const load = createTsRequire(process.cwd(), {
  '@/apps/api/agent-entrypoint': {
    listComposedAgentProjectWorktrees: async (directory, signal) => {
      listCalls.push({ directory, signal });
      if (directory === 'C:/projects/other') return { ok: false, worktrees: [], truncated: false, errorCode: 'PROJECT_PATH_REJECTED', message: 'not authorized' };
      return { ok: true, worktrees: [{ key: 'a'.repeat(24), worktreePath: '.sanmao-agent/worktrees/run-' + 'a'.repeat(24), branch: 'sanmao/agent-run-' + 'a'.repeat(24), clean: true, changedCount: 0 }], truncated: false };
    },
  },
  '@/lib/auth': { isTrustedAppRequest: () => trusted },
  '@/lib/runtime-operation': { beginRuntimeRequest: async () => {
    if (!runtimeAvailable) throw new Error('maintenance');
    return async () => { releaseCount += 1; };
  } },
});
const route = load('./app/api/agent/worktrees/route');

function request(directory = 'C:/projects/demo') {
  return new Request(`http://localhost/api/agent/worktrees?directory=${encodeURIComponent(directory)}`);
}

function reset() {
  trusted = true;
  listCalls = [];
  releaseCount = 0;
  runtimeAvailable = true;
}

test('worktree list route returns no-store summaries for an authorized selected project', async () => {
  reset();
  const response = await route.GET(request());
  const body = await response.json();

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(body.worktrees[0].clean, true);
  assert.equal(listCalls.length, 1);
  assert.equal(listCalls[0].directory, 'C:/projects/demo');
  assert.equal(releaseCount, 1);
});

test('worktree list route rejects untrusted requests and maps unauthorized projects', async () => {
  reset();
  trusted = false;
  const untrusted = await route.GET(request());
  assert.equal(untrusted.status, 403);
  trusted = true;
  const notSelected = await route.GET(request('C:/projects/other'));
  assert.equal(notSelected.status, 403);
  assert.equal(listCalls.length, 1);
  assert.equal(releaseCount, 1);
});

test('worktree list route reports maintenance refusal without acquiring a runtime slot', async () => {
  reset();
  runtimeAvailable = false;
  const response = await route.GET(request());
  assert.equal(response.status, 409);
  assert.equal(listCalls.length, 0);
  assert.equal(releaseCount, 0);
});
