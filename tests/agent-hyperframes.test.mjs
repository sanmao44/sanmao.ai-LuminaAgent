import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const layer = { x: 10, y: 10, width: 70, height: 45, color: '#338899', kind: 'rect', motion: { type: 'rise', delay: 0, seconds: 1 } };
const draft = { treatment: 'paper', scenes: [{ seconds: 4, background: ['#002244', '#554455'], line: 'Fixture narration.', layers: [layer] }] };
const turn = { kind: 'composition', instruction: 'QA', output: 'qa.mp4', aspect: '9:16', seconds: 4, sceneCount: 1, speech: 'en', subtitles: true };
const load = createTsRequire(process.cwd(), {
  '@/apps/api/agent-composition': { createAgentRuntimeObserver: () => ({ emit() {} }) },
  '@/lib/tools/command': { projectCommandTool: {} },
});
const { prepareHyperframesComposition, prepareHyperframesApproval, approvedHyperframesExecutor } = load('./apps/api/agent-local-command');
const { createApproval, readApproval } = load('./lib/agent/approval');
const { hyperframesCheckReceipt, hyperframesRenderProgress } = load('./lib/agent/hyperframes-check-receipt');
const { readCommandSteps } = load('./lib/agent/command-step-history');
const { hyperframesPreviewHtml } = load('./lib/agent/hyperframes-preview');
const { bindHyperframesComposition, validateVideoComposition } = load('./lib/agent/hyperframes-validation');
const { hyperframesCompositionHtml } = load('./lib/agent/hyperframes-composition');

function prepare(compose, options = {}) {
  return prepareHyperframesComposition({
    turn, recovery: null, skillsEnabled: true, signal: new AbortController().signal, compose,
    skills: { readSkill: () => null, recordSkillUsage() {} }, resolveSkillId: () => '', onProgress() {}, ...options,
  });
}

async function useTempData(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'sanmao-hyperframes-test-'));
  const old = process.env.SANMAO_DATA_DIR;
  process.env.SANMAO_DATA_DIR = dir;
  t.after(async () => {
    if (old === undefined) delete process.env.SANMAO_DATA_DIR;
    else process.env.SANMAO_DATA_DIR = old;
    await rm(dir, { recursive: true, force: true });
  });
}

test('countdown composition binds requested 1080p/30fps and safely renders neon text sequences', () => {
  const values = ['10', '9', '8', '7', '6', '5', '4', '3', '2', '1', '0'];
  const turn = {kind: 'composition', instruction: 'countdown', output: 'countdown.mp4', aspect: '16:9', seconds: 10, sceneCount: 1, resolution: '1080p', fps: 30, speech: 'none', subtitles: false };
  const scene = { seconds: 10, background: ['#09051f', '#101a38'], layers: [{ x: 25, y: 25, width: 50, height: 50, color: '#00f5ff', kind: 'text', text: '10', size: 18, glow: 10, sequence: { values, seconds: 10 } }] };
  const bound = bindHyperframesComposition(turn, { treatment: 'flat', scenes: [scene] });
  assert.ok(bound.request);
  assert.equal(bound.request.resolution, '1080p');
  assert.equal(bound.request.fps, 30);
  const html = hyperframesCompositionHtml(bound.request.composition, new Map(), bound.request.resolution);
  assert.match(html, /data-width="1920" data-height="1080"/);
  assert.match(html, /filter:drop-shadow/);
  assert.equal((html.match(/tl\.call\(/g) || []).length, 11);
  assert.match(html, /textContent="0"/);
  assert.equal(validateVideoComposition({ ...bound.request.composition, scenes: [{ ...scene, layers: [{ x: 25, y: 25, width: 50, height: 50, color: '#00f5ff', kind: 'rect', sequence: { values, seconds: 10 } }] }] }).error?.includes('文字序列'), true);
  assert.equal(validateVideoComposition({ ...bound.request.composition, scenes: [{ ...scene, layers: [{ ...scene.layers[0], sequence: { values, seconds: 11 } }] }] }).error?.includes('不能超过场景时长'), true);
  const hostile = hyperframesCompositionHtml({ ...bound.request.composition, scenes: [{ ...scene, layers: [{ ...scene.layers[0], sequence: { values: ['10', '</script><script>alert(1)</script>'], seconds: 10 } }] }] }, new Map(), '1080p');
  assert.match(hostile, /\\u003c\/script\\u003e/);
  assert.doesNotMatch(hostile, /textContent="<\/script><script>alert/);
});

test('one invalid JSON draft is corrected and the explicit output requirements are bound server-side', async (t) => {
  await useTempData(t);
  const progress = [];
  let calls = 0;
  const result = await prepare(async (messages) => {
    if (++calls === 1) return { content: '{"draft":"private text"', finishReason: 'length' };
    assert.match(messages.at(-1).content, /模型输出未写完/);
    assert.doesNotMatch(messages.at(-1).content, /private text/);
    return { content: '```json\n' + JSON.stringify({ ...draft, aspect: '1:1', subtitles: false, speech: 'none' }) + '\n```' };
  }, { onProgress: (message) => progress.push(message) });
  assert.equal(calls, 2);
  assert.match(progress.at(-1), /修正场景/);
  assert.equal(result.body.needsApproval, true);
  assert.deepEqual(result.body.files, []);
  const pending = readApproval(result.body.approval.id).pending[0];
  assert.deepEqual(pending.hyperframes.composition, { ...draft, aspect: '9:16', speech: 'en', subtitles: true });
});

test('invalid drafts stop after one repair with a first-party reason, not the model payload', async () => {
  let calls = 0;
  const result = await prepare(async () => {
    calls++;
    return { content: JSON.stringify({ ...draft, scenes: [{ ...draft.scenes[0], seconds: 3, 'PRIVATE_SCENE_FIELD': 'private body' }] }) };
  });
  assert.equal(calls, 2);
  assert.equal(result.status, 422);
  assert.match(result.publicError, /渲染未启动。模型两次未生成有效场景/);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_SCENE_FIELD|private body|approval/);
});

test('a provider failure during repair is not another scene validation error or a retry', async () => {
  for (const [failure, status, message] of [
    [{ providerFailureKind: 'http' }, 502, /修正场景时模型请求失败/],
    [{ providerFailureKind: 'timeout', providerPossiblyAccepted: true }, 504, /修正场景时未收到可核验的模型结果/],
  ]) {
    let calls = 0;
    const result = await prepare(async () => {
      if (++calls === 1) return { content: 'invalid' };
      throw Object.assign(new Error('private upstream body'), failure);
    });
    assert.equal(calls, 2);
    assert.equal(result.status, status);
    assert.match(result.publicError, message);
    assert.doesNotMatch(JSON.stringify(result), /private upstream body/);
  }
});

test('cancellation during composition does not repair or create an approval', async () => {
  const controller = new AbortController();
  let calls = 0;
  await assert.rejects(prepare(async () => {
    calls++;
    controller.abort();
    return { content: JSON.stringify(draft) };
  }, { signal: controller.signal }), { name: 'AbortError' });
  assert.equal(calls, 1);
});

test('approved rendering claims once, keeps partial delivery, and has its own bounded timeout', async (t) => {
  await useTempData(t);
  const { resumeAgentRun, RESUME_TIMEOUT_MS } = load('./lib/agent/resume');
  const request = { project: 'demo', output: 'qa.mp4' };
  const file = { name: 'index.html', mimeType: 'text/html', size: 12, downloadUrl: '/qa', artifactId: '70ac6090-adfa-4a16-b142-cfe54433567b' };
  const timeouts = [];
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, 'timeout', (ms) => { timeouts.push(ms); return timeout(ms); });
  let calls = 0;
  const executeHyperframes = approvedHyperframesExecutor(async (input, options) => {
    calls++;
    assert.deepEqual(input, request);
    assert.equal(options.signal.aborted, false);
    return { ok: false, error: '渲染 MP4 失败。', files: [file] };
  });
  const rejectId = prepareHyperframesApproval(request).body.approval.id;
  const reject = await resumeAgentRun({ id: rejectId, action: 'reject', executeHyperframes });
  assert.equal(reject.body.rejected, true);
  assert.equal(calls, 0);
  assert.equal((await resumeAgentRun({ id: rejectId, action: 'approve', executeHyperframes })).status, 404);

  const id = prepareHyperframesApproval(request).body.approval.id;
  const results = await Promise.all(['approve', 'approve'].map((action) => resumeAgentRun({ id, action, executeHyperframes })));
  assert.equal(calls, 1);
  assert.deepEqual(results.map((entry) => entry.status).sort(), [200, 404]);
  const body = results.find((entry) => entry.status === 200).body;
  assert.equal(body.ok, false);
  assert.match(body.message, /已保留通过校验的 HTML/);
  assert.deepEqual(body.files, [file]);
  assert.equal(timeouts.length, 2);
  assert.deepEqual(timeouts, [390_000, 390_000]);

  const ordinary = createApproval({ model: '', provider: '', messages: [], assistant: { content: null, tool_calls: [] }, pending: [], executed: [], gating: {} });
  assert.equal((await resumeAgentRun({ id: ordinary.id, action: 'reject', executeHyperframes })).body.rejected, true);
  assert.equal(timeouts.at(-1), RESUME_TIMEOUT_MS);
});

const lint = { errorCount: 0, warningCount: 1, findings: [{ text: 'private content' }] };
const check = { ok: true, browserSkipped: false, lint, runtime: lint, layout: lint, motion: lint, contrast: lint, craft: lint, audio: lint };
test('validation and progress publish only observed counters and never treat skipped or missing checks as a pass', () => {
  assert.match(hyperframesCheckReceipt(JSON.stringify(check), 'check').summary, /浏览器校验已运行/);
  assert.doesNotMatch(hyperframesCheckReceipt(JSON.stringify(check), 'check').summary, /private content/);
  assert.equal(hyperframesCheckReceipt(JSON.stringify({ ...check, browserSkipped: true }), 'check').ok, false);
  assert.equal(hyperframesCheckReceipt(JSON.stringify({ ...check, runtime: { ...lint, errorCount: 1 } }), 'check').ok, false);
  assert.equal(hyperframesCheckReceipt(JSON.stringify({ ...check, runtime: undefined }), 'check'), null);
  assert.equal(hyperframesRenderProgress('@hf-progress {"pct":37,"text":"private content"}\n@hf-progress {"pct":-1}\n@hf-progress {"pct":'), '渲染进度：37%');
  assert.equal(hyperframesRenderProgress('Narration said 99%'), '');
});

test('render failure preserves the verified HTML and a skipped browser check prevents render', async (t) => {
  const old = process.env.HYPERFRAMES_BROWSER_PATH;
  process.env.HYPERFRAMES_BROWSER_PATH = process.execPath;
  t.after(() => {
    if (old === undefined) delete process.env.HYPERFRAMES_BROWSER_PATH;
    else process.env.HYPERFRAMES_BROWSER_PATH = old;
  });
  const entry = '<html><head></head><body><script src="https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js"></script></body></html>';
  const commands = [];
  const receipts = [];
  const saves = [];
  let browserSkipped = true;
  const { runHyperframes } = createTsRequire(process.cwd(), {
    '@/lib/store': { getPublicState: () => assert.fail('MP4 should not be saved') },
    '@/lib/video-storage': { persistVideoBuffer: () => assert.fail('MP4 should not be saved') },
    '@/lib/artifacts/storage': { artifactStore: { save: async (input) => {
      saves.push(input);
      return { id: '70ac6090-adfa-4a16-b142-cfe54433567b', name: input.name, size: input.data.length, downloadUrl: '/qa' };
    } } },
    [path.resolve('lib/agent/local-command-process')]: { runLocalCommand: async (options) => {
      const [command, project] = options.display.args;
      commands.push(command);
      if (command === 'init') {
        const directory = path.join(options.directory, project);
        await mkdir(directory);
        await writeFile(path.join(directory, 'index.html'), entry);
      }
      const stdout = command === 'lint' ? JSON.stringify({ ...lint, ok: true }) : command === 'check'
        ? JSON.stringify({ ...check, browserSkipped }) : 'private content';
      return { ...options.display, id: options.id, label: options.label, directory: options.directory, stdout, stderr: 'private body',
        state: command === 'render' ? 'failed' : 'succeeded', exitCode: command === 'render' ? 1 : 0, durationMs: 1, outputTruncated: false };
    } },
  })('./lib/agent/hyperframes');
  const execute = () => runHyperframes({ project: 'demo', output: 'qa.mp4' }, {
    callId: 'fixture', onStep: (step) => receipts.push(step),
  });
  assert.equal((await execute()).ok, false);
  assert.deepEqual(commands.splice(0), ['init', 'lint', 'check']);
  assert.equal(saves.length, 0);
  assert.equal(receipts.at(-1).state, 'failed');
  assert.equal(receipts.at(-1).exitCode, 0);
  assert.match(receipts.at(-1).stdout, /浏览器校验未运行/);

  browserSkipped = false;
  const partial = await execute();
  assert.equal(partial.ok, false);
  assert.deepEqual(commands, ['init', 'lint', 'check', 'render']);
  assert.equal(partial.files?.length, 1);
  assert.equal(partial.files[0].mimeType, 'text/html');
  assert.equal(saves.length, 1);
  const savedSteps = readCommandSteps(receipts.filter((step) => step.id.endsWith(':preview') && step.state === 'succeeded'));
  assert.equal(savedSteps[0].kind, 'file');
  assert.equal(savedSteps[0].exitCode, null);
  assert.doesNotMatch(JSON.stringify(receipts), /private (?:content|body)/);
});

test('a missing render browser is prepared automatically before HyperFrames starts', async (t) => {
  const old = process.env.HYPERFRAMES_BROWSER_PATH;
  process.env.HYPERFRAMES_BROWSER_PATH = path.join(tmpdir(), 'sanmao-browser-not-installed');
  t.after(() => { if (old === undefined) delete process.env.HYPERFRAMES_BROWSER_PATH; else process.env.HYPERFRAMES_BROWSER_PATH = old; });
  let prepared = 0;
  const receipts = [];
  const commands = [];
  const { runHyperframes } = createTsRequire(process.cwd(), {
    '@/lib/store': { getPublicState: () => ({ settings: { videoStoragePath: '' } }) },
    '@/lib/video-storage': { persistVideoBuffer: async () => ({ bytes: 1, url: '/unused.mp4' }) },
    '@/lib/artifacts/storage': { artifactStore: { save: async (input) => ({ id: '70ac6090-adfa-4a16-b142-cfe54433567b', name: input.name, size: input.data.length, downloadUrl: '/preview' }) } },
    [path.resolve('lib/agent/hyperframes-browser')]: { ensureHyperframesBrowser: async ({ onProgress }) => { prepared += 1; onProgress?.(); return process.execPath; } },
    [path.resolve('lib/agent/local-command-process')]: { runLocalCommand: async (options) => {
      const command = options.display.args[0];
      commands.push(command);
      if (command === 'init') {
        const directory = path.join(options.directory, options.display.args[1]);
        await mkdir(directory, { recursive: true });
        await writeFile(path.join(directory, 'index.html'), '<html><head></head><body><script src="https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js"></script></body></html>');
      }
      const stdout = command === 'lint' ? JSON.stringify({ ...lint, ok: true }) : command === 'check' ? JSON.stringify(check) : '';
      return { id: options.id, label: options.label, directory: options.directory, stdout, stderr: '',
        state: command === 'render' ? 'failed' : 'succeeded', exitCode: command === 'render' ? 1 : 0, durationMs: 1, outputTruncated: false };
    } },
  })('./lib/agent/hyperframes');
  const result = await runHyperframes({ project: 'demo', output: 'qa.mp4' }, {
    callId: 'auto-browser', onStep: (step) => receipts.push(step),
  });
  assert.equal(prepared, 1);
  assert.deepEqual(commands, ['init', 'lint', 'check', 'render'], result.error);
  assert.equal(receipts[0].id, 'auto-browser:browser-setup');
  assert.equal(receipts[0].state, 'running');
  assert.ok(receipts.some((step) => step.id === 'auto-browser:browser-setup' && step.state === 'succeeded'));
  assert.equal(result.ok, false);
  assert.equal(result.files?.[0].mimeType, 'text/html');
});

test('render invokes the requested CLI FPS and refuses an MP4 whose probe rate is wrong', async (t) => {
  await useTempData(t);
  const old = process.env.HYPERFRAMES_BROWSER_PATH;
  process.env.HYPERFRAMES_BROWSER_PATH = process.execPath;
  t.after(() => { if (old === undefined) delete process.env.HYPERFRAMES_BROWSER_PATH; else process.env.HYPERFRAMES_BROWSER_PATH = old; });
  const renderArgs = [];
  const savedMp4 = [];
  let observedFps = 25;
  const { runHyperframes } = createTsRequire(process.cwd(), {
    '@/lib/store': { getPublicState: () => ({ settings: { videoStoragePath: '' } }) },
    '@/lib/video-storage': { persistVideoBuffer: async (data) => { savedMp4.push(data.length); return { bytes: data.length, url: '/countdown.mp4' }; } },
    '@/lib/artifacts/storage': { artifactStore: { save: async (input) => ({ id: '70ac6090-adfa-4a16-b142-cfe54433567b', name: input.name, size: input.data.length, downloadUrl: '/preview' }) } },
    [path.resolve('lib/agent/local-command-process')]: { runLocalCommand: async (options) => {
      const args = options.display.args; const command = args[0]; let stdout = '';
      if (command === 'init') { const dir = path.join(options.directory, args[1]); await mkdir(dir); await writeFile(path.join(dir, 'index.html'), '<html><script src="https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js"></script></html>'); }
      if (command === 'render') { renderArgs.push(args); await writeFile(path.join(options.directory, args[2]), 'fake-mp4'); }
      if (command === 'lint') stdout = JSON.stringify({ ...lint, ok: true });
      if (command === 'check') stdout = JSON.stringify(check);
      if (options.display.executable === 'ffprobe') stdout = JSON.stringify({ streams: [{ codec_type: 'video', codec_name: 'h264', width: 1920, height: 1080, avg_frame_rate: observedFps + '/1' }], format: { duration: '10', format_name: 'mov,mp4,m4a' } });
      return { ...options.display, id: options.id, label: options.label, directory: options.directory, stdout, stderr: '', state: 'succeeded', exitCode: 0, durationMs: 1, outputTruncated: false };
    } },
  })('./lib/agent/hyperframes');
  const composition = { aspect: '16:9', treatment: 'flat', subtitles: false, speech: 'none', scenes: [{ seconds: 10, background: ['#09051f', '#101a38'], layers: [{ x: 25, y: 25, width: 50, height: 50, color: '#00f5ff', kind: 'text', text: '10', sequence: { values: ['10', '9', '8', '7', '6', '5', '4', '3', '2', '1', '0'], seconds: 10 } }] }] };
  const input = { project: 'countdown', output: 'countdown.mp4', resolution: '1080p', fps: 30, composition };
  const run = () => runHyperframes(input, { callId: 'fps-fixture', onStep() {} });
  const mismatch = await run();
  assert.equal(mismatch.ok, false);
  assert.match(mismatch.error, /展开步骤/);
  assert.equal(savedMp4.length, 0);
  observedFps = 30;
  const accepted = await run();
  assert.equal(accepted.ok, true);
  assert.equal(savedMp4.length, 1);
  assert.ok(renderArgs.every((args) => args.includes('--fps') && args.includes('30')));
});

test('downloaded HTML packages known local narration and runtime, with external resources disabled', () => {
  const entry = '<html><head></head><body><audio src="voice-1.wav"></audio><script src="./gsap.min.js"></script></body></html>';
  const result = hyperframesPreviewHtml(entry, 'window.gsap={};', 'window.__playerReady=true;', new Map([['voice-1.wav', Buffer.from('fake wav')]]));
  assert.match(result, /Content-Security-Policy[^>]*default-src 'none'/);
  assert.match(result, /<script>window.__playerReady=true;<\/script>/);
  assert.match(result, /src="data:audio\/wav;base64,ZmFrZSB3YXY="/);
  assert.doesNotMatch(result, /src="(?:\.\/gsap.min.js|voice-1.wav)"/);
  assert.throws(() => hyperframesPreviewHtml(entry, '', '', new Map()), /Missing local narration/);
});
