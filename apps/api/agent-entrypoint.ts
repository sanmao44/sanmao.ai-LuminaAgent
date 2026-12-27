import { createAgentApplicationInfrastructure, createComposedProjectWorktreeManagementPort, runComposedMcpJobReadback, runComposedProjectRetest, runComposedSavedAgentImageDelivery } from './agent-composition';
import { runAgentApplication, type AgentApplicationInput } from './agent-application';
import { listAgentProjectWorktrees, readAgentProjectWorktreeDiff } from './agent-project-worktree-management';
import type { AgentHttpInput } from './agent-http-contract';
import { startAgentAssistantRun as startRun, submitAgentAssistantRunGuidance as submitGuidance,
  resumeInterruptedAgentAssistantRun as resumeRun, type AgentAssistantRunInvoker } from './agent-assistant-runs';
export { readAgentAssistantRun, controlAgentAssistantRun, steerAgentAssistantRun } from './agent-assistant-runs';

/**
 * Composition boundary for the production Agent application entry.
 * Concrete infrastructure is assembled once here and passed into the
 * application; HTTP transport never constructs provider or tool services.
 */
export function runComposedAgentApplication(input: AgentApplicationInput) {
  return runAgentApplication(input, createAgentApplicationInfrastructure());
}

export function listComposedAgentProjectWorktrees(directory: string, signal?: AbortSignal) {
  return listAgentProjectWorktrees({ directory, signal, port: createComposedProjectWorktreeManagementPort() });
}

export function readComposedAgentProjectWorktreeDiff(directory: string, worktreeKey: string, signal?: AbortSignal) {
  return readAgentProjectWorktreeDiff({ directory, worktreeKey, signal, port: createComposedProjectWorktreeManagementPort() });
}

export function startAgentAssistantRun(input: AgentHttpInput, runId: string, owner: string, invoke: AgentAssistantRunInvoker) {
  return startRun(input, runId, owner, invoke, runComposedMcpJobReadback);
}

export function submitAgentAssistantRunGuidance(owner: string, runId: string, questionId: string, text: string, invoke?: AgentAssistantRunInvoker) {
  return submitGuidance(owner, runId, questionId, text, invoke, runComposedMcpJobReadback);
}

export function resumeInterruptedAgentAssistantRun(owner: string, runId: string, invoke: AgentAssistantRunInvoker, mode: 'manual' | 'auto_job_only' = 'manual') {
  return resumeRun(owner, runId, invoke, runComposedSavedAgentImageDelivery, runComposedProjectRetest, runComposedMcpJobReadback, mode);
}
