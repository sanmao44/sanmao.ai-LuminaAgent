import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

test('workspace GET waits for media migration before reading the canvas snapshot', async () => {
  let releaseMigration;
  const migration = new Promise((resolve) => { releaseMigration = resolve; });
  let workspaceReads = 0;
  const workspace = { schemaVersion: 1, updatedAt: 123, revision: 1, nodes: [], edges: [] };
  const route = createTsRequire(process.cwd(), {
    '@/lib/auth': { isTrustedAppRequest: () => true },
    '@/lib/media-library': { ensureMediaLibrary: () => migration },
    '@/lib/data-foundation': { ensureDataFoundation: async () => undefined },
    '@/lib/workspace-format': { validateWorkspaceShape: (value) => value },
    '@/lib/repositories/server-workspace-repository': {
      serverWorkspaceRepository: {
        read: async () => { workspaceReads += 1; return workspace; },
        metadata: async () => null,
        write: async () => undefined,
      },
    },
  })('./app/api/workspace/route');

  try {
    let completed = false;
    const responsePromise = route.GET(new Request('http://localhost/api/workspace'))
      .then((response) => { completed = true; return response; });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(workspaceReads, 0);
    assert.equal(completed, false);
    releaseMigration();
    const response = await responsePromise;
    assert.equal(response.status, 200);
    assert.equal(workspaceReads, 1);
    const payload = await response.json();
    assert.equal(payload.workspace.revision, 1);
  } finally {
    releaseMigration();
  }
});
