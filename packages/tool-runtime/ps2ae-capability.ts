import { PS2AE, type Ps2AeOutput, type Ps2AePort, type Ps2AeReply } from '../contracts/ps2ae';
import type { RuntimeObserver } from '../contracts/observability';
import type { ToolDefinition } from '../contracts/tool';
import { ToolRuntime } from './runtime';

// The model never receives a desktop execution port. Only a confirmed, locally
// bound UI action can supply it. The chat action returns a link and nothing else.
type Action = { kind: 'prepare' }
  | { kind: 'launch'; port: Pick<Ps2AePort, 'launch'> }
  | { kind: 'send'; send: () => Promise<Ps2AeReply> }
  | { kind: 'reveal'; reveal: () => Promise<boolean> };
type Input = Action & {
  runId: string;
  signal: AbortSignal;
  observer: RuntimeObserver;
  blocked: (toolId: string) => boolean;
};
const feedback = {
  cancelled: '已取消选稿或保存，没有生成新文件。',
  busy: '已有 PS2AE 窗口或任务在运行，请切换到 Photoshop 查看。',
  unavailable: '未检测到可调用的 Photoshop。已自动查找常见安装位置；若是便携版或注册信息损坏，请先启动一次 Photoshop，或下载下方脚本手动运行。',
  starting: '已找到并启动 Photoshop，但它仍在初始化自动化连接。请保持 Photoshop 打开；连接成功后本次整理会继续。',
  invalid: '无法读取设计稿，请确认文件完整，或改在 Photoshop 中选稿。',
  failed: '没有收到 Photoshop 完成报告，请检查 Photoshop 和保存文件夹后再重试。',
  blocked: '当前工具策略禁止此操作。',
};

function summarize(outputs: Ps2AeOutput[]): Ps2AeReply {
  const optimized = outputs.filter(row => row.status === 'optimized').length;
  const saved = outputs.filter(row => row.status !== 'failed').length;
  if (!saved) {
    const hasUnverifiedPath = outputs.some(row => row.status === 'failed' && row.path);
    return {
      status: 'failed',
      message: hasUnverifiedPath ? 'Photoshop 已返回成品路径，但当前无法核实文件；请查看路径后重试核对。' : '没有可确认的成品，请查看下方原因。',
      outputs,
    };
  }
  if (optimized < outputs.length) {
    const breakdown = [
      ['optimized', '已整理'], ['cleanup', '仅安全清理'], ['backup', '仅备份'], ['failed', '未完成'],
    ].flatMap(([status, label]) => {
      const count = outputs.filter(row => row.status === status).length;
      return count ? [`${label} ${count} 份`] : [];
    });
    return { status: 'partial', message: breakdown.join('，'), outputs };
  }
  return { status: 'completed', message: `已整理 ${optimized} 份 PSD`, outputs };
}

type ToolReply = Ps2AeReply | { status: 'prepared'; message: string };
export function runPs2AeTool(input: Input & { kind: 'launch' | 'reveal' | 'send' }): Promise<Ps2AeReply>;
export function runPs2AeTool(input: Input & { kind: 'prepare' }): Promise<ToolReply>;
export async function runPs2AeTool(input: Input): Promise<ToolReply> {
  input.signal.throwIfAborted();
  const desktop = input.kind !== 'prepare';
  const name = PS2AE[input.kind];
  const tool: ToolDefinition = {
    id: 'native:' + name, name, source: 'native', tags: ['skill'],
    description: input.kind === 'reveal' ? '在文件管理器中定位已生成的 PSD' : input.kind === 'send' ? '将已核验的 PSD 导入本机 After Effects' :
      desktop ? '在本机 Photoshop 打开 PS2AE 选稿窗口' : `提供「${PS2AE.name}」工具入口`,
    risk: desktop ? 'external_side_effect' : 'read', permissions: desktop ? ['process', input.kind === 'reveal' ? 'fs:read' : 'fs:write'] : [],
    schema: { type: 'object', properties: {}, additionalProperties: false },
    gating: (context) => desktop ? context.commandExecution === true : context.skillsEnabled,
  };
  const blocked = input.blocked(tool.id);
  const state: { reply?: ToolReply } = {};
  const runtime = new ToolRuntime({
    context: { skillsEnabled: !desktop, commandExecution: desktop, fileGeneration: false, deliveryRequest: false, imageAllowed: false, mcpAdmin: false, canvas: false },
    observer: input.observer, extraTools: [tool],
    authorize: ({ args }) => !blocked && !Object.keys(args).length ? 'allow' : { deny: feedback.blocked },
    execute: async ({ call }) => {
      input.signal.throwIfAborted();
      if (input.kind === 'prepare') {
        state.reply = { status: 'prepared', message: '[打开 ' + PS2AE.name + '](' + PS2AE.page + ')\n\n选择 PSD / PSB，点「另存分层 PSD」生成 **_AE.psd**。需要保留某个部件或单独拆出蒙版时，选一份稿件点「指定分层」。批量整理共用设置，隐藏画板始终保留。\n\n整理后点「发送到 AE」，或手动选择「合成 - 保持图层大小」。[下载 AE 图层导航脚本](' + PS2AE.api + '?asset=navigator)。' };
      } else if (input.kind === 'send') {
        state.reply = await input.send();
      } else if (input.kind === 'reveal') {
        state.reply = await input.reveal() ? { status: 'revealed', message: '已请求在资源管理器中定位成品。' }
          : { status: 'missing', message: '文件已移动或定位凭据已过期，请复制路径查找。' };
      } else {
        const result = await input.port.launch(input.signal);
        state.reply = Array.isArray(result) ? summarize(result) : typeof result === 'string'
          ? { status: result, message: feedback[result] } : result;
      }
      const { status, message } = state.reply;
      const ok = ['prepared', 'completed', 'revealed', 'inspected', 'imported', 'sent'].includes(status);
      return { results: [{ role: 'tool', tool_call_id: call.id, content: JSON.stringify(ok ? { ok, status } : { ok, status, error: message }) }] };
    },
  });
  await runtime.execute({ id: input.runId + ':' + name, function: { name, arguments: '{}' } });
  if (state.reply) return state.reply;
  const status = blocked ? 'blocked' : 'failed';
  return { status, message: feedback[status] };
}
