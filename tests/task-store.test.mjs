import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildLibModules } from './lib-build.mjs';

const dataDir = await mkdtemp(path.join(os.tmpdir(), 'sanmao-task-store-'));
process.env.SANMAO_DATA_DIR = dataDir;
const { load } = await buildLibModules(
  ['lib/task-store', 'lib/repositories/task-repository', 'lib/video-task-store', 'lib/upscale-task-retry-policy', 'lib/upscale-task-store', 'lib/task-result-projection'],
  'task-store',
);
const videoStore = await load('video-task-store');
const upscaleStore = await load('upscale-task-store');
// 测试结束前别删目录，保证失败时还能看到落盘内容；node --test 退出时由临时目录清理。
test.after(() => rm(dataDir, { recursive: true, force: true }));

const videoTask = (prompt, id) => ({
  providerId: 'provider-1',
  modelId: 'model-1',
  modelName: '测试视频模型',
  operation: 'generate',
  source: 'workspace',
  status: 'pending',
  idempotencyKey: `key-${id}`,
  input: { prompt },
});

test('任务落盘格式与幂等写入保持原样', async () => {
  const created = await videoStore.createVideoTask(videoTask('第一条', 1));
  assert.equal(created.created, true);
  const again = await videoStore.createVideoTask(videoTask('重复提交', 1));
  assert.equal(again.created, false, '同一个幂等键不能重复写入');
  assert.equal(again.task.id, created.task.id);

  const raw = await readFile(path.join(dataDir, 'video-tasks.json'), 'utf8');
  assert.ok(raw.endsWith('\n'), '文件以换行结尾');
  const parsed = JSON.parse(raw);
  assert.ok(Array.isArray(parsed));
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].id, created.task.id);
  assert.match(raw, /\n  \{\n    "providerId":/, '仍然是缩进 2 的 JSON');

  assert.equal((await videoStore.listVideoTasks(10)).length, 1);
  assert.equal(await videoStore.findVideoTask(created.task.id) !== null, true);
  assert.equal(await videoStore.findVideoTask('missing'), null);
});

test('并发写入串行化，不会互相覆盖', async () => {
  await Promise.all(Array.from({ length: 6 }, (_, index) => videoStore.createVideoTask(videoTask(`并发-${index}`, 10 + index))));
  const all = await videoStore.listVideoTasks(100);
  for (let index = 0; index < 6; index += 1) {
    assert.ok(all.some((task) => task.input.prompt === `并发-${index}`), `并发-${index} 丢失了`);
  }
});

test('Windows 上临时占用导致的 rename 失败会退避重试', async () => {
  const taskStore = await load('task-store');
  let attempts = 0;
  await taskStore.renameWithRetry('state.tmp', 'state.json', async () => {
    attempts += 1;
    if (attempts < 3) throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' });
  }, [1, 1, 1]);
  assert.equal(attempts, 3, '瞬时占用要重试到成功为止');

  let hardAttempts = 0;
  await assert.rejects(
    () => taskStore.renameWithRetry('state.tmp', 'state.json', async () => {
      hardAttempts += 1;
      throw Object.assign(new Error('ENOENT: no such file or directory'), { code: 'ENOENT' });
    }, [1, 1, 1]),
    /ENOENT/,
  );
  assert.equal(hardAttempts, 1, '非瞬时错误不该重试');

  let exhausted = 0;
  await assert.rejects(
    () => taskStore.renameWithRetry('state.tmp', 'state.json', async () => {
      exhausted += 1;
      throw Object.assign(new Error('EBUSY: resource busy'), { code: 'EBUSY' });
    }, [1, 1]),
    /EBUSY/,
  );
  assert.equal(exhausted, 3, '退避次数用尽后抛出最后一次错误');
});
test('分页与过滤由存储层统一计算', async () => {
  const page = await videoStore.listVideoTasksPage({ page: 1, pageSize: 2 });
  assert.equal(page.tasks.length, 2);
  assert.equal(page.page, 1);
  assert.equal(page.totalPages, Math.ceil(page.total / 2));
  assert.ok(page.tasks.every((task) => task.status));

  const overflow = await videoStore.listVideoTasksPage({ page: 999, pageSize: 2 });
  assert.equal(overflow.page, overflow.totalPages, '页码越界时收敛到最后一页');

  const searched = await videoStore.listVideoTasksPage({ search: '并发-3' });
  assert.equal(searched.total, 1);
  assert.equal(searched.tasks[0].input.prompt, '并发-3');

  const canvasOnly = await videoStore.listVideoTasksPage({ source: 'canvas' });
  assert.equal(canvasOnly.total, 0, 'source 过滤仍然生效');
});

test('更新与删除保留 id，并支持取消/重试需要的字段', async () => {
  const created = await videoStore.createVideoTask(videoTask('待取消', 30));
  const cancelledAt = new Date().toISOString();
  const cancelled = await videoStore.updateVideoTask(created.task.id, { status: 'cancelled', cancelledAt, nextPollAt: undefined });
  assert.equal(cancelled.id, created.task.id);
  assert.equal(cancelled.status, 'cancelled');
  assert.equal(cancelled.cancelledAt, cancelledAt);
  assert.equal(await videoStore.updateActiveVideoTask(created.task.id, { status: 'running', error: undefined }), null);
  assert.equal((await videoStore.findVideoTask(created.task.id)).status, 'cancelled');

  const retried = await videoStore.createVideoTask(videoTask('重试', 31));
  const linked = await videoStore.updateVideoTask(retried.task.id, { retryOf: created.task.id });
  assert.equal(linked.retryOf, created.task.id);

  assert.equal(await videoStore.updateVideoTask('missing', { status: 'done' }), null);
  assert.equal(await videoStore.updateVideoTask(created.task.id, { id: 'hacked' }).then((task) => task.id), created.task.id, 'id 不能被 patch 覆盖');
  assert.equal((await videoStore.removeVideoTask(created.task.id)).id, created.task.id);
  assert.equal(await videoStore.removeVideoTask(created.task.id), null);
});

test('批量视频重试 claim 原子地限制状态、结果和并发请求', async () => {
  const failed = await videoStore.createVideoTask({ ...videoTask('明确失败', 40), status: 'failed' });
  assert.equal(await videoStore.updateActiveVideoTask(failed.task.id, { status: 'pending' }), null);
  const claimTime = Date.now();
  const claims = await Promise.all([
    videoStore.claimFailedVideoTaskRetry(failed.task.id, claimTime),
    videoStore.claimFailedVideoTaskRetry(failed.task.id, claimTime + 1),
  ]);

  assert.equal(claims.filter((claim) => claim.claimed).length, 1);
  assert.equal(claims.find((claim) => !claim.claimed).reason, 'already_claimed');
  const acceptedClaim = claims.find((claim) => claim.claimed);
  assert.equal(acceptedClaim.retryAttempt, 1);
  assert.equal(await videoStore.releaseFailedVideoTaskRetry(failed.task.id, acceptedClaim.claimedAt), true);

  const cancelled = await videoStore.createVideoTask({ ...videoTask('已取消', 44), status: 'cancelled' });
  const cancelledClaim = await videoStore.claimFailedVideoTaskRetry(cancelled.task.id, claimTime + 2);
  assert.equal(cancelledClaim.claimed, true, '无结果的已取消任务仍可显式重试');
  await videoStore.releaseFailedVideoTaskRetry(cancelled.task.id, cancelledClaim.claimedAt);

  const completed = await videoStore.createVideoTask({
    ...videoTask('已有结果', 41),
    status: 'failed',
  });
  await videoStore.updateVideoTask(completed.task.id, { remoteVideoUrls: ['https://media.example/result.mp4'] });
  assert.deepEqual(await videoStore.claimFailedVideoTaskRetry(completed.task.id), {
    claimed: false,
    reason: 'not_retryable',
  });

  const child = await videoStore.createVideoTask({
    ...videoTask('第一次重试失败', 42),
    status: 'failed',
    retryOf: failed.task.id,
  });
  assert.equal(child.task.retryOf, failed.task.id);
  const nextAttempt = await videoStore.claimFailedVideoTaskRetry(failed.task.id, claimTime + 3);
  assert.equal(nextAttempt.claimed, true);
  assert.equal(nextAttempt.retryAttempt, 2);
  await videoStore.releaseFailedVideoTaskRetry(failed.task.id, nextAttempt.claimedAt);

  const retrying = await videoStore.createVideoTask({
    ...videoTask('重试仍在进行', 43),
    status: 'running',
    retryOf: failed.task.id,
  });
  assert.equal(retrying.task.status, 'running');
  assert.deepEqual(await videoStore.claimFailedVideoTaskRetry(failed.task.id, claimTime + 4), {
    claimed: false,
    reason: 'retry_in_progress',
  });
});

test('高清任务沿用同一套存储，并额外维护 updatedAt', async () => {
  const created = await upscaleStore.createUpscaleTask({
    provider: 'tencent-ci',
    model: 'tencent-ci-super-resolution',
    scale: 2,
    sourceImageId: 'image-1',
    reference: '/api/storage/file?name=a.png',
    status: 'processing',
    idempotencyKey: 'upscale-1',
  });
  assert.equal(created.created, true);
  const updated = await upscaleStore.updateUpscaleTask(created.task.id, { status: 'failed', error: '上游超时' });
  assert.equal(updated.status, 'failed');
  assert.ok(Date.parse(updated.updatedAt) >= Date.parse(created.task.updatedAt), 'updatedAt 会自动刷新');
  assert.equal(updated.reference, '/api/storage/file?name=a.png', '原图引用要留着重试用');
  assert.equal(await upscaleStore.listUpscaleTasks(5).then((tasks) => tasks.length), 1);
});

const batchRetryableUpscaleTask = (id, overrides = {}) => ({
  provider: 'aliyun-viapi',
  model: 'aliyun-generative-super-resolution',
  scale: 2,
  sourceImageId: `image-${id}`,
  reference: `/stored/${id}.png`,
  status: 'failed',
  errorCode: 'INVALID_IMAGE',
  retryDisposition: 'explicit_rejection',
  idempotencyKey: `batch-upscale-${id}`,
  ...overrides,
});

test('批量超分重试 claim 原子限制明确拒绝任务并发', async () => {
  const parent = await upscaleStore.createUpscaleTask(batchRetryableUpscaleTask('claim'));
  const claimTime = Date.now();
  const claims = await Promise.all([
    upscaleStore.claimFailedUpscaleTaskRetry(parent.task.id, claimTime),
    upscaleStore.claimFailedUpscaleTaskRetry(parent.task.id, claimTime + 1),
  ]);

  assert.equal(claims.filter((claim) => claim.claimed).length, 1);
  assert.equal(claims.find((claim) => !claim.claimed).reason, 'already_claimed');
  const accepted = claims.find((claim) => claim.claimed);
  assert.equal(accepted.retryAttempt, 1);
  assert.equal(await upscaleStore.releaseFailedUpscaleTaskRetry(parent.task.id, accepted.claimedAt + 1), false, '旧 lease token 不能释放新 claim');
  assert.equal(await upscaleStore.releaseFailedUpscaleTaskRetry(parent.task.id, accepted.claimedAt), true);
});

test('批量超分重试拒绝状态不明、已取消、有远端任务号或已有结果的任务', async () => {
  const rejected = [
    ['upstream', { errorCode: 'UPSTREAM_ERROR', retryDisposition: 'unknown' }],
    ['timeout', { errorCode: 'TASK_TIMEOUT', retryDisposition: 'unknown' }],
    ['cancelled', { status: 'cancelled' }],
    ['provider-id', { providerTaskId: 'provider-task-1' }],
    ['local-output', { localImageUrl: '/stored/result.png' }],
    ['remote-output', { remoteImageUrl: 'https://provider.example/result.png' }],
    ['legacy', { retryDisposition: undefined }],
  ];

  for (const [id, overrides] of rejected) {
    const task = await upscaleStore.createUpscaleTask(batchRetryableUpscaleTask(id, overrides));
    assert.deepEqual(await upscaleStore.claimFailedUpscaleTaskRetry(task.task.id), {
      claimed: false,
      reason: 'not_retryable',
    }, id);
  }
});

test('不确定的子重试会阻止后续提交，明确拒绝的子重试会递增 attempt', async () => {
  const uncertainParent = await upscaleStore.createUpscaleTask(batchRetryableUpscaleTask('uncertain-parent'));
  await upscaleStore.createUpscaleTask(batchRetryableUpscaleTask('uncertain-child', {
    retryOf: uncertainParent.task.id,
    errorCode: 'UPSTREAM_ERROR',
    retryDisposition: 'unknown',
  }));
  assert.deepEqual(await upscaleStore.claimFailedUpscaleTaskRetry(uncertainParent.task.id), {
    claimed: false,
    reason: 'retry_in_progress',
  });

  const retryableParent = await upscaleStore.createUpscaleTask(batchRetryableUpscaleTask('retryable-parent'));
  await upscaleStore.createUpscaleTask(batchRetryableUpscaleTask('retryable-child', {
    retryOf: retryableParent.task.id,
  }));
  const next = await upscaleStore.claimFailedUpscaleTaskRetry(retryableParent.task.id);
  assert.equal(next.claimed, true);
  assert.equal(next.retryAttempt, 2);
  await upscaleStore.releaseFailedUpscaleTaskRetry(retryableParent.task.id, next.claimedAt);
});

test('task controls are exposed through Worker control boundary', async () => {
  const worker = (await import('./ts-require.mjs')).createTsRequire(process.cwd())('./apps/worker/task-control');
  assert.equal(typeof worker.cancelVideoTask, 'function');
  assert.equal(typeof worker.retryVideoTask, 'function');
  assert.equal(typeof worker.retryFailedVideoTask, 'function');
  assert.equal(typeof worker.cancelUpscaleTask, 'function');
  assert.equal(typeof worker.retryUpscaleTask, 'function');
  assert.equal(typeof worker.retryFailedUpscaleTask, 'function');
  assert.equal(typeof worker.removeVideoTask, 'function');
  assert.equal(typeof worker.removeUpscaleTask, 'function');
  assert.equal(new worker.TaskControlConflictError('busy').name, 'TaskControlConflictError');
});

test('高清放大的云端任务也写生成记录，成功/取消/失败都收尾', async () => {
  const service = await readFile(new URL('../lib/upscale-service.ts', import.meta.url), 'utf8');
  const store = await readFile(new URL('../lib/upscale-task-store.ts', import.meta.url), 'utf8');
  const route = await readFile(new URL('../app/api/upscale/route.ts', import.meta.url), 'utf8');

  assert.match(service, /import \{ finishGenerationLog, startGenerationLog, type GenerationLog \} from '\.\/generation-log';/);
  assert.match(service, /const logId = await startGenerationLog\(\{/, '云端任务要有开始记录');
  assert.match(service, /existing = await updateUpscaleTask\(existing\.id, \{ logId \}\) \|\| existing;/, '记录 id 要落在任务上');
  assert.match(service, /if \(!task\?\.logId\) return;/, '升级前遗留的旧任务不该补出只有结尾的孤儿记录');
  assert.match(service, /\{ status: 'success', imageCount: 1, imageUrls: \[outputUrl\]/, '成功要写回图片地址');
  assert.match(service, /errorCode: 'CANCELLED'/);
  assert.match(service, /errorCode: 'TASK_TIMEOUT'/);
  assert.match(store, /logId\?: string;/);
  assert.match(route, /logId: String\(body\.taskId \|\| ''\)\.trim\(\) \|\| undefined,/, '界面任务 id 要作为记录 id 传下去');
  assert.match(route, /prompt: promptForLog,/);
});

test('生成记录按 id 收尾：取消后只剩下一条已取消的记录', async () => {
  const { main: logs } = await buildLibModules([
    'lib/media-paths', 'lib/media-file-storage', 'lib/image-storage',
    'lib/repositories/server-workspace-repository', 'lib/workspace-format', 'lib/workspace-temps',
    'lib/generation-log', 'lib/task-result-projection',
    'lib/video-task-output', 'lib/video-task-store', 'lib/repositories/task-repository', 'lib/task-store',
  ], 'generation-log');
  const task = (await upscaleStore.createUpscaleTask({ provider: 'aliyun-viapi', model: 'aliyun-generative-super-resolution', scale: 2, sourceImageId: 'image-1', reference: '/tmp/source.png', status: 'processing', idempotencyKey: 'cancel-log-key' })).task;
  const logId = await logs.startGenerationLog({ mode: 'upscale', source: 'workspace', prompt: 'Upscale this image', modelName: '测试超分模型' }, task.id);
  const updated = await upscaleStore.updateUpscaleTask(task.id, { logId });
  assert.equal(updated.logId, task.id, '记录 id 要落在任务上，取消时才对得上');

  await logs.finishGenerationLog(logId, { status: 'error', durationMs: 12, error: '用户已取消', errorCode: 'CANCELLED' });
  const entries = (await logs.listGenerationLogs(50)).filter((entry) => entry.id === logId);
  assert.equal(entries.length, 1, '开始与收尾要合并成一条记录');
  assert.equal(entries[0].status, 'error');
  assert.equal(entries[0].errorCode, 'CANCELLED');
  assert.equal(entries[0].prompt, 'Upscale this image', '收尾不该丢掉开始时的提示词');
  assert.ok(entries[0].createdAt, '开始时间要保留');
});
test('视频卡片给出停止跟踪与重试入口，取消状态也有对应文案', async () => {
  const page = await readFile(new URL('../app/page.tsx', import.meta.url), 'utf8');
  const client = await readFile(new URL('../lib/video-task-client.ts', import.meta.url), 'utf8');
  const card = await readFile(new URL('../components/VideoRecordCard.tsx', import.meta.url), 'utf8');
  const studio = await readFile(new URL('../components/VideoStudio.tsx', import.meta.url), 'utf8');
  const styles = await readFile(new URL('../app/globals.css', import.meta.url), 'utf8');

  assert.match(client, /method: 'PATCH'/);
  assert.match(page, /onCancel: \(\)=>patchVideoTask\(task, 'cancel'\), onRetry: \(\)=>patchVideoTask\(task, 'retry'\)/);
  assert.match(page, /setVideoTasks\(\(old\)=>old\.map\(\(item\)=>item\.id === task\.id \? updatedTask : item\)\)/);
  assert.match(page, /先取消任务再删除/);

  assert.match(card, /const canCancel = status === 'pending' \|\| status === 'running';/);
  assert.match(card, /const canRetry = status === 'failed' \|\| status === 'cancelled';/);
  assert.match(card, /status === 'cancelled' \? '已取消'/);
  assert.match(card, /onCancel\?: \(\) => void \| Promise<void>;/);

  assert.match(studio, /status === 'cancelled' \? '已取消'/);
  assert.match(studio, /: status === 'cancelled' \? <>/);
  assert.match(studio, /\(status === 'pending' \|\| status === 'running'\) && <span className="video-task-scan"/);

  assert.match(styles, /\.creative-status-pill\.cancelled\{/);
  assert.match(styles, /\.creative-video-actions \.creative-video-cancel\{/);
  assert.match(styles, /\.creative-video-actions \.creative-video-retry\{/);
});

test('生图任务卡支持停止跟踪高清放大，取消与失败分开记账', async () => {
  const page = await readFile(new URL('../app/page.tsx', import.meta.url), 'utf8');
  const styles = await readFile(new URL('../app/globals.css', import.meta.url), 'utf8');

  assert.ok(page.includes("const UPSCALE_CANCELLED_MESSAGE = '高清任务已取消。';"));
  assert.ok(page.includes('async function cancelGenerateTask(task) {'));
  assert.ok(page.includes("if (task.mode !== 'upscale' || !task.upscaleTaskId) return notify('当前只有后台高清放大任务支持停止跟踪');"));
  assert.ok(page.includes("action: 'cancel'"), '取消请求要带 action');
  assert.ok(page.includes("if (lastData.status === 'cancelled') throw new Error(UPSCALE_CANCELLED_MESSAGE);"), '轮询遇到已取消要立刻退出');
  assert.ok(page.includes('const cancelled = message === UPSCALE_CANCELLED_MESSAGE;'));
  assert.ok(page.includes('...(cancelled ? { cancelled: true } : {})'));
  assert.ok(page.includes('if (!cancelled) registerGenerationFailure();'), '手动取消不该记成生成失败');
  assert.ok(page.includes('task.status === \'pending\' && task.mode === \'upscale\' && task.upscaleTaskId && /*#__PURE__*/ _jsx("button", {'));
  assert.ok(page.includes('className: "task-cancel-button",'));
  assert.ok(page.includes('onClick: ()=>void cancelGenerateTask(task),'));

  assert.match(styles, /\.task-cancel-button\{/);
  assert.match(styles, /\.task-cancel-button:hover\{/);
});
