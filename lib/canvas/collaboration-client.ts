import type { CanvasExchange, CanvasPeer, CanvasPointer, CanvasReply } from '../../packages/contracts/canvas-collaboration';
import { applyCanvasDelta, canvasDelta, consistentCanvas, touchedRows } from '../../packages/canvas-core/collaboration';
import type { CanvasCore } from '../../packages/canvas-core/runtime';
import type { CanvasDocument } from './types';
import { normalizeDocument } from './model';
import { canvasInlineImageUrls } from './inline-images';
import { createClientUuid } from '../client-id';

type Exchange = CanvasExchange<CanvasDocument>;
type Reply = CanvasReply<CanvasDocument>;
type View = Pick<Reply, 'host' | 'lan' | 'room' | 'self'> & { peers: CanvasPeer[]; issue?: string; unauthorized?: boolean; hidden?: boolean };

class SignInRequired extends Error {}

async function send(body: Exchange): Promise<Reply> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch('/api/workspace', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body), signal: controller.signal, keepalive: body.action === 'leave' });
    if (response.status === 401) throw new SignInRequired('登录已过期，重新登录后继续协作');
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || '无法连接主机');
    return data;
  } finally { clearTimeout(timeout); }
}

/** One transport per mounted editor. The baseline is the last host acknowledgement, not a writable document. */
export class CanvasCollaborationClient {
  private readonly client = createClientUuid();
  private view: View = { lan: false, host: false, peers: [] };
  private readonly listeners = new Set<() => void>();
  private baseline?: CanvasDocument;
  private version = 0;
  private timer?: ReturnType<typeof setTimeout>;
  private cursor?: CanvasPointer;
  private applying = false;
  private activity = 0;
  private changedAt = 0;
  private firstChange = 0;
  private busy?: Promise<boolean>;
  private running = false;
  private generation = 0;
  private name = '';
  private readonly generating = new Set<string>();

  constructor(readonly canvasId: string, private readonly core: CanvasCore<CanvasDocument>,
    private readonly pause: (value: boolean) => void, private readonly warn: (message: string) => void,
    private readonly ready: () => boolean, private readonly request = send) {}

  snapshot = () => this.view;
  retry = () => this.schedule(0);
  pending() { return !!this.baseline && !!canvasDelta(this.baseline, this.core.document()); }
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish(next: View) {
    if (JSON.stringify(next) === JSON.stringify(this.view)) return;
    this.view = next;
    this.listeners.forEach(fn => fn());
  }
  toggleCursors = () => this.publish({ ...this.view, hidden: !this.view.hidden });
  rename(name: string) { this.name = name.trim().slice(0, 16); this.schedule(0); }
  owner(id: string) { return this.view.peers.find(peer => peer.id !== this.view.self && peer.locks.includes(id)); }
  point(cursor?: CanvasPointer) {
    if (!this.baseline) return;
    this.cursor = cursor;
    this.schedule(85);
  }
  private schedule(ms: number) {
    if (!this.running) return;
    const at = Date.now() + ms;
    if (this.timer && this.due <= at) return;
    this.due = at;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { this.timer = undefined; void this.tick(); }, ms);
  }
  private due = 0;

  connect() {
    this.running = true;
    this.schedule(0);
    let observed = this.core.document();
    const unsubscribe = this.core.subscribe(() => {
      const doc = this.core.document();
      const changed = observed.nodes !== doc.nodes || observed.edges !== doc.edges || observed.groups !== doc.groups;
      const selection = observed === doc;
      observed = doc;
      if (this.applying || !this.baseline || (!changed && !selection)) return;
      this.activity = Date.now();
      if (changed) {
        this.changedAt = this.activity;
        this.firstChange ||= this.activity;
      }
      this.schedule(selection ? 0 : 180);
    });
    return () => {
      this.running = false;
      this.generation++;
      unsubscribe();
      clearTimeout(this.timer);
      this.timer = undefined;
      if (this.view.room) {
        void this.request({ action: 'leave', canvasId: this.canvasId, client: this.client, room: this.view.room }).catch(() => {});
        this.pause(false);
      }
    };
  }

  async flush() {
    if (!this.baseline) return true;
    if (this.busy) await this.busy;
    if (!this.baseline || !this.running) return false;
    if (!canvasDelta(this.baseline, this.core.document())) return true;
    return await this.tick('sync', true) && !!this.baseline && !canvasDelta(this.baseline, this.core.document());
  }
  async toggle() {
    if (this.busy) await this.busy;
    if (!this.running) return;
    if (!this.view.room && !this.ready()) return this.warn('请等待画布同步完成，再开启协作');
    if (this.view.room && !await this.flush()) return this.warn('仍有未同步改动，请稍后再结束协作');
    await this.tick(this.view.room ? 'stop' : 'start');
  }
  async runWithLease(nodeId: string, run: () => Promise<void>) {
    if (!this.baseline || !nodeId) return run();
    if (this.generating.has(nodeId)) return this.warn('该节点正在提交生成任务');
    this.generating.add(nodeId);
    try {
      if (this.busy) await this.busy;
      if (!this.running || !await this.tick('sync', true) || !this.view.peers.some(p => p.id === this.view.self && p.locks.includes(nodeId))) {
        return this.warn('未取得节点编辑权，请检查连接或等待其他成员完成');
      }
      await run();
    } finally { this.generating.delete(nodeId); this.schedule(0); }
  }

  private tick(action: Exchange['action'] = this.baseline ? 'sync' : 'inspect', force = false): Promise<boolean> {
    if (this.busy) return this.busy;
    const generation = this.generation;
    this.busy = this.exchange(action, force, generation).catch((error: unknown) => {
      if (generation === this.generation) {
        const issue = error instanceof Error && !['AbortError', 'TypeError'].includes(error.name) ? error.message : '连接中断，正在重试';
        this.publish({ ...this.view, issue, unauthorized: error instanceof SignInRequired });
        if (action === 'start' || action === 'stop') this.warn(issue);
      }
      return false;
    }).finally(() => {
      this.busy = undefined;
      if (!this.view.lan && !this.view.issue && generation === this.generation) return;
      this.schedule(this.view.issue ? 2000 : !this.baseline ? 4000 : this.firstChange ? 180 : this.view.peers.length > 1 ? 320 : 1400);
    });
    return this.busy;
  }

  private async exchange(action: Exchange['action'], force: boolean, generation: number): Promise<boolean> {
    const base = this.baseline;
    const submitted = this.core.document();
    const now = Date.now();
    const selection = now - this.activity < 15_000 ? this.core.selection().nodeIds : [];
    const canSend = action === 'sync' && base && (force || now - this.changedAt >= 160 || now - this.firstChange >= 900);
    const delta = canSend ? canvasDelta(base, submitted) : undefined;
    if (delta?.nodes && canvasInlineImageUrls(delta.nodes.put).length) return false;
    const result = await this.request({ action, client: this.client, canvasId: this.canvasId, room: this.view.room,
      version: this.version, name: this.name, cursor: this.cursor, selection: [...new Set([...this.generating, ...selection])], delta });
    if (!this.running || generation !== this.generation) return false;
    const { lan, host, room, self, peers = [] } = result;
    if (action === 'inspect' && room && this.ready()) return this.exchange('join', false, generation);
    if (action === 'inspect' || !room) {
      this.publish({ lan, host, peers: [] });
      if (base) { this.baseline = undefined; this.pause(false); this.warn('实时协作已结束，已恢复工作区同步'); }
      return false;
    }
    if (result.snapshot && !base && (submitted !== this.core.document() || !this.ready())) return false;
    this.applying = true;
    try {
      this.accept(result, base, submitted, delta);
    } finally { this.applying = false; }
    if (result.rejected) this.warn(result.rejected);
    if (canSend && submitted === this.core.document()) this.firstChange = 0;
    this.version = result.version ?? 0;
    this.publish({ lan, host, room, self, peers, hidden: this.view.hidden });
    return !result.rejected;
  }

  private accept(result: Reply, base: CanvasDocument | undefined, submitted: CanvasDocument, delta: Exchange['delta']) {
    if (result.snapshot) {
      this.pause(true);
      this.baseline = { ...normalizeDocument(result.snapshot), camera: this.core.viewport() };
      this.core.replace(this.baseline, { clearHistory: true });
    } else if (base) {
      const changes = result.changes || [];
      if (changes.length && !result.rejected) {
        const pending = canvasDelta(delta ? submitted : base, this.core.document());
        if (pending) {
          const touched = new Set(changes.flatMap(touchedRows));
          if (touchedRows(pending).some(id => touched.has(id))) this.warn('同一对象已有新的协作改动，已保留主机版本');
        }
      }
      const reverted = result.rejected ? canvasDelta(submitted, base) : undefined;
      if (reverted) changes.unshift(reverted);
      this.baseline = changes.reduce(applyCanvasDelta<CanvasDocument>, delta ? submitted : base);
      if (changes.length) {
        this.core.integrateRemote(doc => changes.reduce(applyCanvasDelta<CanvasDocument>, doc), consistentCanvas);
        if (!canvasDelta(this.baseline, this.core.document())) this.firstChange = 0;
      }
    }
  }
}
