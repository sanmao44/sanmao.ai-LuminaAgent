import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { createTsRequire } from './ts-require.mjs';
const load = createTsRequire(process.cwd());
const { CanvasCollaboration } = load('./apps/api/canvas-collaboration');
const { CanvasCore } = load('./packages/canvas-core/runtime');
const { canvasDelta, applyCanvasDelta, consistentCanvas } = load('./packages/canvas-core/collaboration');
const node = (id, x = 0) => ({ id, type: 'prompt', x, y: 0, data: { text: id } });
const doc = () => ({ version: 'v', nodes: [node('a'), node('b')], edges: [], groups: [], camera: { x: 8, y: 8, zoom: 1 } });
const edit = (id, x) => ({ nodes: { put: [node(id, x)], remove: [] } });
function fixture() {
  let now = 10;
  let snapshot = { revision: 8, updatedAt: 8, canvas: { projects: [{ id: 'one' }, { id: 'two' }], documents: { one: doc(), two: doc() } } };
  const read = () => structuredClone(snapshot);
  const service = new CanvasCollaboration({ read, write: async value => { snapshot = value; } }, randomUUID, () => now);
  const request = (client, action, opts = {}) => service.exchange({ canvasId: 'one', client, action, ...opts }, client === 'A');
  return { request, service, read, advance: ms => { now += ms; } };
}
test('host controls a single room; cursor is transient, leases expire and are released on leave', async () => {
  const { request, read, advance } = fixture();
  await assert.rejects(request('B', 'start'));
  const { room } = await request('A', 'start', { selection: ['a'], name: '小王', cursor: { x: 9, y: 3 } });
  assert.equal((await request('B', 'inspect', { canvasId: 'two' })).room, undefined);
  const member = await request('B', 'join', { selection: ['a'] });
  assert.deepEqual(member.peers.map(p => p.locks), [['a'], []]);
  assert.equal(member.peers[0].cursor.x, 9);
  assert.equal(JSON.stringify(member.peers).includes('"client"'), false);
  const blocked = await request('B', 'sync', { room, version: 0, delta: edit('a', 1) });
  assert.match(blocked.rejected, /小王/);
  assert.equal(read().revision, 8);
  advance(13000);
  const lease = await request('B', 'sync', { room, version: 0, selection: ['a'], delta: edit('a', 1) });
  assert.equal(lease.version, 1);
  await request('B', 'leave', { room });
  assert.equal((await request('A', 'join')).peers.length, 1);
  await assert.rejects(request('B', 'stop', { room }));
  await request('A', 'stop', { room });
  assert.equal((await request('B', 'inspect')).room, undefined);
});
test('disjoint concurrent edits converge; a stale edit or duplicate submission cannot replace a newer node', async () => {
  const { request, service, read } = fixture();
  const old = read();
  const { room } = await request('A', 'start');
  await request('B', 'join');
  await request('A', 'sync', { room, version: 0, delta: edit('a', 10) });
  const b = await request('B', 'sync', { room, version: 0, delta: edit('b', 21) });
  assert.deepEqual(b.changes, [edit('a', 10)]);
  assert.equal(b.snapshot, undefined);
  const stale = await request('B', 'sync', { room, version: 0, delta: edit('a', 42) });
  assert.ok(stale.rejected);
  assert.equal(read().revision, 10);
  service.protect(read(), old);
  assert.deepEqual(old.canvas.documents.one.nodes.map(n => n.x), [10, 21]);
  assert.deepEqual(old.canvas.documents.two, doc());
  assert.equal(old.canvas.projects[0].collaborationRevision, 10);
});
test('invalid edges and duplicate edits cannot corrupt a project, history gaps only resync that canvas', async () => {
  const { request, read } = fixture();
  const { room } = await request('A', 'start');
  const invalid = await request('A', 'sync', { room, version: 0, delta: { edges: { put: [{ id: 'e', source: 'a', target: 'x' }], remove: [] } } });
  assert.ok(invalid.rejected);
  await assert.rejects(request('A', 'sync', { room, version: 0, delta: { nodes: { put: [node('a')], remove: ['a'] } } }));
  for (let i = 0; i < 65; i++) await request('A', 'sync', { room, version: i, delta: edit('b', i) });
  const reply = await request('B', 'sync', { room, version: 0, delta: edit('a', 9) });
  assert.deepEqual(reply.snapshot, read().canvas.documents.one);
  assert.equal(reply.snapshot.nodes[0].x, 0);
  assert.ok(reply.rejected);
});
test('remote edits rebase undo and redo without moving the local camera', () => {
  const core = new CanvasCore(doc());
  core.apply({ apply: d => applyCanvasDelta(d, edit('a', 100)) });
  const remote = edit('b', 88);
  core.integrateRemote(d => applyCanvasDelta(d, remote), consistentCanvas);
  assert.deepEqual(core.undo().nodes.map(n => n.x), [0, 88]);
  assert.deepEqual(core.redo().nodes.map(n => n.x), [100, 88]);
  assert.equal(canvasDelta(doc(), { ...doc(), camera: { x: 0, y: 0, zoom: 2 } }), undefined);
  assert.deepEqual(core.viewport(), doc().camera);
});

test('joining a legacy canvas does not make the other user’s normalized layer order a local edit on undo', async () => {
  const { CanvasCollaborationClient } = load('./lib/canvas/collaboration-client');
  const { request, read } = fixture();
  const a = new CanvasCore(doc()), b = new CanvasCore(doc());
  const issues = [];
  const connect = (id, core) => new CanvasCollaborationClient('one', core, () => {}, msg => issues.push(msg), () => true,
    ({ action, client, ...params }) => request(id, action, params));
  const host = connect('A', a), guest = connect('B', b);
  const endA = host.connect(), endB = guest.connect();
  try {
    await host.toggle();
    await guest.tick('inspect');
    const move = (core, id, x) => core.apply({ apply: d => ({ ...d, nodes: d.nodes.map(n => n.id === id ? { ...n, x } : n) }) });
    a.setSelection({ nodeIds: ['a'] });
    b.setSelection({ nodeIds: ['b'] });
    move(a, 'a', 15); move(b, 'b', 25);
    assert.ok(await host.flush());
    assert.ok(await guest.flush());
    await host.tick();
    a.undo();
    assert.ok(await host.flush());
    await guest.tick();
    assert.deepEqual(b.document().nodes.map(n => n.x), [0, 25]);
    assert.deepEqual(read().canvas.documents.one.nodes.map(n => n.x), [0, 25]);
    assert.deepEqual(issues, []);
    let calls = 0;
    await host.runWithLease('b', async () => { calls++; });
    assert.equal(calls, 0);
    assert.equal(issues.length, 1);
  } finally { endB(); endA(); }
});

test('group endpoints are valid and deleting a referenced group is rejected', () => {
  const board = { ...doc(), groups: [{ id: 'g', nodeIds: ['a'] }], edges: [{ id: 'e', source: 'g', target: 'b' }] };
  assert.ok(consistentCanvas(board));
  assert.equal(consistentCanvas({ ...board, groups: [] }), false);
});
