import type { AgentPlanProposal } from '@/packages/contracts/agent-plan';
import { readAgentPlanProposal } from '@/packages/contracts/agent-plan';

export function planModeProposalFromText(text: string): AgentPlanProposal | undefined {
  const candidates = [text.trim(), text.match(/```(?:json)?\s*([\s\S]*?)```/iu)?.[1]?.trim()]
    .filter((value): value is string => Boolean(value));
  for (const candidate of candidates) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      const proposal = readAgentPlanProposal(parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>).plan ?? parsed
        : parsed);
      if (proposal) return proposal;
    } catch { /* The model may wrap its JSON in a short preamble; use the bounded fallback below. */ }
  }
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try {
      const parsed: unknown = JSON.parse(text.slice(start, end + 1));
      const proposal = readAgentPlanProposal(parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>).plan ?? parsed
        : parsed);
      if (proposal) return proposal;
    } catch { /* Invalid model output must not become an executable plan. */ }
  }
  return undefined;
}

export function planModeFallbackProposal(instruction: string, modelText = ''): AgentPlanProposal {
  const objective = instruction.replace(/\s+/gu, ' ').trim().slice(0, 1200) || '完成用户提出的任务';
  const modelSteps = modelText.split(/\r?\n/u)
    .map((line) => line.trim().replace(/^(?:[-*•]|\d+[.)、])\s*/u, ''))
    .filter((line) => line.length >= 8 && line.length <= 180 && !line.startsWith('{') && !line.startsWith('"'))
    .slice(0, 8);
  const drafts = modelSteps.length >= 2
    ? modelSteps
    : [
      '明确目标、输入材料和验收范围',
      modelSteps[0] || '在确认的授权范围内完成核心工作',
      '核对实际结果并整理交付内容',
    ];
  const modelRequestedClarification = /(?:[?？]|请(?:你|用户)?(?:先)?(?:确认|选择|补充)|(?:需要|还要|仍需).{0,12}(?:确认|补充)|尚不明确|存在歧义)/iu.test(modelText);
  const state = modelSteps.length >= 2 && !modelRequestedClarification ? 'ready' as const : 'clarifying' as const;
  return {
    version: 1,
    state,
    revision: 1,
    objective,
    summary: state === 'ready'
      ? '我已根据当前目标整理出执行计划；计划确认前不会执行修改或命令。'
      : '我已根据当前请求整理出计划草案；请确认范围或补充会影响执行的要求。',
    assumptions: ['计划目前只基于对话信息生成；还没有执行修改或命令。'],
    questions: state === 'ready' ? [] : [{
      id: 'plan-scope',
      prompt: '这份计划的范围是否符合你的预期？',
      options: [
        { id: 'continue', label: '符合，按这个方向完善最终计划', details: '模型会结合你的确认整理最终步骤，等你确认后才开始执行。', recommended: true },
        { id: 'adjust', label: '我先补充或调整要求', details: '告诉我需要改变的范围、交付物或验收条件。', recommended: false },
      ],
    }],
    steps: drafts.map((title, index) => ({
      id: 'draft-' + (index + 1),
      title,
      details: title,
      outputs: [index === drafts.length - 1 ? '可核对的交付结果' : '可供下一步使用的阶段结果'],
    })),
    acceptanceCriteria: ['交付内容符合用户明确要求。', '完成后依据可观察结果核验成效。'],
    risks: ['若授权项目或运行环境与当前描述不同，执行阶段会按真实情况修订步骤。'],
  };
}

export function planProposalMessage(proposal: AgentPlanProposal) {
  const lines = [proposal.summary, '', `目标：${proposal.objective}`];
  if (proposal.assumptions.length) lines.push('', '当前假设：', ...proposal.assumptions.map((item) => `- ${item}`));
  if (proposal.state === 'ready') {
    const tableText = (value: string) => value.replace(/\|/gu, '\\|');
    lines.push('', '| 步骤 | 执行内容 | 预期产出 |', '| --- | --- | --- |',
      ...proposal.steps.map((step, index) => `| ${index + 1}. ${tableText(step.title)} | ${tableText(step.details)} | ${tableText(step.outputs.join('；') || '按验收标准完成')} |`));
    if (proposal.acceptanceCriteria.length) lines.push('', '验收标准：', ...proposal.acceptanceCriteria.map((item) => `- ${item}`));
    if (proposal.risks.length) lines.push('', '需要注意：', ...proposal.risks.map((item) => `- ${item}`));
    lines.push('', '计划已整理，确认后才会切换到工作模式执行。');
  } else {
    const question = proposal.questions[0];
    if (question) lines.push('', question.prompt);
  }
  return lines.join('\n');
}
