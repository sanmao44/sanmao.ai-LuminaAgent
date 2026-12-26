import test from 'node:test';
import assert from 'node:assert/strict';
import { createTsRequire } from './ts-require.mjs';

const { formatRuntimeRestartElapsed, runtimeRestartProgressView } = createTsRequire(process.cwd())('./components/runtime-restart-progress');

test('restart progress without a percentage reports the current stage without inventing a bar value', () => {
  const view = runtimeRestartProgressView({ state: 'stopping', progressPercent: 5, progressMessage: '正在安全停止旧服务（第 1/3 次尝试）…' });

  assert.equal(view.message, '正在安全停止旧服务（第 1/3 次尝试）…');
  assert.equal(view.percent, null);
  assert.equal(view.activeStep, 2);
  assert.equal(view.showSteps, true);
});

test('estimated build progress is marked as estimated and points to the build stage', () => {
  const view = runtimeRestartProgressView({ state: 'building', progressPercent: 61, progressMessage: '正在构建网页（进度估算）' });

  assert.equal(view.percent, 61);
  assert.equal(view.estimated, true);
  assert.equal(view.activeStep, 1);
});

test('restart startup and rollback show their own stage state', () => {
  assert.equal(runtimeRestartProgressView({ state: 'starting', progressPercent: 95 }).activeStep, 3);
  assert.equal(runtimeRestartProgressView({ state: 'starting', updatedAt: '2026-12-26T00:00:00Z' }).message, '新服务已开始启动，正在等待健康检查…');

  const rollback = runtimeRestartProgressView({ state: 'rolling-back' });
  assert.equal(rollback.message, '新构建启动失败，正在恢复旧版本…');
  assert.equal(rollback.showSteps, false);
});

test('restart elapsed time remains readable while the service is offline', () => {
  assert.equal(formatRuntimeRestartElapsed('2026-12-26T12:20:00.000Z', Date.parse('2026-12-26T12:33:08.000Z')), '13 分 8 秒');
  assert.equal(formatRuntimeRestartElapsed('invalid', Date.now()), null);
});
