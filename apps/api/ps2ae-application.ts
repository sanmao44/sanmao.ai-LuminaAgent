import { randomUUID } from 'node:crypto';
import { PS2AE, type Ps2AeBatch, type Ps2AePort, type Ps2AeReply, type Ps2AeStatus } from '@/packages/contracts/ps2ae';
import { runPs2AeTool } from '@/packages/tool-runtime/ps2ae-capability';
import type { RuntimeObserver } from '@/packages/contracts/observability';

export function createPs2AeApplication(port: Ps2AePort, blocked: (id: string) => boolean, observer: () => RuntimeObserver) {
  const status = (local: boolean): Ps2AeStatus => ({
    canLaunch: local && port.desktop && !blocked('native:' + PS2AE.launch),
  });
  return {
    status,
    script: port.script,
    async launch(local: boolean, signal: AbortSignal, batch?: Ps2AeBatch): Promise<Ps2AeReply> {
      if (!status(local).canLaunch) return { status: 'blocked', message: '此环境不能直接启动 Photoshop，请在自己的电脑上运行下载的脚本。' };
      // Never put the design or file names into a model argument, run event or tool receipt.
      const desktop = batch ? { launch: (abort: AbortSignal) => port.launch(abort, batch) } : port;
      return runPs2AeTool({ kind: 'launch', port: desktop, blocked, signal, runId: randomUUID(), observer: observer() });
    },
    async reveal(local: boolean, signal: AbortSignal, ticket: string): Promise<Ps2AeReply> {
      if (!status(local).canLaunch) return { status: 'blocked', message: '请在本机定位成品。' };
      return runPs2AeTool({ kind: 'reveal', reveal: () => port.reveal(ticket), blocked, signal, runId: randomUUID(), observer: observer() });
    },
  };
}
