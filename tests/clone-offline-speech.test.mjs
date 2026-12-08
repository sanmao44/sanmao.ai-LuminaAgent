import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { writeFile } from 'node:fs/promises';
import test from 'node:test';
import { createTsRequire } from './ts-require.mjs';

const offline = createTsRequire(process.cwd())('./lib/clone/offline-speech');

const ON_WINDOWS = process.platform === 'win32';
const ON_MAC = process.platform === 'darwin';

function isUnavailableWindowsSpeech(error) {
  return /SYSTEM_SPEECH_UNAVAILABLE|系统上未安装语音|没有当前安全设置可用的语音|no voice|security settings/i.test(String(error));
}

async function synthesizeForWindowsTest(t, text, options) {
  try {
    return await offline.synthesizeOfflineSpeech(text, options);
  } catch (error) {
    if (ON_WINDOWS && isUnavailableWindowsSpeech(error)) {
      t.skip(`当前 Windows 安全上下文不能实际使用 System.Speech：${String(error).replace(/\s+/g, ' ').slice(0, 160)}`);
      return null;
    }
    throw error;
  }
}

test('本机离线配音按平台开关，Windows / macOS 之外直接拒绝', async () => {
  // Windows 走 System.Speech、macOS 走 say + afconvert，两条路都不装依赖、不花钱。
  assert.equal(offline.offlineSpeechSupported(), ON_WINDOWS || ON_MAC);
  assert.equal(offline.OFFLINE_SPEECH_LABEL, '本机离线配音');
  if (!ON_WINDOWS && !ON_MAC) await assert.rejects(() => offline.synthesizeOfflineSpeech('你好'), /只支持 Windows 与 macOS/);
});

test('macOS converts synthesized speech to WAV and falls back after an unknown voice', async () => {
  const commands = [];
  const text = '本机配音回退测试';
  const wav = Buffer.from('RIFF....WAVE');
  const load = createTsRequire(process.cwd(), {
    'node:child_process': { spawn(command, args) {
      commands.push([command, args]);
      const child = new EventEmitter();
      child.stderr = new EventEmitter();
      child.stderr.setEncoding = () => {};
      void Promise.resolve().then(async () => {
        if (command === 'say' && args[0] === '-v') {
          child.stderr.emit('data', 'Samantha    en_US    # Hello\nTingting    zh_CN    # 你好');
        }
        if (command === 'afconvert') await writeFile(args.at(-1), wav);
        child.emit('close', args.includes('unknown-voice') ? 1 : 0);
      }).catch((error) => child.emit('error', error));
      return child;
    } },
  });
  const speech = load('./lib/clone/offline-speech');
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  let pending;
  try {
    Object.defineProperty(process, 'platform', { ...platform, value: 'darwin' });
    pending = speech.synthesizeOfflineSpeech(text, { voice: 'unknown-voice' });
  } finally {
    Object.defineProperty(process, 'platform', platform);
  }
  const audio = await pending;
  assert.deepEqual(audio, { buffer: wav, contentType: 'audio/wav', voice: 'Tingting' });
  assert.deepEqual(commands.map(([name]) => name), ['say', 'say', 'say', 'afconvert']);
  const [, firstArgs] = commands[0];
  const [, fallbackArgs] = commands[2];
  assert.deepEqual(firstArgs.slice(2), ['--data-format=LEI16@22050', '-v', 'unknown-voice', '--', text]);
  assert.deepEqual(fallbackArgs.slice(2), ['--data-format=LEI16@22050', '-v', 'Tingting', '--', text]);
  assert.deepEqual(commands[3][1].slice(0, -1), ['-f', 'WAVE', '-d', 'LEI16@22050', fallbackArgs[1]]);
});

test('空文本不会去启动系统语音合成', async () => {
  await assert.rejects(() => offline.synthesizeOfflineSpeech('   '), /配音文本为空/);
  await assert.rejects(() => offline.synthesizeOfflineSpeech(undefined), /配音文本为空/);
});

test('Windows 上真的合成出能探测时长的 wav', { skip: !ON_WINDOWS }, async (t) => {
  const audio = await synthesizeForWindowsTest(t, '今天带你看一家超好吃的火锅店，毛肚和锅底必点。');
  if (!audio) return;
  assert.equal(audio.contentType, 'audio/wav');
  assert.equal(audio.buffer.subarray(0, 4).toString('latin1'), 'RIFF');
  assert.equal(audio.buffer.subarray(8, 12).toString('latin1'), 'WAVE');
  assert.ok(audio.buffer.length > 10_000, 'wav 太小：' + audio.buffer.length);
});

test('填了系统里没有的 OpenAI 风格音色名时不报错，自动退回中文音色', { skip: !ON_WINDOWS }, async (t) => {
  const audio = await synthesizeForWindowsTest(t, '回退测试', { voice: 'alloy' });
  if (!audio) return;
  assert.equal(audio.contentType, 'audio/wav');
  assert.ok(audio.buffer.length > 1_000);
  // 关键：不能静默留在英文默认音色上，否则中文等于没念。要报出实际用的中文音色。
  assert.match(String(audio.voice || ''), /Huihui|Kangkang|Yaoyao|Chinese|Tingting|Meijia/i);
});
