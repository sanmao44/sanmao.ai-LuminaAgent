import type { TaskRecord } from './storage';
import type { AgentWebMode } from './planning';

export type AgentScheduleRule =
  | { kind: 'once'; at: string }
  | { kind: 'daily'; time: string }
  /** Local weekdays, Sunday = 0. Monday–Friday is a weekly preset, not a holiday calendar. */
  | { kind: 'weekly'; time: string; weekdays: readonly number[] };

export type AgentScheduleMode = 'conversation' | 'work';
export type AgentScheduleState = 'active' | 'paused' | 'completed' | 'cancelled';

export type AgentScheduleDefinition = {
  name?: string;
  notification?: 'all' | 'issues';
  webMode?: AgentWebMode;
  prompt: string;
  rule: AgentScheduleRule;
  timeZone: string;
  mode: AgentScheduleMode;
  projectDirectory?: string;
  model?: string;
};

export type AgentScheduleInput = AgentScheduleDefinition & { requestId: string };
export type AgentScheduleAction =
  | { action: 'pause' | 'resume' | 'cancel' }
  | { action: 'delete'; expectedUpdatedAt: string }
  | { action: 'edit'; expectedUpdatedAt: string; definition: AgentScheduleDefinition }
  | { action: 'runNow'; expectedUpdatedAt: string; requestId: string }
  | { action: 'retry'; runId: string };

export type AgentScheduleOccurrence = {
  manual?: boolean;
  notifySuccess?: boolean;
  hasDetail?: boolean;
  detailUpdatedAt?: string;
  automaticRecoveryPending?: boolean;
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

export type AgentSchedule = AgentScheduleDefinition & {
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

export type AgentScheduleExecution = Pick<AgentScheduleDefinition, 'prompt' | 'mode' | 'model' | 'projectDirectory' | 'webMode'>;

export type AgentScheduleOccurrenceRecord = {
  notifySuccess?: boolean;
  manual?: boolean;
  /** Frozen on edit so retries never silently use a different prompt or project. */
  execution?: AgentScheduleExecution;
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
export type AgentScheduleRecord = AgentScheduleDefinition & TaskRecord & {
  owner: string;
  updatedAt: string;
  state: AgentScheduleState;
  nextRunAt?: number;
  occurrences: AgentScheduleOccurrenceRecord[];
  pendingOccurrence?: AgentSchedulePendingOccurrence;
};
