import { randomUUID } from 'node:crypto';
import { PS2AE, type Ps2AeBatch, type Ps2AeImportSettings, type Ps2AePort, type Ps2AeReply, type Ps2AeStatus } from '@/packages/contracts/ps2ae';
import { runPs2AeTool } from '@/packages/tool-runtime/ps2ae-capability';
import type { RuntimeObserver } from '@/packages/contracts/observability';
import type { Ps2AePlan } from '@/packages/contracts/ps2ae-motion';

export function createPs2AeApplication(port: Ps2AePort, blocked: (id: string) => boolean, observer: () => RuntimeObserver) {
  const status = async (local: boolean): Promise<Ps2AeStatus> => ({
    canLaunch: local && port.desktop && !blocked('native:' + PS2AE.launch) && await port.available(),
  });
  return {
    status,
    script: port.script,
    async chooseExecutable(local: boolean) {
      if (!local || !port.desktop) return { selected: false, canLaunch: false };
      const selected = await port.chooseExecutable();
      return { selected, canLaunch: (await status(local)).canLaunch };
    },
    async launch(local: boolean, signal: AbortSignal, batch?: Ps2AeBatch, plan?: Ps2AePlan): Promise<Ps2AeReply> {
      if (!(await status(local)).canLaunch) return { status: 'blocked', message: '此环境不能直接启动 Photoshop，请在自己的电脑上运行下载的脚本。' };
      // Never put the design or file names into a model argument, run event or tool receipt.
      const desktop = batch || plan ? { launch: (abort: AbortSignal) => port.launch(abort, batch, plan) } : port;
      return runPs2AeTool({ kind: 'launch', port: desktop, blocked, signal, runId: randomUUID(), observer: observer() });
    },
    async reveal(local: boolean, signal: AbortSignal, ticket: string): Promise<Ps2AeReply> {
      if (!(await status(local)).canLaunch) return { status: 'blocked', message: '请在本机定位成品。' };
      return runPs2AeTool({ kind: 'reveal', reveal: () => port.reveal(ticket), blocked, signal, runId: randomUUID(), observer: observer() });
    },
    async send(local: boolean, signal: AbortSignal, ticket: string, settings: Ps2AeImportSettings,
      onDispatched?: () => void): Promise<Ps2AeReply> {
      if (!local || !port.desktop || blocked('native:' + PS2AE.launch)) {
        return { status: 'blocked', message: '请从已授权的本机工作区导入。' };
      }
      return runPs2AeTool({ kind: 'send', send: () => port.send(ticket, settings, signal, onDispatched), blocked, signal,
        runId: randomUUID(), observer: observer() });
    },
    async download(local: boolean, ticket: string) {
      if (!local || !port.desktop) return null;
      return port.download(ticket);
    },
  };
}
