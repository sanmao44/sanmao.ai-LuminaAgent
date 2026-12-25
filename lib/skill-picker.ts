import { PS2AE } from '@/packages/contracts/ps2ae';
import { SANMAO_DOCS_COMMAND } from '@/packages/contracts/sanmao-docs';
import type { PluginOrigin } from '@/packages/contracts/plugin';

export type SkillPickerKind = 'skill' | 'plugin';

export type SkillPickerEntry = {
  id: string;
  name: string;
  description?: string;
  tags?: string[];
  enabled?: boolean;
  useCount?: number;
  lastUsedAt?: number;
  selectionKind?: SkillPickerKind;
  pluginOrigin?: Pick<PluginOrigin, 'key' | 'pluginId' | 'name' | 'description'>;
  pluginSkillCount?: number;
  searchTerms?: string[];
};

/**
 * 插件内部依然保留独立 Skill 记录供 Agent 精确路由；输入框只展示一个插件入口。
 * 没有可信来源身份的旧记录继续单独展示，不按名称猜测合并。
 */
export function groupSkillsForPicker<T extends SkillPickerEntry>(skills: readonly T[] | null | undefined): SkillPickerEntry[] {
  const entries: SkillPickerEntry[] = [];
  const groups = new Map<string, SkillPickerEntry>();
  for (const skill of skills || []) {
    if (!skill || skill.enabled === false) continue;
    const origin = skill.pluginOrigin;
    const key = String(origin?.key || '').toLowerCase();
    const pluginName = String(origin?.name || '').trim();
    if (!/^[a-f0-9]{64}$/u.test(key) || !origin?.pluginId || !pluginName) {
      entries.push({ ...skill, selectionKind: 'skill' });
      continue;
    }
    let group = groups.get(key);
    if (!group) {
      group = {
        id: `plugin:${key}`,
        name: pluginName,
        description: String(origin.description || '').trim() || '插件技能',
        tags: [],
        enabled: true,
        selectionKind: 'plugin',
        pluginOrigin: { ...origin, key },
        pluginSkillCount: 0,
        useCount: 0,
        lastUsedAt: 0,
        searchTerms: [],
      };
      groups.set(key, group);
      entries.push(group);
    }
    group.pluginSkillCount = (group.pluginSkillCount || 0) + 1;
    group.useCount = (group.useCount || 0) + (Number(skill.useCount) || 0);
    group.lastUsedAt = Math.max(group.lastUsedAt || 0, Number(skill.lastUsedAt) || 0);
    group.searchTerms = [...(group.searchTerms || []), skill.id, skill.name, skill.description || '', ...(skill.tags || [])];
    group.tags = [...new Set([...(group.tags || []), ...(skill.tags || [])])];
  }
  return entries;
}

/** 输入框内容整体是一个 /指令 时返回指令词（可能为空串），否则返回 null。 */
export function skillSlashQuery(value: string): string | null {
  const text = String(value || '');
  // Enter on the complete built-in command opens its directory directly.
  if (text.toLowerCase() === SANMAO_DOCS_COMMAND || text.toLowerCase() === PS2AE.command) return null;
  const match = /^\/([^\s/]*)$/.exec(text);
  return match ? match[1] : null;
}

export function filterSkills<T extends SkillPickerEntry>(skills: readonly T[] | null | undefined, query: string): T[] {
  const list = (skills || []).filter((skill): skill is T => Boolean(skill) && skill.enabled !== false);
  const matched = list.filter((skill) => skillMatchesTerms(skill, skillQueryTerms(query)));
  /* 常用与最近用过的排在前面；都没有记录时保持传入顺序。 */
  return matched
    .map((skill, index) => ({ skill, index }))
    .sort((a, b) =>
      (Number(b.skill.lastUsedAt) || 0) - (Number(a.skill.lastUsedAt) || 0)
      || (Number(b.skill.useCount) || 0) - (Number(a.skill.useCount) || 0)
      || a.index - b.index)
    .map((row) => row.skill);
}

/** 技能搜索词：按空格拆词，最多 6 个；技能菜单和技能面板共用同一套规则。 */
export function skillQueryTerms(query: unknown): string[] {
  return String(query ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6);
}

/** 名称、标识、简介、别名及插件内技能元数据任一命中一个词即算命中。 */
export function skillMatchesTerms(skill: SkillPickerEntry, terms: readonly string[]): boolean {
  const needles = (terms || []).map((term) => String(term || '').trim().toLowerCase()).filter(Boolean);
  if (!needles.length) return true;
  const haystack = `${skill.name} ${skill.id} ${skill.description || ''} ${(skill.tags || []).join(' ')} ${(skill.searchTerms || []).join(' ')}`.toLowerCase();
  return needles.every((term) => haystack.includes(term));
}

export function skillTriggerText(name: string, kind: SkillPickerKind = 'skill') {
  return `用「${String(name || '').trim()}」${kind === 'plugin' ? '插件' : '技能'}：`;
}

/** 「用 X 技能/插件：」的匹配源：输入框 chip 与消息气泡共用同一套规则。 */
export const SKILL_MESSAGE_SOURCE = '用「([^「」\\n]{1,80})」(技能|插件)：';

export type SkillMessagePart =
  | { kind: 'text'; text: string }
  | { kind: 'skill' | 'plugin'; name: string; raw: string };

/** 把技能/插件前缀拆成引用片段；raw 用于原地回写。 */
export function splitSkillMessage(value: string): SkillMessagePart[] {
  const pattern = new RegExp(SKILL_MESSAGE_SOURCE, 'g');
  const text = String(value || '');
  const parts: SkillMessagePart[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    if (match.index > cursor) parts.push({ kind: 'text', text: text.slice(cursor, match.index) });
    parts.push({ kind: match[2] === '插件' ? 'plugin' : 'skill', name: match[1].trim(), raw: match[0] });
    cursor = match.index + match[0].length;
  }
  if (cursor < text.length || !parts.length) parts.push({ kind: 'text', text: text.slice(cursor) });
  return parts;
}

/** 选择技能/插件后吃掉 / 指令或旧前缀，再补上对应的引用前缀。 */
export function skillMessageValue(current: string, name: string, kind: SkillPickerKind = 'skill') {
  const rest = String(current || '').replace(/^\/[^\s/]*\s*/, '').replace(new RegExp(`^${SKILL_MESSAGE_SOURCE}\\s*`, 'u'), '');
  return skillTriggerText(name, kind) + rest;
}
