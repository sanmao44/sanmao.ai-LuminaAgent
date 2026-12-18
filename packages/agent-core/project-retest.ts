import type { AgentAssistantRunCheckpoint, AgentAssistantRunInputSnapshot } from '../contracts/agent';
import type { ProjectRetestReceipt } from '../contracts/agent-project-retest';

// A single, explicitly named check. Never convert a stored general terminal command
// (including npm scripts, inline code, paths and options) into a replay capability.
export function requestedProjectCheck(userText: unknown, command: unknown) {
  if (typeof command !== 'string' || typeof userText !== 'string') return;
  const script = /^node ((?:check|verify|validate)\.[cm]?js)$/u.exec(command)?.[1];
  if (!script || command !== `node ${script}`) return;
  // Do not infer permission to rerun from a mention, a negation, a pipeline,
  // a second deliverable, or an example with extra arguments.
  if (userText.length > 600 || userText.match(/\bnode\b/giu)?.length !== 1
    || !/(?:修复|改正|纠正|\bfix\b)/iu.test(userText)
    || /[;&|<>\r\n]|禁止|不要|无需|不用|跳过|别|不得|不允许|不再|一次|仅限|示例|发布|提交|部署|上传|推送|生成|打包|报告|文档|另外|同时|还要|以及|\b(?:skip|never|not|don't|only|once|example|publish|deploy|commit|push|upload|report|also|npm|yarn|pnpm|bun|deno|build|lint|tsc)\b/iu.test(userText)) return;
  const position = userText.indexOf(command);
  if (position < 0 || !/(?:运行|执行|使用|用|跑|\brun|\bexecute)\s*[`'"“]?$/iu.test(userText.slice(0, position))) return;
  const tail = userText.slice(position + command.length).replace(/^[`'"”]/u, '');
  if (!/^(?:$|[\s。，、！？）,.!?)])/u.test(tail) || /^\s*(?:[-/\\\w'"`$]|\.[\w.])/u.test(tail)) return;
  return script;
}

/** A display summary, a command transcript or a later read is never authority to resume. */
export function projectRetestAtCheckpoint(record: {
  checkpoint?: AgentAssistantRunCheckpoint;
  projectRetest?: ProjectRetestReceipt;
  inputSnapshot?: AgentAssistantRunInputSnapshot;
  completedToolCalls: number;
  requestReplaySafe?: boolean;
}) {
  const { checkpoint, projectRetest: proof, inputSnapshot: input } = record;
  const message = input?.messages?.at(-1);
  if (!proof || !input || !input.projectDirectory || input.projectDirectory !== proof.directory
    || input.source === 'canvas' || input.executionMode === 'canvas-node' || input.task || input.skillId
    || input.projectBrief || input.acceptanceCriteria?.length || input.webMode === 'always' || input.webSearch
    || (input.deliverable && !['TEXT', 'auto'].includes(input.deliverable))
    || message?.role !== 'user' || (input.intentText && input.intentText !== message.content) || typeof proof.script !== 'string'
    || requestedProjectCheck(message.content, `node ${proof.script}`) !== proof.script
    || checkpoint?.phase !== 'after_tool' || checkpoint.toolName !== 'project_terminal'
    || checkpoint.outcome !== 'completed' || checkpoint.replay !== 'manual' || record.requestReplaySafe !== false
    || checkpoint.sequence !== 4 || record.completedToolCalls !== 1 || proof.checkpointSequence !== checkpoint.sequence
    || !checkpoint.toolCallId || proof.repairCallId !== checkpoint.toolCallId || proof.repairOutputDigest !== checkpoint.outputDigest
    || ![proof.projectSha256, proof.scriptSha256, proof.repairOutputDigest].every(v => typeof v === 'string' && /^[a-f0-9]{64}$/u.test(v))) return;
  return proof;
}
