#!/usr/bin/env node
/**
 * From the repository root, set SANMAO_QA_DIST_DIR=.next-agent-image-delivery-qa,
 * then run `npm run build` and `node scripts/smoke-agent-image-resume.mjs`.
 * Starts and kills only its own Next process; all work orders, storage and
 * provider responses are synthetic. Keeps its temporary evidence for review.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createWriteStream } from 'node:fs';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';

const cwd = process.cwd();
const dist = process.env.SANMAO_QA_DIST_DIR || '.next-agent-image-delivery-qa';
const buildId = (await readFile(join(cwd, dist, 'BUILD_ID'), 'utf8')).trim();
const fixture = await mkdtemp(join(tmpdir(), 'sanmao-image-delivery-qa-'));
const dataDir = join(fixture, 'data');
const imageDir = join(fixture, 'images');
const logPath = join(dataDir, 'generation-logs.jsonl');
const appLog = createWriteStream(join(fixture, 'next-start.log'));
const png = await sharp({ create: { width: 320, height: 320, channels: 3, background: '#976449' } }).png().toBuffer();
const localReviewQa = Boolean(process.env.SANMAO_CREATIVE_REVIEW_EMBEDDING_MODEL_DIR && process.env.SANMAO_CREATIVE_REVIEW_MODEL_DIR);
const square = async (color) => sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320"><rect width="320" height="320" fill="white"/><rect x="80" y="80" width="160" height="160" fill="' + color + '"/></svg>')).png().toBuffer();
const editSource = localReviewQa ? await square('red') : null;
const editOutput = localReviewQa ? await square('blue') : null;
const editBrief = '把红色方块改成蓝色方块。';
const promptOnly = '我只要用于生图的咖啡馆海报提示词，不要生图。';
const brief = '请现在生成一张 16:9 的咖啡馆活动海报，只交付图片。';
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const received = [];
const held = [];
const mockErrors = [];
const textElement = (text) => ({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] });
function send(response, data, status = 200) {
  response.writeHead(status, { 'Content-Type': 'application/json' });
  response.end(JSON.stringify(data));
}
const provider = createServer(async (request, response) => {
  try {
    assert.equal(request.method, 'POST');
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    received.push(request.url);
    if (request.url === '/images/generations') {
      assert.equal(body.n, 1);
      held.push(() => send(response, { data: [{ b64_json: png.toString('base64') }] }));
    } else if (request.url === '/images/edits') {
      assert.ok(localReviewQa, 'edit endpoint is only used for the explicit local-review QA');
      assert.ok(JSON.stringify(body).includes(editSource.toString('base64')), 'provider must receive the reference pixels');
      send(response, { data: [{ b64_json: editOutput.toString('base64') }] });
    } else {
      assert.equal(request.url, '/responses');
      const incoming = JSON.stringify(body.input);
      let output;
      if (body.tools?.some((tool) => tool.name === 'image_edit') && incoming.includes(editBrief)) {
        output = [{ type: 'function_call', id: 'fc_edit_loopback', call_id: 'call_edit_loopback', name: 'image_edit', arguments: JSON.stringify({ prompt: editBrief, aspectRatio: '1:1', count: 1 }) }];
      } else if (body.tools?.some((tool) => tool.name === 'image_generate')) {
        output = [{ type: 'function_call', id: 'fc_generate_loopback', call_id: 'call_generate_loopback', name: 'image_generate', arguments: JSON.stringify({ prompt: 'coffee shop event poster', aspectRatio: '16:9', count: 1 }) }];
      } else if (incoming.includes('只判断当前用户的请求模式')) {
        const textOnly = incoming.includes('不要生图');
        output = [textElement(JSON.stringify({ mode: 'execute', deliverable: textOnly ? 'TEXT' : 'IMAGE', operation: textOnly ? 'answer' : incoming.includes(editBrief) ? 'edit' : 'generate', toolExecutionRequired: !textOnly, requiredCapabilities: textOnly ? [] : ['image-generation'], requestedScope: { target: 'canvas' }, constraints: [], acceptanceCriteria: textOnly ? [] : ['16:9'], budgetProfile: 'balanced', ambiguities: [], confidence: 'high', reason: 'fixture' }))];
      } else {
        output = [textElement('咖啡馆活动，暖色窗光，简洁的海报布局。')];
      }
      const payload = { object: 'response', model: 'deepseek-flash', status: 'completed', output, usage: { input_tokens: 11, output_tokens: 9, total_tokens: 20 } };
      if (body.stream) {
        response.writeHead(200, { 'Content-Type': 'text/event-stream' });
        response.end(`data: ${JSON.stringify({ type: 'response.completed', response: payload })}\n\n`);
      } else send(response, payload);
    }
  } catch (error) {
    mockErrors.push(error.message);
    if (!response.headersSent) send(response, { error: 'fixture mismatch' }, 500);
    else response.end();
  }
});
provider.listen(0, '127.0.0.1');
await once(provider, 'listening');
const providerUrl = `http://127.0.0.1:${provider.address().port}`;
const reservation = createServer();
reservation.listen(0, '127.0.0.1');
await once(reservation, 'listening');
const port = reservation.address().port;
await new Promise((resolve) => reservation.close(resolve));
const origin = `http://127.0.0.1:${port}`;
const guard = join(fixture, 'loopback-only.mjs');
await writeFile(guard, `const realFetch = globalThis.fetch; globalThis.fetch = (input, options) => {
  const url = new URL(typeof input === 'string' ? input : input.url || input.href);
  if (url.origin !== ${JSON.stringify(providerUrl)}) throw new Error('QA blocked all non-fixture outbound fetch');
  return realFetch(input, { ...options, redirect: 'error' });
};`);
function startApp() {
  const child = spawn(process.execPath, ['--import', pathToFileURL(guard).href, join(cwd, 'node_modules', 'next', 'dist', 'bin', 'next'), 'start', '-H', '127.0.0.1', '-p', String(port)], {
    cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env,
      SANMAO_QA_DIST_DIR: dist, SANMAO_DATA_DIR: dataDir, SANMAO_PROVIDER_CONFIG_DIR: join(fixture, 'config'),
      SANMAO_MEDIA_ROOT: join(fixture, 'media'), SANMAO_IMAGE_STORAGE_PATH: imageDir, SANMAO_MEDIA_LIBRARY_COPY: '0',
      SANMAO_ADMIN_PASSWORD: '', SANMAO_NETWORK_MODE: 'local', NEXT_TELEMETRY_DISABLED: '1', NO_PROXY: '127.0.0.1,localhost',
    },
  });
  child.stdout.pipe(appLog, { end: false });
  child.stderr.pipe(appLog, { end: false });
  return { child, done: once(child, 'exit') };
}
async function http(path, body, status = 200, method = body ? 'POST' : 'GET', extraHeaders = {}) {
  const response = await fetch(origin + path, { method, ...(body ? { body: JSON.stringify(body) } : {}),
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...extraHeaders }, signal: AbortSignal.timeout(10_000),
  });
  const data = await response.json();
  assert.equal(response.status, status, `${method} ${path}: ${data.error || data.run?.state || '-'}`);
  return data;
}
async function poll(fn, predicate, label, timeout = 20_000) {
  let value;
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    value = await fn();
    if (predicate(value)) return value;
    await wait(75);
  }
  assert.fail(`${label}; last state=${JSON.stringify(value?.run || value)} mock_errors=${JSON.stringify(mockErrors)}`);
}
const runPath = (id) => `/api/agent/runs/${id}/execution`;
const imageCount = () => received.filter((url) => url === '/images/generations').length;
const ready = () => poll(async () => { try { return await http('/api/state'); } catch (e) { if (!(e instanceof TypeError)) throw e; return null; } }, Boolean, 'Next server did not become ready');
function mediaRecord(log, runId) {
  const events = log.toString().trim().split('\n').map((line) => JSON.parse(line));
  const start = events.find((row) => row.taskId === runId && row.taskKind === 'media');
  assert.ok(start, 'media receipt must be linked to the run');
  return Object.assign({}, ...events.filter(({ id }) => id === start.id));
}
const localFile = (ref) => join(imageDir, new URL(ref, origin).searchParams.get('name'));
let { child, done } = startApp();
try {
  assert.equal((await ready()).providers.length, 0, 'must not load user providers');
  const chat = await http('/api/providers', { platform: 'deepseek', name: 'Loopback Chat', baseUrl: providerUrl, responsesPath: providerUrl + '/responses', apiKey: 'local-fixture' });
  const media = await http('/api/providers', { platform: 'custom', name: 'Loopback Image', baseUrl: providerUrl, imageGenerationPath: providerUrl + '/images/generations', imageEditPath: providerUrl + '/images/edits', apiKey: 'local-fixture' });
  assert.equal(chat.state.providers.find(({ id }) => id === chat.id)?.responsesPath, providerUrl + '/responses');
  assert.equal(media.state.providers.find(({ id }) => id === media.id)?.imageGenerationPath, providerUrl + '/images/generations');
  const { model } = await http(`/api/providers/${chat.id}/models`, { rawId: 'deepseek-flash', kind: 'chat', displayName: 'Fixture Chat' });
  const { model: image } = await http(`/api/providers/${media.id}/models`, { rawId: 'gpt-image-1', kind: 'image', displayName: 'Fixture Image' });
  await http(`/api/models/${model.id}`, { published: true, enabled: true }, 200, 'PATCH');
  await http(`/api/models/${image.id}`, { published: true, enabled: true }, 200, 'PATCH');
  console.log(`BUILD_ID=${buildId} DATA_PROFILE=isolated PROVIDERS=loopback`);

  const base = { source: 'canvas', executionMode: 'agent-dock', model: model.id, imageModelId: image.id, webMode: 'off' };
  const input = (runId, intentText) => ({ ...base, runId, intentText, messages: [{ role: 'user', content: intentText }] });
  const noImage = await http('/api/agent', input('image-delivery-prompt-only', promptOnly));
  assert.equal(imageCount(), 0);
  assert.equal(noImage.images?.length || 0, 0);
  assert.match(noImage.message || '', /暖色窗光/u);
  console.log('PROMPT_ONLY_HTTP=200 image_provider_calls=0 images=0 text_delivered=true');

  if (localReviewQa) {
    const editId = 'image-local-review-three-layers';
    const references = [{ kind: 'image', url: 'data:image/png;base64,' + editSource.toString('base64'), mimeType: 'image/png' }];
    const beforeEdit = received.length;
    await http('/api/agent', { ...base, runId: editId, intentText: editBrief, managedRun: true,
      canvasTarget: { nodeIds: ['fixture-square'], kind: 'image', operation: 'edit' }, references,
      messages: [{ role: 'user', content: editBrief, references }] }, 202);
    const delivered = await poll(() => http(runPath(editId)), (value) => ['succeeded', 'failed'].includes(value.run.state), 'local review did not settle', 90_000);
    assert.equal(delivered.run.state, 'succeeded');
    assert.equal(delivered.result.images.length, 1);
    const output = delivered.result.images[0];
    const report = output.creativeReview;
    assert.ok(report, 'Canvas result must retain the complete review');
    const evidence = (name) => report.capability.evidence.find((item) => item.dimension === name);
    const fileBytes = await readFile(localFile(output.url));
    assert.equal(digest(fileBytes), digest(editOutput));
    assert.equal(evidence('artifact_sha256').observed, digest(fileBytes));
    assert.equal(evidence('review_reference_sha256').observed, digest(editSource));
    for (const name of ['reference_subject_similarity', 'reference_layout_similarity']) {
      assert.equal(typeof evidence(name)?.observed, 'number', 'real local embeddings must be measured');
      assert.equal(evidence(name).status, 'unknown', 'uncalibrated embeddings cannot pass or fail acceptance');
    }
    assert.equal(evidence('reference_face_consistency').status, 'unknown');
    assert.equal(report.safety.status, 'unknown');
    const visual = evidence('brief_visual_compliance');
    assert.ok(visual.criterion && visual.observed && visual.reason);
    assert.match(visual.location, /第 1 帧.*第 2 帧/u);
    assert.doesNotMatch(visual.reason, /没有找到固定版本|加载、画面读取或视觉推理失败/u);
    const editLog = mediaRecord(await readFile(logPath), editId);
    assert.deepEqual(editLog.creativeReview[0], report, 'durable report must describe the delivered bytes');
    assert.equal(received.slice(beforeEdit).filter((url) => url === '/images/edits').length, 1);
    assert.equal(received.slice(beforeEdit).filter((url) => url === '/images/generations').length, 0);
    console.log('LOCAL_IMAGE_REVIEW=' + JSON.stringify({ image_edit_calls: 1, image_generate_calls: 0, artifact_sha256: digest(fileBytes), reference_sha256: digest(editSource), safety: report.safety.status, evidence: report.capability.evidence }));
  }

  async function startHeldImage(runId, shouldComplete) {
    const before = imageCount();
    await http('/api/agent', { ...input(runId, brief), managedRun: true }, 202);
    await poll(() => held.length === 1, Boolean, 'provider never received image request');
    assert.equal(imageCount() - before, 1);
    const status = await http(runPath(runId));
    assert.equal(status.run.checkpoint.phase, 'before_tool');
    assert.equal(status.run.checkpoint.replay, 'manual');
    if (!shouldComplete) return status;
    const pausing = await http(runPath(runId), { action: 'pause' });
    assert.equal(pausing.run.state, 'pausing');
    held.shift()();
    const paused = await poll(() => http(runPath(runId)), (value) => value.run.state === 'paused', 'image did not reach paused checkpoint');
    assert.equal(paused.run.checkpoint.phase, 'after_tool');
    assert.equal(paused.run.checkpoint.replay, 'safe');
    assert.equal(paused.run.completedToolCalls, 1);
    assert.equal(paused.result, undefined);
    return paused;
  }

  const happyId = 'image-delivery-restart-happy';
  const tamperId = 'image-delivery-restart-tamper';
  const uncertainId = 'image-delivery-restart-no-receipt';
  const paused = await startHeldImage(happyId, true);
  const tamperPaused = await startHeldImage(tamperId, true);
  assert.equal(paused.run.checkpoint.outputDigest, tamperPaused.run.checkpoint.outputDigest, 'same fixture/ratio must produce the same pixels');
  await startHeldImage(uncertainId, false);
  const before = received.length;
  const firstPid = child.pid;
  assert.equal(child.kill('SIGKILL'), true);
  const [exitCode, exitSignal] = await Promise.race([done, wait(6_000, null, { ref: false }).then(() => { throw new Error('Owned QA server did not stop'); })]);
  assert.ok(exitCode !== null || exitSignal);
  const log = await readFile(logPath);
  const expected = mediaRecord(log, happyId);
  const tamper = mediaRecord(log, tamperId);
  const expectedRef = expected.imageUrls[0];
  const correctedBytes = await readFile(localFile(expectedRef));
  assert.equal(digest(correctedBytes), paused.run.checkpoint.outputDigest);
  const { width, height } = await sharp(correctedBytes).metadata();
  assert.deepEqual([width, height], [320, 180]);
  const report = expected.creativeReview[0];
  const crop = report.capability.evidence.find((entry) => entry.dimension === 'aspect_ratio_correction');
  assert.equal(crop.status, 'pass');
  const originalRef = crop.observed.split(' → ')[0];
  assert.deepEqual(await readFile(localFile(originalRef)), png);
  assert.equal(report.safety.status, 'unknown');
  await writeFile(localFile(tamper.imageUrls[0]), png);
  ({ child, done } = startApp());
  await ready();
  assert.notEqual(child.pid, firstPid);
  console.log(`OWNED_QA_PROCESS_KILLED=true RESTARTED=true pids=${firstPid}->${child.pid} before_kill_image_provider_calls=${imageCount()}`);
  console.log(`RATIO initial=320x320 delivered=${width}x${height} source_unchanged=true repeated_digest_match=true sha256=${digest(correctedBytes)}`);

  const read = await http(runPath(happyId));
  assert.equal(read.run.state, 'interrupted');
  assert.equal(read.run.recovery, 'safe_to_continue');
  assert.equal(read.run.savedImageDeliveryAvailable, true);
  await http(runPath(happyId), { action: 'resume_interrupted' }, 404, 'POST', { Cookie: 'fixture-other-session=1' });
  assert.deepEqual(await http(runPath(happyId)), read, 'a foreign session must not advance the owned run');
  assert.deepEqual(await readFile(localFile(expectedRef)), correctedBytes);
  console.log('OWNER_ISOLATION resume_http=404 task_unchanged=true file_unchanged=true');
  const resumed = await http(runPath(happyId), { action: 'resume_interrupted' }, 202);
  assert.equal(resumed.run.state, 'running');
  const final = await poll(() => http(runPath(happyId)), (value) => value.run.state !== 'running', 'image not delivered on resume');
  assert.equal(final.run.state, 'succeeded');
  assert.equal(final.run.completedToolCalls, 1);
  assert.equal(final.result.images[0].url, expectedRef);
  assert.equal(final.result.generationTaskId, expected.id);
  assert.deepEqual(final.result.images[0].creativeReview, report);
  const download = await fetch(origin + expectedRef, { signal: AbortSignal.timeout(10_000) });
  assert.equal(download.status, 200);
  assert.deepEqual(Buffer.from(await download.arrayBuffer()), correctedBytes);
  await http(runPath(happyId), { action: 'resume_interrupted' }, 409);
  console.log(`SAVED_IMAGE resume_http=202 status=succeeded download_http=200 same_ref=true same_log=true completed_tools=${final.run.completedToolCalls} safety=unknown repeat_http=409`);

  const uncertain = await http(runPath(uncertainId));
  assert.equal(uncertain.run.checkpoint.phase, 'before_tool');
  assert.equal(uncertain.run.recovery, 'needs_review');
  assert.equal(uncertain.result, undefined);
  await http(runPath(uncertainId), { action: 'resume_interrupted' }, 409);
  console.log('UNCONFIRMED replay=manual recovery=needs_review resume_http=409');
  await http(runPath(tamperId), { action: 'resume_interrupted' }, 202);
  const rejected = await poll(() => http(runPath(tamperId)), (value) => value.run.state !== 'running', 'tamper case did not settle');
  assert.equal(rejected.run.state, 'failed');
  assert.equal(rejected.result.errorCode, 'saved_image_unverifiable');
  assert.deepEqual(rejected.result.images, []);
  assert.deepEqual(await readFile(localFile(tamper.imageUrls[0])), png);
  assert.deepEqual(await readFile(logPath), log);
  assert.equal(received.length - before, 0);
  assert.deepEqual(mockErrors, []);
  console.log('REPLACED_ARTIFACT status=failed error_code=saved_image_unverifiable images=0 file_unchanged=true');
  console.log('RESTART_DELTAS provider_calls=0 generation_log_writes=0 QA_RESULT=PASS');
} finally {
  console.log('OWNED_NEXT_EXIT_BEFORE_CLEANUP=' + JSON.stringify({ exitCode: child.exitCode, signalCode: child.signalCode }));
  if (child.exitCode === null && child.signalCode === null) child.kill();
  await Promise.race([done, wait(3_000, null, { ref: false })]);
  provider.closeAllConnections();
  await new Promise((resolve) => provider.close(resolve));
  appLog.end();
  console.log('NEXT_LOG=' + join(fixture, 'next-start.log'));
}
