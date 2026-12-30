import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, readFile, stat, writeFile } from 'node:fs/promises';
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
  const secondDir = path.join(temporary, 'another project');
  const emptyDir = path.join(temporary, 'empty custom project');
  await Promise.all([mkdir(projectDir), mkdir(secondDir), mkdir(emptyDir)]);
  await Promise.all([writeFile(path.join(projectDir, 'package.json'), '{}'), writeFile(path.join(secondDir, 'tsconfig.json'), '{}')]);
  Object.assign(process.env, { SANMAO_DATA_DIR: dataDir, SANMAO_NETWORK_MODE: 'local', SANMAO_LIFECYCLE: '1', SANMAO_ADMIN_PASSWORD: '' });
  const load = createTsRequire(process.cwd());
  const { addFilesystemRoot, readFilesystemRootEntries, removeFilesystemRoot } = load('./lib/mcp/filesystem-roots');
  const project = addFilesystemRoot(projectDir, { write: true })[0];
  const { assistantRunOwner, browserBinding, handleAgentProjectAccessRequest, projectGrantForTurn } = load('./apps/api/agent-project-access-transport');
  const { adminCookie } = load('./lib/auth');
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
  assert.equal((await handleAgentProjectAccessRequest(request('POST', { body: { directory: project } }))).status, 403,
    'LAN mode without an admin cookie cannot bind local execution');
  process.env.SANMAO_ADMIN_PASSWORD = 'fixture-lan-password';
  const lanAdminCookie = adminCookie(new Request(origin + '/', { headers: { host: '127.0.0.1:3210' } })).split(';')[0];
  const hostLanRequest = request('GET', { cookie: `browser=one; ${lanAdminCookie}` });
  assert.ok(browserBinding(hostLanRequest), 'the authenticated host browser may use local execution in LAN mode');
  assert.equal((await (await handleAgentProjectAccessRequest(hostLanRequest)).json()).available, true);
  const remoteOrigin = 'http://192.0.2.18:3210';
  const remoteLanRequest = new Request(remoteOrigin + '/api/agent/project-access', { headers: {
    host: '192.0.2.18:3210', origin: remoteOrigin, 'sec-fetch-site': 'same-origin', cookie: lanAdminCookie,
    'x-forwarded-for': '192.168.1.42',
  } });
  const remoteBinding = browserBinding(remoteLanRequest);
  assert.ok(remoteBinding, 'an authenticated same-origin LAN browser can bind host execution');
  assert.equal(remoteBinding.origin, remoteOrigin);
  assert.equal((await (await handleAgentProjectAccessRequest(remoteLanRequest)).json()).available, true);
  const remoteGrantResponse = await handleAgentProjectAccessRequest(new Request(remoteOrigin + '/api/agent/project-access', {
    method: 'POST', headers: {
      host: '192.0.2.18:3210', origin: remoteOrigin, 'sec-fetch-site': 'same-origin', cookie: lanAdminCookie,
      'x-forwarded-for': '192.168.1.42', 'content-type': 'application/json',
    }, body: JSON.stringify({ directory: project }),
  }));
  assert.equal(remoteGrantResponse.status, 200, 'a LAN admin can authorize a host project from another device');
  const remoteGrant = await remoteGrantResponse.json();
  const remoteGrantCookie = remoteGrantResponse.headers.get('set-cookie').split(';')[0];
  const remoteTurn = new Request(remoteOrigin + '/api/agent', { method: 'POST', headers: {
    host: '192.0.2.18:3210', origin: remoteOrigin, 'sec-fetch-site': 'same-origin',
    cookie: `${lanAdminCookie}; ${remoteGrantCookie}`, [AGENT_PROJECT_GRANT_HEADER]: remoteGrant.grant.revision,
    'x-forwarded-for': '192.168.1.42',
  } });
  const remoteProjectGrant = projectGrantForTurn(remoteTurn);
  assert.ok(remoteProjectGrant, 'a LAN Agent request carries the same host project grant');
  assert.deepEqual(await remoteProjectGrant(), remoteGrant.grant);
  const crossSiteLanRequest = new Request(remoteOrigin + '/api/agent/project-access', { method: 'POST', headers: {
    host: '192.0.2.18:3210', origin: 'https://evil.example', 'sec-fetch-site': 'cross-site', cookie: lanAdminCookie,
    'content-type': 'application/json',
  }, body: JSON.stringify({ directory: project }),
  });
  assert.equal((await handleAgentProjectAccessRequest(crossSiteLanRequest)).status, 403);
  assert.equal(browserBinding(request('GET', { cookie: `browser=one; ${lanAdminCookie}`, headers: { 'x-forwarded-for': '192.0.2.18' } })), null,
    'forwarded remote clients cannot spoof a loopback host');
  process.env.SANMAO_NETWORK_MODE = 'local';
  process.env.SANMAO_ADMIN_PASSWORD = '';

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

  addFilesystemRoot(project, { write: true });
  const pick = (result, options = {}) => handleAgentProjectAccessRequest(request('POST', { ...options, body: { action: 'pick', directory: secondDir } }), async () => result);
  const cancelled = await pick({ path: null });
  assert.deepEqual(await cancelled.json(), { directory: null, access: { available: true, projects: [project], commandProjects: [project], writeProjects: [project], grant: null } });
  assert.equal((await pick({ path: secondDir }, { site: 'cross-site' })).status, 403);
  assert.deepEqual(readFilesystemRootEntries(), [{ path: project, write: true }]);

  const response = await pick({ path: secondDir });
  assert.equal(response.status, 200);
  const picked = await response.json();
  assert.equal(response.headers.get('set-cookie'), null);
  assert.equal(picked.access.grant, null);
  assert.deepEqual(picked.access.projects, [project, picked.directory]);
  assert.deepEqual(picked.access.commandProjects, picked.access.projects);
  await pick({ path: project });
  assert.deepEqual(readFilesystemRootEntries(), [{ path: project, write: true }, { path: picked.directory, write: false }]);

  const emptyPickResponse = await pick({ path: emptyDir });
  const emptyPick = await emptyPickResponse.json();
  assert.equal(emptyPickResponse.status, 200);
  assert.ok(emptyPick.access.projects.includes(emptyPick.directory));
  assert.ok(!emptyPick.access.commandProjects.includes(emptyPick.directory));

  const emptyGrantResponse = await handleAgentProjectAccessRequest(request('POST', { body: { directory: emptyPick.directory } }));
  assert.equal(emptyGrantResponse.status, 200);
  const emptyGrantState = await emptyGrantResponse.json();
  assert.equal(emptyGrantState.grant.directory, emptyPick.directory);
  const emptyGrantCookie = emptyGrantResponse.headers.get('set-cookie').split(';')[0];
  const readEmptyGrant = projectGrantForTurn(request('POST', {
    cookie: `browser=one; ${emptyGrantCookie}`,
    headers: { [AGENT_PROJECT_GRANT_HEADER]: emptyGrantState.grant.revision },
  }));
  assert.ok(readEmptyGrant);
  assert.deepEqual(await readEmptyGrant(), emptyGrantState.grant);
  const removeResponse = await handleAgentProjectAccessRequest(request('POST', {
    cookie: `browser=one; ${emptyGrantCookie}`,
    body: { action: 'remove', directory: emptyPick.directory },
  }));
  assert.equal(removeResponse.status, 200);
  assert.match(removeResponse.headers.get('set-cookie'), /Max-Age=0/);
  const afterRemoval = await removeResponse.json();
  assert.equal(afterRemoval.projects.includes(emptyPick.directory), false);
  assert.equal(afterRemoval.grant, null);
  assert.equal((await stat(emptyPick.directory)).isDirectory(), true, 'removing a project only revokes access; it does not delete the local folder');
  assert.equal(readFilesystemRootEntries().some((entry) => entry.path === emptyPick.directory), false);
  assert.equal(await readEmptyGrant(), null, 'removing the trusted project root invalidates its grant');
});
