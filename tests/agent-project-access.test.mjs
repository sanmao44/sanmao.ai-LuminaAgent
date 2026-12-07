import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, readFile, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

test('project access is local, browser-bound, temporary and independently revocable', async (t) => {
  const temporary = await mkdtemp(path.join(os.tmpdir(), 'sanmao-project-access-test-'));
  const previousEnv = { SANMAO_DATA_DIR: process.env.SANMAO_DATA_DIR, SANMAO_NETWORK_MODE: process.env.SANMAO_NETWORK_MODE,
    SANMAO_LIFECYCLE: process.env.SANMAO_LIFECYCLE, SANMAO_ADMIN_PASSWORD: process.env.SANMAO_ADMIN_PASSWORD };
  const now = Date.now;
  t.after(async () => {
    Date.now = now;
    for (const [key, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(temporary, { recursive: true, force: true });
  });
  const dataDir = path.join(temporary, 'data');
  const projectDir = path.join(temporary, 'project');
  await mkdir(projectDir);
  await writeFile(path.join(projectDir, 'package.json'), '{}');
  Object.assign(process.env, { SANMAO_DATA_DIR: dataDir, SANMAO_NETWORK_MODE: 'local', SANMAO_LIFECYCLE: '1', SANMAO_ADMIN_PASSWORD: '' });
  const load = createTsRequire(process.cwd());
  const { addFilesystemRoot, removeFilesystemRoot } = load('./lib/mcp/filesystem-roots');
  const project = addFilesystemRoot(projectDir)[0];
  const { assistantRunOwner, handleAgentProjectAccessRequest, projectGrantForTurn } = load('./apps/api/agent-project-access-transport');
  const { AGENT_PROJECT_GRANT_HEADER } = load('./packages/contracts/project-command');
  const origin = 'http://127.0.0.1:3210';
  const request = (method, { site = 'same-origin', cookie = 'browser=one', body, headers = {} } = {}) => new Request(origin + '/api/agent/project-access', {
    method, headers: { 'sec-fetch-site': site, origin, cookie, 'content-type': 'application/json', ...headers },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const grant = async () => {
    const response = await handleAgentProjectAccessRequest(request('POST', { body: { directory: project } }));
    assert.equal(response.status, 200);
    const cookie = response.headers.get('set-cookie');
    assert.match(cookie, /HttpOnly; SameSite=Strict/);
    const storedCookie = cookie.split(';')[0];
    const state = await response.json();
    assert.deepEqual(state.projects, [project]);
    assert.equal(state.grant.directory, project);
    const token = storedCookie.split('=')[1];
    assert.equal(JSON.stringify(state).includes(token), false);
    assert.equal((await readFile(path.join(dataDir, 'agent-project-access.json'), 'utf8')).includes(token), false);
    return { current: state.grant, cookie: `browser=one; ${storedCookie}` };
  };
  const get = (entry, revision = entry.current.revision, options = {}) => projectGrantForTurn(request('POST', {
    cookie: entry.cookie, ...options, headers: { [AGENT_PROJECT_GRANT_HEADER]: revision, ...options.headers },
  }));
  assert.equal((await handleAgentProjectAccessRequest(request('POST', { body: { directory: temporary } }))).status, 400);
  for (const options of [
    { site: 'cross-site' }, { site: 'same-site' }, { headers: { origin: 'http://localhost:3210' } },
    { headers: { 'x-forwarded-host': 'remote.test' } }, { headers: { 'x-forwarded-for': '192.0.2.18' } },
  ]) {
    assert.equal((await handleAgentProjectAccessRequest(request('POST', { ...options, body: { directory: project } }))).status, 403);
  }
  process.env.SANMAO_LIFECYCLE = '';
  assert.equal((await (await handleAgentProjectAccessRequest(request('GET'))).json()).available, false);
  process.env.SANMAO_LIFECYCLE = '1';
  process.env.SANMAO_NETWORK_MODE = 'lan';
  assert.equal((await handleAgentProjectAccessRequest(request('POST', { body: { directory: project } }))).status, 403);
  process.env.SANMAO_NETWORK_MODE = 'local';

  const first = await grant();
  assert.equal(assistantRunOwner(request('GET', { cookie: first.cookie })), assistantRunOwner(request('GET')));
  assert.deepEqual(await get(first)(), first.current);
  assert.equal(get(first, ''), undefined);
  assert.equal(await get(first, first.current.revision, { cookie: first.cookie.replace('browser=one', 'browser=two') })(), null);
  const rotated = await grant();
  assert.equal(await get(first)(), null);
  assert.equal(await get(rotated, first.current.revision)(), null);

  Date.now = () => rotated.current.expiresAt;
  try { assert.equal(await get(rotated)(), null); }
  finally { Date.now = now; }
  const revoked = await handleAgentProjectAccessRequest(request('DELETE', { cookie: rotated.cookie }));
  assert.equal(revoked.status, 200);
  assert.match(revoked.headers.get('set-cookie'), /Max-Age=0/);
  assert.equal(await get(rotated)(), null);
  const stale = await grant();
  removeFilesystemRoot(project);
  assert.equal(await get(stale)(), null);
});
