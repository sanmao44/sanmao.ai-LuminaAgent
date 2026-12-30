import { agentScheduleRepository } from '@/lib/agent-schedule-repository';
import { listLocalProjectDirectories, listLocalProjectWriteDirectories } from '@/lib/agent/project-access';
import { samePath } from '@/lib/mcp/filesystem-roots';
import { createAgentScheduleService } from '@/apps/worker/agent-schedule-service';
import { controlAgentAssistantRun, readAgentAssistantRun, runComposedAgentApplication, startAgentAssistantRun } from './agent-entrypoint';

const scheduleService = createAgentScheduleService({
  repository: agentScheduleRepository,
  startRun: ({ body, owner, runId }) => startAgentAssistantRun(
    { body, signal: new AbortController().signal },
    runId,
    owner,
    (input, execution) => runComposedAgentApplication({ ...input, signal: execution.signal, execution }),
  ),
  readRun: readAgentAssistantRun,
  controlRun: (owner, runId, action) => controlAgentAssistantRun(owner, runId, action),
  isAuthorizedProject: (directory) => listLocalProjectDirectories().some((project) => samePath(project, directory)),
  listProjects: () => {
    const projects = listLocalProjectDirectories();
    const writable = listLocalProjectWriteDirectories(projects);
    return projects.map((directory) => ({
      directory,
      writable: writable.some((candidate) => samePath(candidate, directory)),
    }));
  },
});

export const listAgentSchedules = (owner: string) => scheduleService.list(owner);
export const createAgentSchedule = (owner: string, input: unknown) => scheduleService.create(owner, input);
export const changeAgentSchedule = (owner: string, id: string, action: 'pause' | 'resume' | 'cancel') => scheduleService.change(owner, id, action);
export const deleteAgentSchedule = (owner: string, id: string, version: string) => scheduleService.remove(owner, id, version);
export const retryAgentSchedule = (owner: string, id: string, runId: string) => scheduleService.retry(owner, id, runId);
export const readAgentScheduleOccurrence = (owner: string, id: string, runId: string) => scheduleService.readOccurrence(owner, id, runId);
export const editAgentSchedule = (owner: string, id: string, version: string, input: unknown) => scheduleService.edit(owner, id, version, input);
export const runAgentScheduleNow = (owner: string, id: string, version: string, requestId: string) => scheduleService.runNow(owner, id, version, requestId);
export const reconcileAgentSchedules = (now?: number) => scheduleService.reconcile(now);
