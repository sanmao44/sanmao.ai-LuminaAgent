import { writeFile } from 'node:fs/promises';
import { createTsRequire } from './ts-require.mjs';

const [runId, owner, projectDirectory, identityJson, checkpointPath, readyPath] = process.argv.slice(2);
if (!runId || !owner || !projectDirectory || !identityJson || !checkpointPath || !readyPath) {
  process.stderr.write('Missing managed AgentRun crash fixture arguments.\n');
  process.exit(2);
}

const identity = JSON.parse(identityJson);
const load = createTsRequire(process.cwd());
const { startAgentAssistantRun } = load('./apps/api/agent-assistant-runs');
const receipt = {
  callId: 'worktree-terminal-create-01', toolName: 'project_worktree_create',
  inputDigest: '4'.repeat(64), outputDigest: '5'.repeat(64), outcome: 'completed', replay: 'manual',
  projectResult: { kind: 'worktree', ok: true, ...identity },
};

await startAgentAssistantRun({ body: {
  managedRun: true, runId, interactionMode: 'work', projectDirectory,
  messages: [{ role: 'user', content: '在独立工作区创建一个恢复标记文件。' }],
}, signal: new AbortController().signal }, runId, owner, async (_input, execution) => {
  await execution.checkpoint({ completedToolCall: true, projectWorktreeIdentity: identity, toolReceipt: receipt, checkpoint: {
    phase: 'after_tool', toolCallId: receipt.callId, toolName: receipt.toolName,
    inputDigest: receipt.inputDigest, outputDigest: receipt.outputDigest, outcome: 'completed', replay: 'manual',
  } });
  await writeFile(checkpointPath, 'durable-checkpoint-confirmed');
  await new Promise((resolve) => setTimeout(resolve, 50));
  await writeFile(readyPath, 'child-agentrun-running-after-checkpoint');
  setInterval(() => {}, 60_000);
  await new Promise(() => {});
  return { kind: 'json', body: { ok: true } };
});

await new Promise(() => {});
