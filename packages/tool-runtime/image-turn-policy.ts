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

type ImageDeliveryClarificationMessage = { role: string; content: string };

/**
 * Resolve a short answer to the Agent's explicit prompt-vs-image question.
 * The choice is user authorization for this deliverable, not a capability
 * grant; normal Tool Runtime checks still decide whether image work can run.
 */
export function resolveAnsweredImageDeliveryClarification(
  messages: readonly ImageDeliveryClarificationMessage[],
): TurnDecision | null {
  let latestUserIndex = -1;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    if (messages[index]?.role === 'user') {
      latestUserIndex = index;
      break;
    }
  }
  if (latestUserIndex < 1) return null;

  const latestAssistant = [...messages.slice(0, latestUserIndex)].reverse()
    .find((message) => message.role === 'assistant' && message.content.trim());
  if (!latestAssistant) return null;
  const question = latestAssistant.content;
  const isDeliverableChoice = /[?？]/u.test(question)
    && /(?:提示词|提示语|prompt)/iu.test(question)
    && /(?:图片|图像|生图|出图|image|picture)/iu.test(question)
    && /(?:还是|两者|都要|希望收到|需要|交付)/u.test(question);
  if (!isDeliverableChoice) return null;

  const answer = messages[latestUserIndex]!.content
    .toLocaleLowerCase()
    .replace(/[，,。.!！?？、；;\s]/gu, '')
    .replace(/^(?:我)?(?:只|就)?(?:想要|要|需要|希望|给我)/u, '')
    .replace(/(?:就行|即可|就好|就可以|谢谢|感谢|吧)$/u, '');
  if (!answer) return null;

  const both = /^(?:both|两者(?:都要)?|两个(?:都要)?|两样(?:都要)?|都要|全都要|提示词(?:和|与|、|加)?图片(?:都要)?|图片(?:和|与|、|加)提示词(?:都要)?)$/iu;
  if (both.test(answer)) {
    return {
      deliverable: 'BOTH', mode: 'execute', confidence: 'high', toolExecutionRequired: true,
      reason: '用户已明确选择同时交付图片和提示词。',
    };
  }
  if (/^(?:图片|图像|图|生图|出图|image|picture|生成(?:一张)?(?:图片|图像|图))$/iu.test(answer)) {
    return {
      deliverable: 'IMAGE', mode: 'execute', confidence: 'high', toolExecutionRequired: true,
      reason: '用户已明确选择图片交付。',
    };
  }
  if (/^(?:提示词|提示语|prompt|文案|文字|text)$/iu.test(answer)) {
    return {
      deliverable: 'TEXT', mode: 'execute', confidence: 'high', toolExecutionRequired: false,
      reason: '用户已明确选择文字提示词交付。',
    };
  }
  return null;
}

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
  const explicitImageEvidence = Boolean(directImage || currentImageAction);
  if (semantic?.confidence === 'high') {
    if (isImageDeliverable(semantic.deliverable)) {
      const supported = !localProtectsText && (currentImageAction || imageActionCandidate || fallback || contextConfirmation);
      if (supported && isExecutableImageIntent(semantic)) return semantic;
      return !isImageDeliverable(local.deliverable) && !currentImageAction ? local : clarifyImageIntent;
    }
    // A high confidence TEXT/OTHER result can answer a discussion or prompt
    // request, but it cannot erase direct evidence that this turn asks for an
    // image. The local decision remains the executable fallback in that case.
    if (semantic.deliverable !== 'CLARIFY') {
      if (explicitImageEvidence && fallback) return fallback;
      return semantic;
    }
  }
  return fallback || (currentImageAction || isImageDeliverable(local.deliverable) ? clarifyImageIntent : local);
}
