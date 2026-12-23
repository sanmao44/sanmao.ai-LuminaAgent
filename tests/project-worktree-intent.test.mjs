import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const { isProjectWorktreeCreateRequest, isProjectWorktreeInventoryRequest, isProjectWorktreeApplyRequest } = createTsRequire(process.cwd())('./packages/agent-core/project-worktree-intent');

test('routes explicit worktree creation requests but not explanation or planning questions', () => {
  for (const request of [
    '请在当前项目创建一个 Git worktree',
    '新建隔离 worktree 后在里面修复这个问题',
    'create a git worktree for this task',
    '能否创建一个工作树并用它执行测试？',
  ]) assert.equal(isProjectWorktreeCreateRequest(request), true, request);
  for (const request of [
    'Git worktree 是什么？',
    '如何创建 worktree？',
    'worktree 怎么创建',
    '是否应该创建 Git worktree？',
    '不要创建 worktree，只说明步骤',
    '',
  ]) assert.equal(isProjectWorktreeCreateRequest(request), false, request);
});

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

test('routes explicit requests to apply worktree changes back to the selected project', () => {
  for (const [request, hasActiveWorktree] of [
    ['把当前 AgentRun 的 worktree 改动带回原项目', false],
    ['把这些改动应用到当前项目', true],
    ['将隔离工作区里的修改同步回主工作区', false],
    ['apply the worktree changes to the current project', false],
  ]) assert.equal(isProjectWorktreeApplyRequest(request, hasActiveWorktree), true, request);
  for (const request of [
    '如何把 worktree 改动带回当前项目？',
    '不要把 worktree 改动应用到当前项目',
    '只查看 worktree 改动，不需要写回原项目',
    '把改动应用到这里',
    '把这些改动应用到当前项目',
    '',
  ]) assert.equal(isProjectWorktreeApplyRequest(request), false, request);
});