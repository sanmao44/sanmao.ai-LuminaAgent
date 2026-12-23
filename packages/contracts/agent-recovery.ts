import type { AgentProjectFailureKind, AgentProjectRepairTarget, ProjectTerminalObservation } from './project-terminal';
import type { AgentProjectWorktreeIdentity } from './project-worktree';

export type AgentAssistantToolRecoveryOutcome = 'completed' | 'failed' | 'deferred' | 'unknown';
export type AgentAssistantToolRecoveryReplay = 'safe' | 'unsafe' | 'manual';

/** Private bounded evidence for continuing a managed AgentRun after restart. */
export type AgentAssistantToolRecoveryReceipt = {
  sequence: number;
  callId: string;
  toolName: string;
  inputDigest: string;
  /** Canonicalized arguments used only to prevent semantically identical project mutations after restart. */
  mutationDigest?: string;
  outputDigest: string;
  outcome: AgentAssistantToolRecoveryOutcome;
  replay: AgentAssistantToolRecoveryReplay;
  projectResult?:
    | {
        kind: 'terminal';
        ok: boolean;
        exitCode: number | null;
        errorCode?: string;
        failureKind?: AgentProjectFailureKind;
        failureDetails?: string[];
        recoveryHint?: string;
        repairTargets?: AgentProjectRepairTarget[];
        observation?: ProjectTerminalObservation;
      }
    | {
        kind: 'filesystem';
        ok: boolean;
        operation: 'list' | 'read' | 'search' | 'create' | 'create_tree' | 'edit';
        path?: string;
        verified?: boolean;
        createdFiles?: string[];
      }
    | ({ kind: 'worktree'; ok: true } & AgentProjectWorktreeIdentity)
    | {
        kind: 'worktree-apply';
        ok: boolean;
        applied: boolean;
        alreadyApplied: boolean;
        changedFiles: number;
        added: number;
        modified: number;
        deleted: number;
        identity: AgentProjectWorktreeIdentity;
      };
};

/** Only this small identity set is retained for duplicate-mutation prevention. */
export type AgentAssistantProjectMutationFingerprint = {
  toolName: string;
  inputDigest: string;
};

/** Identifies the same project mutation that must be observed before recovery continues. */
export type AgentAssistantProjectReadbackTarget = {
  kind: 'terminal' | 'filesystem';
  path: string;
  operation: 'read' | 'list';
  sequence: number;
};

export const AGENT_ASSISTANT_RECOVERY_RECEIPT_LIMIT = 16;
export const AGENT_ASSISTANT_PROJECT_MUTATION_FINGERPRINT_LIMIT = 128;
