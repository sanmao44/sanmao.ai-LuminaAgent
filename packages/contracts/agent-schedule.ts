export type AgentScheduleRule =
  | { kind: 'once'; at: string }
  | { kind: 'daily'; time: string };

export type AgentScheduleMode = 'conversation' | 'work';
export type AgentScheduleState = 'active' | 'paused' | 'completed' | 'cancelled';

export type AgentScheduleInput = {
  requestId: string;
  prompt: string;
  rule: AgentScheduleRule;
  timeZone: string;
  mode: AgentScheduleMode;
  projectDirectory?: string;
  model?: string;
};

export type AgentScheduleOccurrence = {
  scheduledFor: string;
  runId?: string;
  retryOfRunId?: string;
  state: 'starting' | 'running' | 'pausing' | 'paused' | 'waiting_for_input' | 'waiting_for_approval'
    | 'executing_approval' | 'cancelling' | 'succeeded' | 'failed' | 'cancelled' | 'interrupted'
    | 'skipped_overlap' | 'unavailable';
  resultText?: string;
  error?: string;
  note?: string;
};

export type AgentSchedule = Omit<AgentScheduleInput, 'requestId'> & {
  id: string;
  state: AgentScheduleState;
  createdAt: string;
  updatedAt: string;
  nextRunAt?: string;
  occurrences: readonly AgentScheduleOccurrence[];
};

export type AgentScheduleProjectOption = {
  directory: string;
  writable: boolean;
};

export type AgentScheduleList = {
  schedules: readonly AgentSchedule[];
  projects: readonly AgentScheduleProjectOption[];
};
import type { TaskRecord } from './storage';


export type AgentScheduleOccurrenceRecord = {
  scheduledFor: number;
  runId?: string;
  retryOfRunId?: string;
  skippedReason?: string;
};

export type AgentSchedulePendingOccurrence = {
  scheduledFor: number;
  runId: string;
};

/** Durable Task Repository record; owner is an opaque authenticated-session digest. */
export type AgentScheduleRecord = Omit<AgentScheduleInput, 'requestId'> & TaskRecord & {
  owner: string;
  updatedAt: string;
  state: AgentScheduleState;
  nextRunAt?: number;
  occurrences: AgentScheduleOccurrenceRecord[];
  pendingOccurrence?: AgentSchedulePendingOccurrence;
};
