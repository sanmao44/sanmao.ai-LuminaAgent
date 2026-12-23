import assert from 'node:assert/strict';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const load = createTsRequire(process.cwd());
const sound = load('./lib/task-result-sound');
const audio = load('./lib/task-result-audio');
const sources = load('./lib/task-result-sources');

test('task result statuses normalize success and failure across task families', () => {
  assert.equal(sound.taskResultOutcome({ status: 'success' }), 'success');
  assert.equal(sound.taskResultOutcome({ status: 'succeeded' }), 'success');
  assert.equal(sound.taskResultOutcome({ status: 'done' }), 'success');
  assert.equal(sound.taskResultOutcome({ stage: 'completed' }), 'success');
  assert.equal(sound.taskResultOutcome({ status: '', stage: 'finished' }), 'success');
  assert.equal(sound.taskResultOutcome({ status: 'error' }), 'failure');
  assert.equal(sound.taskResultOutcome({ status: 'failed' }), 'failure');
  assert.equal(sound.taskResultOutcome({ stage: 'rejected' }), 'failure');
  assert.equal(sound.taskResultOutcome({ status: 'running' }), null);
  assert.equal(sound.taskResultOutcome({ status: 'cancelled' }), null);
  assert.equal(sound.taskResultOutcome({ status: 'failed', cancelled: true }), null);
  assert.equal(sound.taskResultOutcome({ status: 'failed', errorCode: 'GENERATION_CANCELLED' }), null);
  assert.equal(sound.taskResultOutcome({ status: 'failed', errorCode: 'ABORT_ERR' }), null);
  assert.equal(sound.taskResultOutcome({ status: 'error', errorCode: 'AGENT_CANCELLED', error: '本轮 Agent 已停止。' }), null);
  assert.equal(sound.taskResultOutcome({ status: 'error', error: '任务已取消，已停止等待服务商返回' }), null);
  assert.equal(sound.taskResultOutcome({ status: 'running', stage: 'completed' }), 'success');
  assert.equal(sound.taskResultOutcome({ status: 'running', stage: 'failed', error: 'provider failed' }), 'failure');
  assert.equal(sound.taskResultOutcome({ status: 'failed', errorCode: 'CANCEL_REQUEST_FAILED' }), 'failure');
  assert.equal(sound.taskResultOutcome({ status: 'error', errorCode: 'CANCELLED' }), null);
  assert.equal(sound.taskResultOutcome({ status: 'ready' }), null);
});

test('task result snapshots only announce newly terminal outcomes', () => {
  const previous = sound.taskResultOutcomes([
    { id: 'done-1', status: 'success' },
    { id: 'failed-1', status: 'error' },
  ]);
  const current = sound.taskResultOutcomes([
    { id: 'done-1', status: 'success' },
    { id: 'failed-1', status: 'error' },
    { id: 'new-1', status: 'done' },
    { id: 'new-2', status: 'failed' },
  ]);

  assert.deepEqual(sound.changedTaskResultOutcomes(previous, current), [
    { id: 'new-1', outcome: 'success' },
    { id: 'new-2', outcome: 'failure' },
  ]);
});

test('announcement deduplication permits a different result or attempt but never replays the same result', () => {
  const announced = new Set();
  assert.equal(sound.shouldAnnounceTaskResult(announced, 'task-1', 'success'), true);
  assert.equal(sound.shouldAnnounceTaskResult(announced, 'task-1', 'success'), false);
  assert.equal(sound.shouldAnnounceTaskResult(announced, 'task-1', 'failure'), true);
  assert.equal(sound.shouldAnnounceTaskResult(announced, 'task-1', 'success'), false);
  assert.equal(sound.shouldAnnounceTaskResult(announced, 'task-1:retry', 'failure'), true);
  assert.equal(sound.shouldAnnounceTaskResult(announced, '', 'success'), false);
});

test('task result observer ignores old history, prefers terminal states and deduplicates sources', () => {
  const heard = [];
  const observe = sound.createTaskResultObserver((source, id, outcome) => heard.push({ source, id, outcome }));
  const initial = [
    { id: 'completed', status: 'running' },
    { id: 'cancelled', status: 'queued' },
    { id: 'failed', status: 'running' },
  ];
  observe('generation', initial, initial);
  observe('generation', [
    { id: 'completed', status: 'running', stage: 'completed' },
    { id: 'cancelled', status: 'error', errorCode: 'GENERATION_CANCELLED' },
    { id: 'failed', status: 'running', stage: 'failed', error: 'upstream failure' },
  ]);
  observe('video', [
    { taskId: 'completed', status: 'done' },
    { id: 'failed', status: 'failed' },
  ], initial);
  assert.deepEqual(heard, [
    { source: 'generation', id: 'completed', outcome: 'success' },
    { source: 'generation', id: 'failed', outcome: 'failure' },
  ]);
});

test('task-result polling isolates slow sources and skips hidden refreshes', async () => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  let intervalCallback;
  let cleared = false;
  let visibilityListener;
  let slowCalls = 0;
  let readyCalls = 0;
  let finishSlow;
  globalThis.window = {
    setInterval(callback) { intervalCallback = callback; return 1; },
    clearInterval(id) { cleared = id === 1; },
  };
  globalThis.document = {
    visibilityState: 'visible',
    addEventListener(event, listener) { if (event === 'visibilitychange') visibilityListener = listener; },
    removeEventListener(event, listener) { if (event === 'visibilitychange' && listener === visibilityListener) visibilityListener = null; },
  };
  try {
    const stop = sources.watchTaskResultSources([
      () => { slowCalls += 1; return new Promise((resolve) => { finishSlow = resolve; }); },
      async () => { readyCalls += 1; },
    ], 5000);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(slowCalls, 1);
    assert.equal(readyCalls, 1);
    intervalCallback();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(slowCalls, 1);
    assert.equal(readyCalls, 2);
    document.visibilityState = 'hidden';
    intervalCallback();
    visibilityListener();
    assert.equal(readyCalls, 2);
    stop();
    assert.equal(cleared, true);
    assert.equal(visibilityListener, null);
    finishSlow();
  } finally {
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else delete globalThis.window;
    if (previousDocument) Object.defineProperty(globalThis, 'document', previousDocument);
    else delete globalThis.document;
  }
});
test('local generation result reader tolerates malformed storage and stays server-safe', () => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  globalThis.window = {
    localStorage: {
      getItem() {
        return JSON.stringify([
          { id: 'local-success', status: 'success' },
          null,
          'damaged',
          { taskId: 'local-failure', stage: 'failed' },
        ]);
      },
    },
  };
  try {
    assert.deepEqual(sources.readLocalGenerateTaskResults(), [
      { id: 'local-success', status: 'success' },
      { taskId: 'local-failure', stage: 'failed' },
    ]);
  } finally {
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else delete globalThis.window;
  }
});
test('task results share a brief tone per burst across tabs, deduplicate results, and respect preview and mute', async () => {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const tones = [];
  let now = 0;
  const stored = new Map();
  let context;
  let resume;
  const resumed = new Promise((resolve) => { resume = resolve; });
  class FakeAudioContext {
    constructor() { context = this; }
    state = 'suspended';
    currentTime = 0;
    destination = {};
    async resume() { await resumed; this.state = 'running'; }
    createOscillator() {
      const tone = { type: '', frequency: null, startedAt: null, stoppedAt: null };
      tones.push(tone);
      return {
        set type(value) { tone.type = value; },
        frequency: { setValueAtTime(value) { tone.frequency = value; } },
        connect() {},
        start(at) { tone.startedAt = at; },
        stop(at) { tone.stoppedAt = at; },
      };
    }
    createGain() {
      return {
        gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
        connect() {},
      };
    }
  }
  globalThis.window = {
    AudioContext: FakeAudioContext,
    localStorage: { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) },
  };
  try {
    audio.setTaskResultSoundEnabled(true);
    const player = audio.createTaskResultSoundPlayer(() => now);
    player.play('success', 'task-1');
    player.play('success', 'task-1');
    player.play('failure', 'task-2');
    assert.equal(tones.length, 0);
    resume();
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(tones, [{ type: 'sine', frequency: 720, startedAt: 0, stoppedAt: 0.18 }]);
    now = 10_000;
    player.play('failure', 'another-projection');
    assert.equal(tones.length, 1);
    now = 12_000;
    player.play('success', 'task-1');
    assert.equal(tones.length, 1);
    player.play('failure', 'task-3');
    assert.deepEqual(tones[1], { type: 'sine', frequency: 400, startedAt: 0, stoppedAt: 0.18 });
    player.preview();
    assert.equal(tones[2].frequency, 720);
    audio.setTaskResultSoundEnabled(false);
    now += 15_000;
    player.play('success', 'task-4');
    player.preview();
    assert.equal(context.state, 'running');
    assert.equal(tones.length, 3);
    audio.setTaskResultSoundEnabled(true);
    now += 60_000;
    player.play('success', 'task-1');
    assert.equal(tones.length, 3);
    const reopened = audio.createTaskResultSoundPlayer(() => now);
    reopened.play('success', 'task-1');
    reopened.play('success', 'new-task');
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(tones.length, 4);
    const anotherTab = audio.createTaskResultSoundPlayer(() => now);
    anotherTab.play('failure', 'burst-task');
    anotherTab.play('failure');
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(tones.length, 4, 'automatic sounds share the cooldown even with another task id or no id');
    anotherTab.preview();
    assert.equal(tones[4].frequency, 720, 'manual preview bypasses the cooldown');
    now += 12_000;
    anotherTab.play('failure', 'burst-task');
    assert.equal(tones.length, 5, 'a suppressed result does not replay later');
    anotherTab.play('failure', 'after-burst');
    assert.deepEqual(tones[5], { type: 'sine', frequency: 400, startedAt: 0, stoppedAt: 0.18 });
  } finally {
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow);
    else delete globalThis.window;
  }
});
