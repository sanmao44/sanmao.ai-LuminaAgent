import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const { projectTaskContinuationPrompt } = load('./lib/conversation/project-task-continuation');

const command = (id, state, exitCode, stderr = '') => ({
  id, label: '项目检查', executable: 'npm', args: ['run', 'check'], directory: '/private/project',
  state, exitCode, durationMs: 120, stdout: '', stderr, outputTruncated: false,
});

test('continuation uses the latest failed receipt for each command and never replays it', () => {
  const prompt = projectTaskContinuationPrompt([
    command('old-failure', 'failed', 1, 'old error'),
    command('latest-success', 'succeeded', 0),
    { ...command('other-failure', 'failed', 2, 'TS2322'), executable: 'npm', args: ['run', 'typecheck'] },
  ]);
  assert.match(prompt, /先检查当前已授权项目和已有文件改动/);
  assert.match(prompt, /不要重做已成功步骤/);
  assert.match(prompt, /npm run typecheck（退出码 2）/);
  assert.match(prompt, /TS2322/);
  assert.doesNotMatch(prompt, /old error|npm run check/);
  assert.doesNotMatch(prompt, /private\/project/);
});

test('continuation masks common credentials and bounds diagnostic output', () => {
  const prompt = projectTaskContinuationPrompt([
    command('failed', 'failed', 2, `Bearer abcdefghijklmnop password=hunter2 ${'x'.repeat(2_000)}`),
  ]);
  assert.match(prompt, /Bearer \[已隐藏凭据\]/);
  assert.match(prompt, /password=\[已隐藏\]/);
  assert.doesNotMatch(prompt, /abcdefghijklmnop|hunter2/);
  assert.ok(prompt.length < 2_000);
});

test('continuation stays unavailable without a settled failed project command', () => {
  assert.equal(projectTaskContinuationPrompt([command('running', 'running', null)]), undefined);
  assert.equal(projectTaskContinuationPrompt([command('cancelled', 'cancelled', null)]), undefined);
  assert.equal(projectTaskContinuationPrompt([{ kind: 'tool', id: 'write', label: '写文件', toolName: 'write_file', state: 'failed', durationMs: 1 }]), undefined);
});
