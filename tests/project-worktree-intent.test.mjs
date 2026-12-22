import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const { isProjectWorktreeInventoryRequest } = createTsRequire(process.cwd())('./packages/agent-core/project-worktree-intent');

test('routes explicit read-only Git worktree inventory requests', () => {
  for (const request of [
    '列出当前项目的 git worktree',
    '检查 worktree 状态',
    '查看工作树清单',
    '列出当前 Git worktree 清单',
    'git worktree list',
    'show the current worktree status',
  ]) assert.equal(isProjectWorktreeInventoryRequest(request), true, request);
});

test('does not route ordinary questions or requests that mutate worktrees', () => {
  for (const request of [
    'git worktree 是什么？',
    '如何创建隔离 worktree？',
    '创建新的 worktree 并切换过去',
    '删除已经合并的 worktree',
    '查看当前工作区里有哪些文件',
    '',
  ]) assert.equal(isProjectWorktreeInventoryRequest(request), false, request);
});
