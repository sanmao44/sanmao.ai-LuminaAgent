import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { setTimeout as wait } from 'node:timers/promises';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';
import { expireAgentRunLease } from './agent-run-restart-fixture.mjs';

const dataDir = await mkdtemp(path.join(os.tmpdir(), 'sanmao-image-recovery-'));
process.env.SANMAO_DATA_DIR = dataDir;
const storagePath = path.join(dataDir, 'images');
const load = createTsRequire(process.cwd());
const primary = load('./apps/api/agent-assistant-runs');
const { executeImageCapability } = load('./packages/tool-runtime/image-capability');
const { deliverSavedAgentImage, captureAgentImageDelivery } = load('./packages/tool-runtime/image-delivery-capability');
const { reviewImageArtifact, verifySavedAgentImage } = load('./lib/creative-review/image');
const { persistGenerationResult } = load('./lib/generation-persistence');
const { appendGenerationLog, finishGenerationLog, startGenerationLog } = load('./lib/generation-log');
const { canControlAssistantRun } = load('./lib/agent-client');
const owner = 'image-recovery-owner';
const fixture = await sharp({ create: { width: 100, height: 100, channels: 3, background: '#632581' } }).png().toBuffer();
const imageDigest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const artifactPath = (ref) => path.join(storagePath, new URL(ref, 'http://local.invalid').searchParams.get('name'));
const noModel = async () => assert.fail('image continuation must not re-enter the Agent/model');
const deliverImage = async (receipt, signal) => ({
  kind: 'json', body: await deliverSavedAgentImage(receipt, (input) => verifySavedAgentImage({ ...input, storagePath }), signal),
});
test.after(async () => { await rm(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });

function request(attachments = false) {
  return {
    body: { source: 'canvas', executionMode: 'agent-dock', messages: [{
      role: 'user', content: '请生成一张 16:9 咖啡海报。',
      ...(attachments ? { references: [{ kind: 'image', url: 'data:image/png;base64,ignored-after-save' }] } : {}),
    }] },
    signal: new AbortController().signal,
  };
}

async function until(read, runId, predicate) {
  let state;
  for (let i = 0; i < 200; i++) {
    state = await read(owner, runId);
    if (predicate(state)) return state;
    await wait(15);
  }
  assert.fail(`unexpected run state: ${JSON.stringify(state?.run)}`);
}

async function withSavedInterruptedRun(runId, verify) {
  let unblock;
  const blocked = new Promise((resolve) => { unblock = resolve; });
  let markInvocationFinished;
  const invocationFinished = new Promise((resolve) => { markInvocationFinished = resolve; });
  let submissions = 0;
  let captured;
  await primary.startAgentAssistantRun(request(true), runId, owner, async (_input, control) => {
    const callId = 'generate-fixture';
    const checkpoint = { toolName: 'image_generate', toolCallId: callId };
    await control.checkpoint({ checkpoint: { ...checkpoint, phase: 'before_tool', outcome: 'unknown', replay: 'manual' } });
    const imageModel = { provider: { name: 'Fixture' }, model: { id: 'fixture-image', rawId: 'fixture-image', displayName: 'Fixture Image' } };
    const state = { generated: [], batchItems: [], generations: [] };
    await executeImageCapability({
      state, call: { id: callId, function: { name: 'image_generate' } }, args: { prompt: 'coffee poster', aspectRatio: '16:9' }, results: [],
      ports: {
        requestController: { signal: control.signal }, imageToolsAllowed: true, skipCaption: true,
        isBareImageExecution: () => false, extractBatchPrompts: () => [], fallbackImagePrompt: 'coffee poster', latestRefs: [],
        trackedChatCompletion: noModel, agentRuntime: imageModel, requestedAgentImageModelId: 'auto',
        getRuntimeImageGenerationModel: async () => imageModel, getRuntimeImageModelForCapability: async () => null,
        appendGenerationLog, sourceForLog: 'canvas', taskContext: { taskId: runId }, startGenerationLog, referenceRecords: [],
        getRuntimeImageModelCandidates: () => [], editImage: noModel, generateImageWithReferences: noModel,
        generateImage: async () => { submissions++; return [{ url: `data:image/png;base64,${fixture.toString('base64')}` }]; },
        persistGenerationResult, reviewImageArtifact, imageDownloadAuth: () => undefined, finishGenerationLog,
        latestInstruction: '请生成一张 16:9 咖啡海报。', executionPublicState: { settings: { imageStoragePath: storagePath } },
        onSavedImageDelivery: (id, receipt) => { assert.equal(id, callId); captured = receipt; },
      },
    });
    assert.ok(captured, 'the result must include the actual reviewed image identity');
    await control.checkpoint({
      completedToolCall: true, savedImageDelivery: captured,
      checkpoint: { ...checkpoint, phase: 'after_tool', outcome: 'completed', replay: 'safe', outputDigest: captured.sha256 },
    });
    try {
      await blocked;
      return { kind: 'json', body: { ok: false, message: 'stale old execution must not overwrite the resumed result' } };
    } finally {
      markInvocationFinished();
    }
  });
  try {
    await until(primary.readAgentAssistantRun, runId, (state) => state?.run.checkpoint?.phase === 'after_tool');
    await expireAgentRunLease(dataDir, runId);
    const restarted = createTsRequire(process.cwd())('./apps/api/agent-assistant-runs');
    const interrupted = await restarted.readAgentAssistantRun(owner, runId);
    assert.equal(interrupted.run.state, 'interrupted');
    assert.equal(interrupted.run.resumeCapability, 'none', 'the original attachment request cannot be replayed');
    assert.equal(interrupted.run.recovery, 'safe_to_continue');
    assert.equal(interrupted.run.savedImageDeliveryAvailable, true);
    assert.equal(canControlAssistantRun(interrupted.run, 'resume_interrupted'), true);
    assert.equal(interrupted.run.checkpoint.outputDigest, captured.sha256);
    assert.equal(interrupted.result, undefined, 'there was no final response before the interruption');
    assert.equal(Object.hasOwn(interrupted.run, 'savedImageDelivery'), false, 'the private receipt is not returned in status');
    assert.equal(imageDigest(await readFile(artifactPath(captured.report.artifactRef))), captured.sha256);
    await verify(restarted, captured);
    assert.equal(submissions, 1);
  } finally {
    await primary.controlAgentAssistantRun(owner, runId, 'cancel');
    unblock();
    await invocationFinished;
    await new Promise((resolve) => setImmediate(resolve));
  }
}

test('a reviewed aspect-ratio repair resumes with the same file and log, not another provider call', async () => {
  const runId = 'saved-image-recovery-01';
  await withSavedInterruptedRun(runId, async (runs, receipt) => {
    const ref = receipt.report.artifactRef;
    const correction = receipt.report.capability.evidence.find((item) => item.dimension === 'aspect_ratio_correction');
    assert.equal(correction.status, 'pass');
    assert.match(correction.observed, /裁切 100×56 px/);
    const logPath = path.join(dataDir, 'generation-logs.jsonl');
    const logBefore = await readFile(logPath);
    assert.ok(JSON.parse(logBefore.toString().trim().split('\n').at(-1)).imageUrls.includes(ref));
    let verifierCalls = 0;
    const resume = await runs.resumeInterruptedAgentAssistantRun(owner, runId, noModel, async (...args) => {
      verifierCalls++;
      return deliverImage(...args);
    });
    assert.equal(resume.ok, true);
    const final = await until(runs.readAgentAssistantRun, runId, (state) => state?.run.state === 'succeeded');
    assert.equal(final.run.completedToolCalls, 1, 'restoring delivery is not a new generation');
    assert.equal(final.result.images[0].url, ref);
    assert.equal(final.result.generationTaskId, receipt.generationTaskId);
    assert.equal(final.result.images[0].creativeReview.safety.status, 'unknown');
    assert.match(final.result.message, /SHA-256 一致；本次续跑没有再调用模型/);
    assert.deepEqual(await readFile(logPath), logBefore, 'resuming delivery does not add a chargeable generation entry');
    assert.equal((await runs.resumeInterruptedAgentAssistantRun(owner, runId, noModel, deliverImage)).status, 409);
    assert.equal(verifierCalls, 1);
  });
});

test('a different owner is denied and a replaced file is not delivered or overwritten', async () => {
  const runId = 'saved-image-recovery-02';
  await withSavedInterruptedRun(runId, async (runs, receipt) => {
    assert.equal((await runs.resumeInterruptedAgentAssistantRun('wrong-owner', runId, noModel, deliverImage)).status, 404);
    const file = artifactPath(receipt.report.artifactRef);
    await writeFile(file, fixture);
    const before = await readdir(storagePath);
    const resume = await runs.resumeInterruptedAgentAssistantRun(owner, runId, noModel, deliverImage);
    assert.equal(resume.ok, true);
    const final = await until(runs.readAgentAssistantRun, runId, (state) => state?.run.state === 'failed');
    assert.equal(final.result.errorCode, 'saved_image_unverifiable');
    assert.deepEqual(final.result.images, []);
    assert.match(final.run.error, /未重新提交或覆盖任何图片/);
    assert.deepEqual(await readFile(file), fixture);
    assert.deepEqual(await readdir(storagePath), before);
  });
});

test('uncertain submission and safe-looking image checkpoint with no receipt both fail closed', async () => {
  for (const [phase, outputDigest] of [['before_tool'], ['after_tool', 'a'.repeat(64)], ['after_tool', 'not-a-sha256'], ['after_tool']]) {
    const runId = `saved-image-no-receipt-${phase}-${outputDigest || 'missing'}`;
    let unblock;
    const blocked = new Promise((resolve) => { unblock = resolve; });
    let markInvocationFinished;
    const invocationFinished = new Promise((resolve) => { markInvocationFinished = resolve; });
    const after = phase === 'after_tool';
    await primary.startAgentAssistantRun(request(), runId, owner, async (_input, control) => {
      try {
        await control.checkpoint({ completedToolCall: after, checkpoint: {
          toolName: 'image_generate', phase, outcome: after ? 'completed' : 'unknown', replay: after ? 'safe' : 'manual',
          ...(outputDigest ? { outputDigest } : {}),
        } });
        await blocked;
        return { kind: 'json', body: { ok: false } };
      } finally {
        markInvocationFinished();
      }
    });
    try {
      await until(primary.readAgentAssistantRun, runId, (state) => state?.run.checkpoint?.phase === phase);
      await expireAgentRunLease(dataDir, runId);
      const runs = createTsRequire(process.cwd())('./apps/api/agent-assistant-runs');
      const interrupted = await runs.readAgentAssistantRun(owner, runId);
      assert.equal(interrupted.run.recovery, 'needs_review');
      assert.equal(canControlAssistantRun(interrupted.run, 'resume_interrupted'), false);
      assert.equal((await runs.resumeInterruptedAgentAssistantRun(owner, runId, noModel, noModel)).status, 409);
    } finally {
      await primary.controlAgentAssistantRun(owner, runId, 'cancel');
      unblock();
      await invocationFinished;
      await new Promise((resolve) => setImmediate(resolve));
    }
  }
});

test('remote references and unresolved technical failures cannot become saved receipts', async () => {
  const report = await reviewImageArtifact({ artifactRef: 'https://outside.invalid/fake.png', storagePath });
  const input = { report, generationTaskId: 'fixture', modelId: 'id', modelName: 'model', providerName: 'provider' };
  assert.equal(captureAgentImageDelivery({ ...input, artifactRef: 'https://outside.invalid/fake.png' }), undefined);
  const local = '/api/storage/file?name=missing.png';
  assert.equal(captureAgentImageDelivery({ ...input, artifactRef: local, report: { ...report, artifactRef: local } }), undefined);
});
