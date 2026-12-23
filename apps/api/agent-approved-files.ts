import { createHash, randomUUID } from 'node:crypto';
import { createDeliveryVerification, verificationReasons } from '@/packages/agent-core/delivery-verification';
import type { AgentVerificationTarget } from '@/packages/contracts/agent-plan';
import type { PendingToolCall } from '@/lib/agent/approval';
import type { ToolLoopMessage, ToolLoopCall } from '@/packages/tool-runtime/tool-loop';

/** A consumed approval authorizes the stored mutation only. Use the normal guarded read-only continuation. */
export async function verifyApprovedFiles(input: {
  pending: readonly PendingToolCall[]; receipts: readonly ToolLoopMessage[]; tools: readonly AgentVerificationTarget[];
  remaining: number; canContinue: () => boolean; read: (call: ToolLoopCall) => Promise<ToolLoopMessage>;
}) {
  const writes = input.pending.filter(call => !call.readOnly && ['write_file', 'create_directory', 'move_file'].includes(call.toolName)
    && input.tools.some(tool => tool.name === call.name && tool.serverId === call.serverId && tool.operation === call.toolName && !tool.readOnly));
  if (!writes.length) return;
  const check = createDeliveryVerification({ plan: { objective: '', acceptanceCriteria: [] }, projectWork: false, terminalName: '', tools: input.tools },
    text => createHash('sha256').update(text).digest('hex'));
  for (const call of writes) {
    const receipts = input.receipts.filter(receipt => receipt.role === 'tool' && receipt.tool_call_id === call.callId);
    if (receipts.length !== 1 || !call.callId) return { ok: false, verificationGap: 'unconfirmed', message: verificationReasons.unconfirmed };
    try {
      if (JSON.parse(String(receipts[0].content))?.ok !== true) return { ok: false, verificationGap: 'files_incomplete', message: '文件操作没有成功，未重试。请核对工具记录。' };
    } catch { return { ok: false, verificationGap: 'unconfirmed', message: verificationReasons.unconfirmed }; }
    check.observe(call.name, JSON.stringify(call.args), receipts[0].content);
  }
  const allowed = new Set(input.tools.filter(tool => tool.readOnly).map(tool => tool.name));
  if (check.gap(false) === 'readback') {
    for (const { name, path } of check.takeReadbacks(allowed, Math.min(8, input.remaining))) {
      if (!input.canContinue()) break;
      const id = `verify_${randomUUID()}`;
      const args = JSON.stringify({ path });
      const receipt = await input.read({ id, function: { name, arguments: args } });
      check.observe(name, args, receipt.role === 'tool' && receipt.tool_call_id === id ? receipt.content : undefined);
    }
  }
  const gap = check.gap(false);
  if (gap) return { ok: false, verificationGap: gap, message: `${verificationReasons[gap]}。未重放写入，请核对文件。` };
  // For a pure file batch the platform already has stronger evidence than a model summary.
  if (writes.length === input.pending.length && input.receipts.length === writes.length) {
    return { ok: true, message: `已执行 ${writes.length} 项文件操作，并核对最终目标。` };
  }
}
