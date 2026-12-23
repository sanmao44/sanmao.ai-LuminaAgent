const WORKTREE = /(?:\bworktrees?\b|工作树)/iu;
const INVENTORY_ACTION = /(?:列出|查看|检查|盘点|显示|状态|清单|列表|有哪些|\blist\b|\bshow\b|\binspect\b|\bcheck\b|\bstatus\b)/iu;
const MUTATION_ACTION = /(?:创建|新建|添加|删除|移除|清理|修剪|切换|合并|\bcreate\b|\badd\b|\bdelete\b|\bremove\b|\bprune\b|\bswitch\b|\bmerge\b)/iu;
const APPLY_ACTION = /(?:合并|应用|带回|同步|写回|\bmerge\b|\bapply\b|bring\s+back)/iu;
const WORKTREE_MENTION = /(?:\bworktrees?\b|工作树|隔离(?:的)?工作区)/iu;
const APPLY_TARGET = /(?:主项目|原项目|当前项目|主工作区|原工作区|当前工作区|主分支|项目目录|main\s+(?:project|workspace|branch)|original\s+(?:project|workspace)|current\s+project)/iu;
const APPLY_NEGATION = /(?:不要|别|禁止|不需要|无需|只想了解|仅解释|仅规划|只做计划|do not|don't|without|not actually).{0,48}(?:合并|应用|带回|同步|写回|\bmerge\b|\bapply\b|bring\s+back)/iu;
const APPLY_QUESTION = /^\s*(?:怎么|如何|怎样|为什么|what\s+is|how\s+(?:do|can|to)\b|explain\b)/iu;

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

/** Route only explicit requests to bring isolated worktree changes into the selected project. */
export function isProjectWorktreeApplyRequest(value: unknown, hasActiveWorktree = false): boolean {
  if (typeof value !== 'string' || value.length > 8_000) return false;
  if (!hasActiveWorktree && !WORKTREE_MENTION.test(value)) return false;
  if (APPLY_NEGATION.test(value) || APPLY_QUESTION.test(value)) return false;
  return APPLY_ACTION.test(value) && APPLY_TARGET.test(value);
}
