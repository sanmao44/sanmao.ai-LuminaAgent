const WORKTREE = /(?:\bworktrees?\b|工作树)/iu;
const INVENTORY_ACTION = /(?:列出|查看|检查|盘点|显示|状态|清单|列表|有哪些|\blist\b|\bshow\b|\binspect\b|\bcheck\b|\bstatus\b)/iu;
const MUTATION_ACTION = /(?:创建|新建|添加|删除|移除|清理|修剪|切换|合并|\bcreate\b|\badd\b|\bdelete\b|\bremove\b|\bprune\b|\bswitch\b|\bmerge\b)/iu;

/** Only route explicit, non-mutating worktree inventory requests to the read-only capability. */

const CREATE_ACTION = /(?:创建|新建|建立|添加|开辟|开一个|\bcreate\b|\badd\b|\bnew\b)/iu;
const CREATE_NEGATION = /(?:不要|别|禁止|不需要|无需|只想了解|仅解释|仅规划|只做计划|do not|don't|without|not actually).{0,32}(?:创建|新建|建立|添加|开辟|\bcreate\b|\badd\b)/iu;
const CREATE_QUESTION = /^\s*(?:(?:是否|要不要|该不该).{0,32}(?:创建|新建|建立|添加|\bcreate\b|\badd\b)|(?:怎么|如何|怎样|为什么|what\s+is|how\s+(?:do|can|to)\b|explain\b)|(?:worktrees?|工作树).{0,16}(?:怎么|如何|怎样|是什么|what\s+is))/iu;

/** Route only explicit worktree creation requests, not explanations or hypothetical questions. */
export function isProjectWorktreeCreateRequest(value: unknown): boolean {
  if (typeof value !== 'string' || value.length > 8_000 || !WORKTREE.test(value)) return false;
  if (CREATE_NEGATION.test(value) || CREATE_QUESTION.test(value)) return false;
  return CREATE_ACTION.test(value);
}

export function isProjectWorktreeInventoryRequest(value: unknown): boolean {
  if (typeof value !== 'string' || MUTATION_ACTION.test(value)) return false;
  return WORKTREE.test(value) && INVENTORY_ACTION.test(value);
}
