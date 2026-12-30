import type { CanvasDelta, CanvasExchange, CanvasPeer, CanvasReply } from '../../packages/contracts/canvas-collaboration';
import type { ServerWorkspaceRepository } from '../../packages/contracts/storage';
import { applyCanvasDelta, consistentCanvas, touchedRows } from '../../packages/canvas-core/collaboration';
import type { CanvasDocument } from '../../lib/canvas/types';
import type { WorkspaceSnapshot } from '../../lib/workspace-types';

type Snapshot = WorkspaceSnapshot & { revision?: number };
type Delta = CanvasDelta<CanvasDocument>;
type Exchange = CanvasExchange<CanvasDocument>;
type Peer = { seen: number; info: CanvasPeer };
type Room = { id: string; version: number; seen: number; members: Map<string, Peer>; log: Delta[]; bytes: number };
const validId = (id: unknown): id is string => typeof id === 'string' && id.length > 0 && id.length <= 300;
const size = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;

function validateDelta(delta: Delta) {
  for (const key of Object.keys(delta)) {
    if (key !== 'nodes' && key !== 'edges' && key !== 'groups') throw new Error('不支持的画布操作');
    const patch = delta[key];
    if (!patch || !Array.isArray(patch.put) || !Array.isArray(patch.remove) || !patch.remove.every(validId)
      || !patch.put.every(row => validId(row?.id))) throw new Error('画布操作格式不正确');
    const ids = [...patch.remove, ...patch.put.map(row => row.id)];
    if (new Set(ids).size !== ids.length) throw new Error('重复的画布对象');
  }
  if (delta.nodes?.put.some(n => !Number.isFinite(n.x) || !Number.isFinite(n.y) || !n.data || typeof n.data !== 'object'
    || !['media', 'prompt', 'generator', 'upscale', 'video-editor', 'angle'].includes(n.type))
    || delta.groups?.put.some(g => !Array.isArray(g.nodeIds) || !g.nodeIds.every(validId))
    || delta.edges?.put.some(e => !validId(e.source) || !validId(e.target))) throw new Error('画布对象无效');
}

/** Per-host application service. Only ephemeral leases and a bounded replay window live here.
 * All joins and commits run on the same writer queue as workspace PUT. */
export class CanvasCollaboration {
  private readonly rooms = new Map<string, Room>();
  constructor(private readonly repository: ServerWorkspaceRepository<Snapshot>, private readonly uuid: () => string,
    private readonly now = Date.now) {}

  private expire(now: number) {
    for (const [id, room] of this.rooms) {
      if (now - room.seen > 90_000) this.rooms.delete(id);
      for (const [client, member] of room.members) if (now - member.seen > 12_000) room.members.delete(client);
    }
  }

  /** A background Agent tab or old snapshot must not overwrite a live canvas. */
  protect(previous: Snapshot | null, next: Snapshot) {
    this.expire(this.now());
    for (const project of previous?.canvas.projects || []) {
      const incoming = next.canvas.projects.find(p => p.id === project.id);
      if (!this.rooms.has(project.id)) continue;
      if (!incoming) throw new Error('请先结束该画布的协作，再删除画布');
      next.canvas.documents[project.id] = previous!.canvas.documents[project.id];
      incoming.collaborationRevision = project.collaborationRevision;
    }
  }

  async exchange(input: Exchange, host: boolean): Promise<CanvasReply<CanvasDocument>> {
    const { action, canvasId, client } = input;
    if (!validId(canvasId) || !validId(client) || !['inspect','start','join','sync','leave','stop'].includes(action)) throw new Error('无效的协作请求');
    const now = this.now();
    this.expire(now);
    const reply: CanvasReply<CanvasDocument> = { lan: true, host };
    let room = this.rooms.get(canvasId);
    if (action === 'inspect') return { ...reply, room: room?.id };
    if ((action === 'start' || action === 'stop') && !host) throw new Error('请在主机本地管理协作');
    if (action === 'stop' || action === 'leave') {
      if (room && input.room === room.id) {
        if (action === 'stop') this.rooms.delete(canvasId);
        else room.members.delete(client);
      }
      return reply;
    }
    if (action === 'start' || (room && action === 'join')) {
      const workspace = await this.repository.read();
      if (!workspace?.canvas.projects.some(p => p.id === canvasId) || !workspace.canvas.documents[canvasId]) throw new Error('请等待画布同步到主机');
      reply.snapshot = workspace.canvas.documents[canvasId];
      if (!room) {
        room = { id: this.uuid(), members: new Map(), version: 0, log: [], bytes: 0, seen: now };
        this.rooms.set(canvasId, room);
      }
    }
    if (!room || (action === 'sync' && input.room !== room.id)) return reply;
    room.seen = now;
    const members = room.members;
    const color = members.get(client)?.info.color ?? Array.from({ length: members.size + 1 }, (_, i) => i)
      .find(i => ![...members.values()].some(m => m.info.color === i))!;
    const taken = new Map([...members].filter(([key]) => key !== client).flatMap(([, m]) => m.info.locks.map(id => [id, m.info.name] as const)));
    const cursor = input.cursor && Number.isFinite(input.cursor.x) && Number.isFinite(input.cursor.y)
      ? { x: input.cursor.x, y: input.cursor.y } : undefined;
    const info: CanvasPeer = {
      id: members.get(client)?.info.id || this.uuid(), color, cursor,
      name: (typeof input.name === 'string' && input.name.trim().slice(0, 16)) || `成员 ${color + 1}`,
      locks: Array.isArray(input.selection) ? input.selection.filter(id => validId(id) && !taken.has(id)).slice(0, 64) : [],
    };
    members.set(client, { seen: now, info });
    if (action === 'sync') {
      const offset = (input.version ?? -1) - room.version + room.log.length;
      if (!Number.isInteger(offset) || offset < 0 || offset > room.log.length) {
        reply.snapshot = (await this.repository.read())?.canvas.documents[canvasId];
        if (input.delta) reply.rejected = '协作版本已更新，请检查本次改动';
      } else {
        reply.changes = room.log.slice(offset);
        if (input.delta) {
          validateDelta(input.delta);
          const delta = input.delta;
          const occupied = [...(delta.nodes?.put.map(n => n.id) || []), ...(delta.nodes?.remove || [])].find(id => taken.has(id));
          const newer = new Set(reply.changes.flatMap(touchedRows));
          if (occupied) reply.rejected = `${taken.get(occupied)} 正在编辑这个节点`;
          else if (touchedRows(delta).some(id => newer.has(id))) reply.rejected = '另一位成员刚修改了同一对象，已保留主机版本';
          else reply.rejected = await this.commit(canvasId, room, delta);
        }
      }
    }
    return { ...reply, self: info.id, room: room.id, version: room.version, peers: [...members.values()].map(m => m.info) };
  }

  private async commit(id: string, room: Room, delta: Delta) {
    const workspace = await this.repository.read();
    const project = workspace?.canvas.projects.find(p => p.id === id);
    if (!project || !workspace) throw new Error('找不到当前画布');
    const doc = applyCanvasDelta(workspace.canvas.documents[id], delta);
    if (!consistentCanvas(doc)) return '连线或分组引用的节点已变化，请重新操作';
    workspace.canvas.documents[id] = doc;
    workspace.revision = (workspace.revision || 0) + 1;
    project.collaborationRevision = workspace.revision;
    project.updatedAt = workspace.updatedAt = Math.max(this.now(), workspace.updatedAt + 1);
    if (new TextEncoder().encode(JSON.stringify(workspace, null, 2)).length > 80 * 1024 * 1024) throw new Error('工作区数据超过 80MB');
    await this.repository.write(workspace);
    room.version++;
    room.log.push(delta);
    room.bytes += size(delta);
    while (room.log.length > 64 || room.bytes > 4 * 1024 * 1024) room.bytes -= size(room.log.shift());
  }
}
