import type { AgentIntentPreview } from '../contracts/planning';

type TurnDecision = Pick<AgentIntentPreview, 'deliverable' | 'mode' | 'confidence' | 'reason'> & {
  toolExecutionRequired?: boolean;
};

export function isImageDeliverable(deliverable: TurnDecision['deliverable']) {
  return deliverable === 'IMAGE' || deliverable === 'BOTH';
}

export function isExecutableImageIntent(decision: TurnDecision) {
  return isImageDeliverable(decision.deliverable)
    && decision.toolExecutionRequired !== false
    && (decision.mode === 'execute' || decision.mode === 'follow_up');
}

const clarifyImageIntent: TurnDecision = {
  deliverable: 'CLARIFY', mode: 'ask', confidence: 'low',
  reason: '尚不能可靠判断本轮是否要实际生成图片，未调用图片工具。',
};

/** The model chooses the result; current user evidence admits a paid action. */
export function resolveImageTurnIntent(input: {
  local: TurnDecision;
  semantic: TurnDecision | null;
  directImage: TurnDecision | null;
  currentImageAction: boolean;
  imageActionCandidate: boolean;
  mentionsPrompt: boolean;
  outputBlocked: boolean;
  contextConfirmation: boolean;
  conversational: boolean;
}): TurnDecision {
  const { local, semantic, directImage, currentImageAction, imageActionCandidate, mentionsPrompt, outputBlocked, contextConfirmation, conversational } = input;
  if (outputBlocked) {
    return mentionsPrompt || local.deliverable === 'TEXT'
      ? { deliverable: 'TEXT', mode: 'execute', confidence: 'high', reason: '按当前要求先交付文字；图片暂不执行。' }
      : clarifyImageIntent;
  }
  const localProtectsText = conversational || (local.deliverable === 'TEXT' && !currentImageAction);
  const fallback = !localProtectsText && !mentionsPrompt
    ? directImage || (currentImageAction && local.confidence === 'high' && isExecutableImageIntent(local) ? local : null)
    : null;
  if (semantic?.confidence === 'high') {
    if (isImageDeliverable(semantic.deliverable)) {
      const supported = !localProtectsText && (currentImageAction || imageActionCandidate || fallback || contextConfirmation);
      if (supported && isExecutableImageIntent(semantic)) return semantic;
      return !isImageDeliverable(local.deliverable) && !currentImageAction ? local : clarifyImageIntent;
    }
    // An abstention cannot discard an independently explicit direct command.
    // A resolved TEXT/OTHER decision is not an abstention.
    if (semantic.deliverable !== 'CLARIFY') return semantic;
  }
  return fallback || (currentImageAction || isImageDeliverable(local.deliverable) ? clarifyImageIntent : local);
}
