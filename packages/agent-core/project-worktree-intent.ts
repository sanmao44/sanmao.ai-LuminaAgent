const WORKTREE = /(?:\bworktrees?\b|工作树)/iu;
const INVENTORY_ACTION = /(?:列出|查看|检查|盘点|显示|状态|清单|列表|有哪些|\blist\b|\bshow\b|\binspect\b|\bcheck\b|\bstatus\b)/iu;
const MUTATION_ACTION = /(?:创建|新建|添加|删除|移除|清理|修剪|切换|合并|\bcreate\b|\badd\b|\bdelete\b|\bremove\b|\bprune\b|\bswitch\b|\bmerge\b)/iu;

/** Only route explicit, non-mutating worktree inventory requests to the read-only capability. */
export function isProjectWorktreeInventoryRequest(value: unknown): boolean {
  if (typeof value !== 'string' || MUTATION_ACTION.test(value)) return false;
  return WORKTREE.test(value) && INVENTORY_ACTION.test(value);
}
