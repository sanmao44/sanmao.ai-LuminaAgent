import { createAgentApplicationInfrastructure, runComposedMcpJobReadback, runComposedProjectRetest, runComposedSavedAgentImageDelivery } from './agent-composition';
import { runAgentApplication, type AgentApplicationInput } from './agent-application';
import { resumeInterruptedAgentAssistantRun as resumeRun, type AgentAssistantRunInvoker } from './agent-assistant-runs';
export { startAgentAssistantRun, readAgentAssistantRun, controlAgentAssistantRun, submitAgentAssistantRunGuidance, steerAgentAssistantRun } from './agent-assistant-runs';

/**
 * Composition boundary for the production Agent application entry.
 * Concrete infrastructure is assembled once here and passed into the
 * application; HTTP transport never constructs provider or tool services.
 */
export function runComposedAgentApplication(input: AgentApplicationInput) {
  return runAgentApplication(input, createAgentApplicationInfrastructure());
}

export function resumeInterruptedAgentAssistantRun(owner: string, runId: string, invoke: AgentAssistantRunInvoker) {
  return resumeRun(owner, runId, invoke, runComposedSavedAgentImageDelivery, runComposedProjectRetest, runComposedMcpJobReadback);
}
