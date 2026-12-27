import { createTaskRepository } from './repositories/task-repository';
import type { AgentScheduleRecord } from '@/packages/contracts/agent-schedule';

export type { AgentScheduleRecord } from '@/packages/contracts/agent-schedule';

export const agentScheduleRepository = createTaskRepository<AgentScheduleRecord>({
  fileName: 'agent-schedules.json',
  fileMode: 0o600,
  maxList: 1_000,
});
