import type { SkillRouteCandidate, SkillRouteDecision, SkillRouteOptions } from '../contracts/skill';

const EXPLICIT_SKILL_PATTERN = /(?:^|\s)(?:用|使用|请用|请使用)\s*(?:「([^「」\n]{1,80})」|([^\s，。！？!?：:]{1,80}))\s*技能\s*[:：]?/i;
const CREATIVE_REQUEST_PATTERN = /(?:用|使用|请用|请使用|按照|按|以|模仿|采用|遵循|帮我|给我|我要|写|撰写|改写|润色|仿写|生成|创作|评论|回答|描述|赞美|批评|排查|调试|修复|部署|实现|制作|执行|完成|整理|分析|翻译|总结)/i;
const GENERIC_WORDS = new Set(['用', '使用', '请用', '请使用', '技能', '这个', '那个', '内容', '进行', '一下', '帮我', '给我']);

function clean(value: unknown) {
  return String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
}

function cjkBigrams(value: string) {
  const grams: string[] = [];
  for (const run of value.match(/[\u3400-\u9fff\uf900-\ufaff]{2,}/g) || []) {
    for (let index = 0; index + 2 <= run.length; index += 1) grams.push(run.slice(index, index + 2));
  }
  return grams;
}

function explicitSkillName(input: string) {
  const match = EXPLICIT_SKILL_PATTERN.exec(input);
  return (match?.[1] || match?.[2] || '').trim().toLowerCase();
}

function candidateTerms(candidate: SkillRouteCandidate) {
  return [candidate.id, candidate.name, ...(candidate.tags || [])]
    .map(clean)
    .filter((term) => term.length >= 2 && !GENERIC_WORDS.has(term));
}

function scoreCandidate(input: string, candidate: SkillRouteCandidate) {
  const text = clean(input);
  const terms = candidateTerms(candidate);
  let score = 0;
  let matchedTerms = 0;
  for (const term of terms) {
    if (text.includes(term)) {
      score += term === clean(candidate.id) || term === clean(candidate.name) ? 10 : 7;
      matchedTerms += 1;
      continue;
    }
    const grams = cjkBigrams(term).filter((gram) => text.includes(gram));
    if (grams.length) {
      score += Math.min(grams.length, 3) * 2;
      matchedTerms += 1;
    }
  }
  const description = clean(candidate.description);
  if (description && text.includes(description)) score += 5;
  return { score, matchedTerms };
}

function none(reason: string, explicit = false): SkillRouteDecision {
  return { enabled: false, matched: false, explicit, confidence: 'none', skillId: '', skillName: '', reason };
}

/**
 * Select an installed skill from metadata only.
 *
 * Explicit picker directives always win. Automatic matching uses the shared
 * Agent speech-act classification when available; Skill routing must not keep
 * a second, conflicting question-versus-execution classifier.
 */
export function routeSkillRequest(input: string, candidates: readonly SkillRouteCandidate[], options: SkillRouteOptions = {}): SkillRouteDecision {
  const text = clean(input);
  const available = candidates.filter((candidate) => candidate.enabled !== false);
  if (!available.length) return none('没有已启用的技能。');

  const explicitSkillId = clean(options.explicitSkillId);
  if (explicitSkillId) {
    const pluginSelector = /^plugin:([a-f0-9]{64})$/u.exec(explicitSkillId);
    if (pluginSelector) {
      const pluginSkillIds = available
        .filter((candidate) => candidate.pluginOrigin?.key.toLowerCase() === pluginSelector[1])
        .map((candidate) => candidate.id);
      if (!pluginSkillIds.length) return { ...none('所选插件当前没有可用的已启用技能。'), explicit: true };
      const origin = available.find((candidate) => candidate.pluginOrigin?.key.toLowerCase() === pluginSelector[1])?.pluginOrigin;
      const pluginName = origin?.name || origin?.pluginId || '已选插件';
      return {
        enabled: true, matched: true, explicit: true, confidence: 'high', skillId: '', skillName: pluginName,
        pluginSkillIds, reason: `用户选择了插件“${pluginName}”；Agent 将从该插件的已启用技能中选择相关流程。`,
      };
    }
    const exact = available.find((candidate) => clean(candidate.id) === explicitSkillId);
    if (exact) return { enabled: true, matched: true, explicit: true, confidence: 'high', skillId: exact.id, skillName: exact.name, reason: `用户通过技能选择器指定了“${exact.name}”。` };
    return { enabled: true, matched: false, explicit: true, confidence: 'high', skillId: explicitSkillId, skillName: explicitSkillId, reason: `用户选择的技能“${explicitSkillId}”当前不可用，交由技能工具进一步解析。` };
  }

  if (!text) return none('请求为空。');

  const commandMatches = available.flatMap((candidate) =>
    (candidate.tags || [])
      .map(clean)
      .filter((alias) => alias.startsWith('/') && (text === alias || text.startsWith(alias + ' ')))
      .map((alias) => ({ candidate, alias })),
  ).sort((left, right) => right.alias.length - left.alias.length);
  if (commandMatches.length) {
    const best = commandMatches[0];
    const ambiguous = commandMatches.some((match) => match.alias.length === best.alias.length && match.candidate.id !== best.candidate.id);
    if (ambiguous) return none('多个插件命令使用了同一触发词，请在技能面板中选择对应 Skill。', true);
    return { enabled: true, matched: true, explicit: true, confidence: 'high', skillId: best.candidate.id, skillName: best.candidate.name, reason: `用户通过插件命令“${best.alias}”显式调用了 Skill。` };
  }

  const explicit = explicitSkillName(input);
  if (explicit) {
    const exact = available.find((candidate) => [candidate.id, candidate.name, ...(candidate.tags || [])].some((value) => clean(value) === explicit));
    if (exact) return { enabled: true, matched: true, explicit: true, confidence: 'high', skillId: exact.id, skillName: exact.name, reason: `用户显式选择了技能“${exact.name}”。` };
    return { enabled: true, matched: false, explicit: true, confidence: 'high', skillId: explicit, skillName: explicit, reason: `用户显式指定技能“${explicit}”，交由技能工具进一步解析。` };
  }

  const requestMode = options.requestMode;
  if (requestMode && !['execute', 'follow_up'].includes(requestMode)) return none('当前请求不是技能执行请求。');
  if (!requestMode && !CREATIVE_REQUEST_PATTERN.test(text)) return none('当前请求不是明确的技能执行请求。');
  const ranked = available
    .map((candidate) => ({ candidate, ...scoreCandidate(text, candidate) }))
    .filter((row) => row.score >= 7 && row.matchedTerms > 0)
    .sort((left, right) => right.score - left.score || right.matchedTerms - left.matchedTerms);
  const top = ranked[0];
  if (!top) return none('没有技能元数据与当前请求形成足够强的匹配。');
  const second = ranked[1];
  if (second && top.score - second.score < 3) return none('多个技能匹配度接近，暂不自动锁定。');
  return {
    enabled: true,
    matched: true,
    explicit: false,
    confidence: top.score >= 12 ? 'high' : 'medium',
    skillId: top.candidate.id,
    skillName: top.candidate.name,
    reason: `根据技能名称、标签和用户请求自动匹配“${top.candidate.name}”。`,
  };
}
