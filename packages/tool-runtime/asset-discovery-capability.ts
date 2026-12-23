import type { ChatMessage } from '../contracts/chat';
import type { AgentAssetDiscoveryPort } from '../contracts/asset-discovery';
import type { ToolRuntimeCall } from './runtime';

export type AssetDiscoveryCapabilityResult = {
  message: ChatMessage;
  result?: Record<string, unknown>;
};

const toolMessage = (callId: string | undefined, payload: unknown): ChatMessage => ({
  role: 'tool',
  tool_call_id: callId,
  content: JSON.stringify(payload),
});

/** Execute the read-only asset cataloger through its infrastructure port. */
export async function executeAssetDiscoveryCapability(input: {
  call: ToolRuntimeCall;
  args: Record<string, unknown>;
  signal: AbortSignal;
  port?: AgentAssetDiscoveryPort;
  instruction?: string;
  cwd?: string;
}): Promise<AssetDiscoveryCapabilityResult> {
  if (!input.port) {
    const result = {
      ok: false,
      error: '当前没有可用的素材目录盘点能力。',
      errorCode: 'CAPABILITY_MISSING',
    };
    return { message: toolMessage(input.call.id, result), result };
  }

  const rawDirectory = input.args.directory;
  if (rawDirectory !== undefined && typeof rawDirectory !== 'string') {
    const result = {
      ok: false,
      error: '素材目录参数 directory 必须是绝对路径字符串。',
      errorCode: 'INVALID_TOOL_ARGUMENTS',
    };
    return { message: toolMessage(input.call.id, result), result };
  }

  let directory = rawDirectory?.trim() || '';
  if (!directory) {
    const selection = input.port.selectDirectory({
      instruction: input.instruction || '',
      cwd: input.cwd || process.cwd(),
      authorizedRoots: input.port.listAuthorizedRoots(),
    });
    if (!selection.ok) {
      const result = { ok: false, error: selection.reason, errorCode: selection.errorCode };
      return { message: toolMessage(input.call.id, result), result };
    }
    directory = selection.directory;
  }

  const scan = await input.port.scan({ directory, signal: input.signal });
  const result = scan as unknown as Record<string, unknown>;
  return { message: toolMessage(input.call.id, result), result };
}
