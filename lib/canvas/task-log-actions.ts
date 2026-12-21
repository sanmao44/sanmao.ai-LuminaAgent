import type { CanvasGenerationLogKind } from './activity-log';

export function shouldOfferCanvasTaskRecordCheck(input: {
  kind: CanvasGenerationLogKind;
  status: string;
  errorCode?: string;
  needsAttention: boolean;
  hasExactTaskNode: boolean;
  hasFailedCanvasNode?: boolean;
  hasActiveOwner: boolean;
  hasSavedResult: boolean;
}) {
  if (input.kind !== 'image') return false;
  if (input.status === 'success') return input.hasSavedResult && input.hasExactTaskNode && input.hasFailedCanvasNode === true && !input.hasActiveOwner;
  if (input.status === 'error') return input.hasSavedResult && !input.hasActiveOwner;
  return input.status === 'pending' && (
    input.errorCode === 'provider_result_unconfirmed'
    || input.needsAttention
    || (!input.hasExactTaskNode && !input.hasActiveOwner)
  );
}

export type CanvasTaskPrimaryAction = 'check' | 'preserve-audio' | 'restore' | 'retry' | 'continue' | 'open' | 'focus';

/** Select one useful task-card action while leaving other actions available on demand. */
export function deriveCanvasTaskPrimaryAction(input: {
  kind: CanvasGenerationLogKind;
  needsRecordCheck: boolean;
  canPreserveAudio: boolean;
  canRestoreTaskContext: boolean;
  canRetryTask: boolean;
  canContinueTask: boolean;
  hasMediaResult: boolean;
}): CanvasTaskPrimaryAction | null {
  if (input.needsRecordCheck) return 'check';
  if (input.canPreserveAudio) return 'preserve-audio';
  if (input.kind === 'video' && input.canRetryTask) return 'retry';
  if (input.canRestoreTaskContext) return 'restore';
  if (input.canRetryTask) return 'retry';
  if (input.canContinueTask) return 'continue';
  if (input.kind === 'llm') return null;
  return input.hasMediaResult ? 'open' : 'focus';
}
