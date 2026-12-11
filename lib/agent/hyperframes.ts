import { existsSync, readFileSync } from 'node:fs';
import { copyFile, lstat, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { HYPERFRAMES_VERSION, type AgentCommandFile, type AgentCommandStep, type HyperframesPort } from '@/packages/contracts/local-command';
import { isHyperframesRequest } from './hyperframes-validation';
import { artifactStore } from '@/lib/artifacts/storage';
import { persistVideoBuffer } from '@/lib/video-storage';
import { getPublicState } from '@/lib/store';
import { OFFLINE_SPEECH_WINDOWS_SCRIPT } from '@/lib/clone/offline-speech';
import { videoDimensionsFor, type VideoComposition, type VideoFrameRate, type VideoResolution } from '@/packages/contracts/video-composition';
import { hyperframesCompositionHtml, type VideoNarration } from './hyperframes-composition';
import { runLocalCommand } from './local-command-process';
import { commandStepPreview } from './command-step-preview';
import { hyperframesCheckReceipt, hyperframesRenderProgress } from './hyperframes-check-receipt';
import { hyperframesPreviewHtml } from './hyperframes-preview';

const GSAP_URL = 'https://cdn.jsdelivr.net/npm/gsap@3.15.0/dist/gsap.min.js';
const MAX_VIDEO_BYTES = 64 * 1024 * 1024;
// Managed Windows renderer shipped for the pinned HyperFrames CLI version.
const CHROME_VERSION = '158.0.8127.88';

function browserExecutable() {
  const configured = process.env.HYPERFRAMES_BROWSER_PATH;
  if (configured) return path.isAbsolute(configured) && existsSync(configured) ? configured : undefined;
  if (process.platform === 'win32') {
    const platform = process.arch === 'ia32' ? 'win32' : 'win64';
    const managedChrome = path.join(os.homedir(), '.cache', 'hyperframes', 'chrome', 'chrome-headless-shell',
      `${platform}-${CHROME_VERSION}`, `chrome-headless-shell-${platform}`, 'chrome-headless-shell.exe');
    if (existsSync(managedChrome)) return managedChrome;
  }
  const candidates = process.platform === 'win32'
    ? [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean)
      .flatMap((base) => ['Microsoft/Edge/Application/msedge.exe', 'Google/Chrome/Application/chrome.exe'].map((name) => path.join(base!, name)))
    : ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge'];
  return candidates.find(existsSync);
}

function localPrograms() {
  const modules = path.join(process.cwd(), 'node_modules');
  const hyperframes = path.join(modules, 'hyperframes');
  const manifest = JSON.parse(readFileSync(path.join(hyperframes, 'package.json'), 'utf8')) as { version?: string };
  if (manifest.version !== HYPERFRAMES_VERSION) return null;
  const bin = path.join(hyperframes, 'bin', 'hyperframes.mjs');
  const suffix = process.platform === 'win32' ? '.exe' : '';
  const ffmpeg = path.join(modules, 'ffmpeg-static', `ffmpeg${suffix}`);
  const ffprobe = path.join(modules, 'ffprobe-static', 'bin', process.platform, process.arch, `ffprobe${suffix}`);
  const gsap = path.join(hyperframes, 'dist', 'vendor', 'npm', 'gsap@3.15.0', 'dist', 'gsap.min.js');
  const runtime = path.join(hyperframes, 'dist', 'hyperframe.runtime.iife.js');
  return [bin, ffmpeg, ffprobe, gsap, runtime].every(existsSync) ? { bin, ffmpeg, ffprobe, gsap, runtime } : null;
}

function commandEnvironment(work: string, browser: string, ffmpeg: string, ffprobe: string): NodeJS.ProcessEnv {
  // Do not pass SANMAO keys, proxy credentials, Node preload flags, or user browser state.
  const env: NodeJS.ProcessEnv = { NODE_ENV: 'production' };
  for (const name of ['SystemRoot', 'WINDIR', 'ComSpec', 'LANG', 'LC_ALL']) {
    if (process.env[name]) env[name] = process.env[name];
  }
  const systemPath = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32') : '/usr/bin:/bin';
  return {
    ...env,
    PATH: [path.dirname(process.execPath), path.dirname(ffmpeg), path.dirname(ffprobe), systemPath].join(path.delimiter),
    HOME: work, USERPROFILE: work, APPDATA: work, LOCALAPPDATA: work, XDG_CACHE_HOME: work, XDG_CONFIG_HOME: work,
    TEMP: work, TMP: work, TMPDIR: work, CI: '1', NO_COLOR: '1', DO_NOT_TRACK: '1',
    HYPERFRAMES_NO_TELEMETRY: '1', HYPERFRAMES_BROWSER_PATH: browser,
    HYPERFRAMES_FFMPEG_PATH: ffmpeg, HYPERFRAMES_FFPROBE_PATH: ffprobe,
    ...(process.platform === 'win32' ? { PRODUCER_ENABLE_STREAMING_ENCODE: 'false' } : {}),
  };
}

function verifiedVideo(text: string, composition?: VideoComposition, resolution: VideoResolution = '720p', fps: VideoFrameRate = 30) {
  try {
    const meta = JSON.parse(text) as { streams?: Array<{ codec_name?: string; codec_type?: string; width?: number; height?: number; avg_frame_rate?: string; r_frame_rate?: string }>; format?: { duration?: string; format_name?: string } };
    const video = meta.streams?.find((stream) => stream.codec_type === 'video');
    const duration = Number(meta.format?.duration);
    if (!video || video.codec_name !== 'h264' || !Number.isSafeInteger(video.width) || Number(video.width) <= 0
      || !Number.isSafeInteger(video.height) || Number(video.height) <= 0
      || !meta.format?.format_name?.split(',').includes('mp4') || !Number.isFinite(duration) || duration <= 0) return null;
    const rate = (video.avg_frame_rate || video.r_frame_rate || '').split('/').map(Number);
    const actualFps = rate.length === 2 && rate[1] > 0 ? rate[0] / rate[1] : Number.NaN;
    if (!Number.isFinite(actualFps) || Math.abs(actualFps - fps) > 0.01) return null;
    const audio = Boolean(meta.streams?.some((stream) => stream.codec_type === 'audio'));
    if (composition) {
      const [width, height] = videoDimensionsFor(composition.aspect, resolution);
      const seconds = composition.scenes.reduce((sum, scene) => sum + scene.seconds, 0);
      if (video.width !== width || video.height !== height || Math.abs(duration - seconds) > 0.12
        || (composition.speech !== 'none' && !audio)) return null;
    }
    return `H.264 MP4 · ${video.width} × ${video.height} · ${actualFps} fps · ${duration.toFixed(2)} 秒 · ${audio ? '有音轨' : '无音轨'}`;
  } catch { return null; }
}

export const runHyperframes: HyperframesPort = async (input, options) => {
  if (!isHyperframesRequest(input)) return { ok: false, error: '本地渲染请求无效。请使用有效的场景和 MP4 文件名。' };
  const composition = input.composition;
  const needsVoice = composition && composition.speech !== 'none';
  if (needsVoice && process.platform !== 'win32') return { ok: false, error: '此渲染器的本机配音当前仅支持 Windows。' };
  let programs;
  try { programs = localPrograms(); } catch { programs = null; }
  if (!programs) return { ok: false, error: '本机 HyperFrames 或 FFmpeg / FFprobe 依赖不完整。请用 SANMAO 启动器修复依赖后重试。' };
  const browser = browserExecutable();
  if (!browser) return { ok: false, error: '未找到可用的渲染浏览器。请在平台目录运行 npx --no-install hyperframes browser ensure，或检查 HYPERFRAMES_BROWSER_PATH 后重试。' };
  let work: string | undefined;
  let cleanupConfirmed = true;
  const files: AgentCommandFile[] = [];
  let phase = '准备本地项目';
  const incomplete = (error: string) => ({ ok: false as const, error, ...(files.length ? { files } : {}) });
  try {
    options.signal?.throwIfAborted();
    work = await realpath(await mkdtemp(path.join(os.tmpdir(), 'sanmao-hyperframes-')));
    const projectDir = path.join(work, input.project);
    const env = commandEnvironment(work, browser, programs.ffmpeg, programs.ffprobe);
    const step = async (key: string, label: string, command: string, argv: readonly string[], directory: string, timeoutMs: number) => {
      phase = label;
      const cli = command === 'hyperframes';
      const voice = key.startsWith('voice-');
      const publicStep = (status: AgentCommandStep) => {
        const verification = key === 'lint' || key === 'check';
        const report = verification && status.state !== 'running' ? hyperframesCheckReceipt(status.stdout, key) : null;
        const probe = key === 'verify' && status.state === 'succeeded' ? verifiedVideo(status.stdout, composition, input.resolution ?? '720p', input.fps ?? 30) : null;
        const invalidReceipt = status.state === 'succeeded' && (verification ? report?.ok !== true : key === 'verify' && !probe);
        return commandStepPreview({ ...status, ...(invalidReceipt ? { state: 'failed', error: key === 'verify'
          ? 'FFprobe 未确认符合要求的 H.264 MP4、画幅、时长或音轨。' : '未确认完整校验通过。' } : {}),
          stdout: report?.summary || probe || (key === 'render' ? hyperframesRenderProgress(status.stdout) : ''), stderr: '',
          outputTruncated: status.outputTruncated || Boolean(status.stderr || status.stdout),
        });
      };
      const result = await runLocalCommand({
        id: `${options.callId}:${key}`, label, directory, env, timeoutMs, signal: options.signal,
        executable: cli ? process.execPath : command,
        args: cli ? [programs.bin, ...argv] : argv,
        display: { executable: cli ? `hyperframes@${HYPERFRAMES_VERSION}` : voice ? 'powershell.exe' : 'ffprobe', args: argv },
        onProgress: (progress) => options.onStep(publicStep(progress)),
      });
      if (result.state === 'unknown') cleanupConfirmed = false;
      const receipt = publicStep(result);
      options.onStep(receipt);
      return { ...result, state: receipt.state };
    };
    const fileStep = async <T>(key: string, label: string, name: string, run: () => Promise<T>) => {
      options.signal?.throwIfAborted();
      phase = label;
      const started = Date.now();
      const receipt: AgentCommandStep = { kind: 'file', id: `${options.callId}:${key}`, label, executable: '本地文件', args: [name],
        directory: projectDir, state: 'running', exitCode: null, durationMs: 0, stdout: '', stderr: '', outputTruncated: false };
      options.onStep(receipt);
      try {
        const result = await run();
        options.onStep({ ...receipt, state: 'succeeded', durationMs: Date.now() - started });
        return result;
      } catch (error) {
        options.onStep({ ...receipt, state: options.signal?.aborted ? 'cancelled' : 'failed', durationMs: Date.now() - started });
        throw error;
      }
    };
    const deadlineExpired = () => options.signal?.aborted && options.signal.reason?.name === 'TimeoutError';
    const failure = (label: string, state: string) => incomplete(
      state === 'cancelled' ? deadlineExpired() ? `${label}中达到本次渲染总时限，已终止进程。` : `已取消${label}。`
        : state === 'timed_out' ? `${label}超时，已终止进程。`
          : state === 'unknown' ? `${label}的进程退出情况待核对。`
            : `${label}失败，请展开步骤查看执行回执。`);
    const init = await step('init', '初始化项目', 'hyperframes', ['init', input.project, '--example', 'blank', '--non-interactive', '--skip-skills'], work, 20_000);
    if (init.state !== 'succeeded') return failure('初始化项目', init.state);

    // The pinned blank template references a CDN. Localize its bundled copy so
    // the rendering result does not depend on a network request inside Chrome.
    const entry = path.join(projectDir, 'index.html');
    const entryInfo = await lstat(entry);
    if (!entryInfo.isFile() || entryInfo.size > 256 * 1024 || await realpath(projectDir) !== projectDir) {
      return { ok: false, error: '项目初始化产物不符合内置模板预期。' };
    }
    options.signal?.throwIfAborted();
    await copyFile(programs.gsap, path.join(projectDir, 'gsap.min.js'));
    const narration = new Map<number, VideoNarration>();
    if (composition) {
      if (needsVoice) {
        const speechCommand = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
        await writeFile(path.join(projectDir, 'voice.ps1'), OFFLINE_SPEECH_WINDOWS_SCRIPT, 'utf8');
        for (const [index, scene] of composition.scenes.entries()) {
          if (!scene.line) continue;
          options.signal?.throwIfAborted();
          const text = 'line-' + (index + 1) + '.txt';
          const wav = 'voice-' + (index + 1) + '.wav';
          await writeFile(path.join(projectDir, text), scene.line, 'utf8');
          const voice = await step('voice-' + index, '第 ' + (index + 1) + ' 段配音', speechCommand,
            ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', 'voice.ps1', '-TextFile', text, '-OutFile', wav, '-Language', composition.speech], projectDir, 15_000);
          if (voice.state !== 'succeeded') return voice.stderr.includes('NO_SPEECH_VOICE_FOR_LANGUAGE')
            ? { ok: false, error: 'Windows 未安装该语言的离线语音。' } : failure('本机配音', voice.state);
          const length = await step('audio-' + index, '核验第 ' + (index + 1) + ' 段配音', programs.ffprobe,
            ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', wav], projectDir, 5_000);
          if (length.state !== 'succeeded') return failure('核验配音时长', length.state);
          const seconds = Number(length.stdout.trim());
          if (!(seconds > 0) || seconds > scene.seconds) return { ok: false, error: '第 ' + (index + 1) + ' 段配音超出镜头时长，请缩短该段台词。' };
          narration.set(index, { file: wav, seconds });
        }
      }
    }
    const html = await fileStep('write', '写入完整场景', 'index.html', async () => {
      const source = composition ? hyperframesCompositionHtml(composition, narration, input.resolution ?? '720p')
        : (await readFile(entry, 'utf8')).replace(`<script src="${GSAP_URL}"></script>`, '<script src="./gsap.min.js"></script>');
      if (!source.includes('<script src="./gsap.min.js"></script>')) throw new Error('Unexpected local template');
      await writeFile(entry, source, { encoding: 'utf8', signal: options.signal });
      return source;
    });
    const lint = await step('lint', '静态校验', 'hyperframes', ['lint', '--json'], projectDir, 15_000);
    if (lint.state !== 'succeeded') return failure('静态校验', lint.state);
    const check = await step('check', '浏览器校验', 'hyperframes', ['check', '--json', '--samples', '5', '--max-issues', '8', '--no-cache'], projectDir, 50_000);
    if (check.state !== 'succeeded') return failure('浏览器校验', check.state);
    await fileStep('preview', '保存 HTML 预览', 'index.html', async () => {
      const gsap = await readFile(programs.gsap, 'utf8');
      const runtime = await readFile(programs.runtime, 'utf8');
      const voices = new Map<string, Buffer>();
      let bytes = 0;
      for (const { file } of narration.values()) {
        const source = path.join(projectDir, file);
        const info = await lstat(source);
        bytes += info.size;
        if (!info.isFile() || bytes > 8 * 1024 * 1024) throw new Error('Invalid local narration file');
        voices.set(file, await readFile(source, { signal: options.signal }));
      }
      const saved = await artifactStore.save({ kind: 'file', name: 'index.html', mimeType: 'text/html',
        data: Buffer.from(hyperframesPreviewHtml(html, gsap, runtime, voices)), signal: options.signal });
      files.push({ name: saved.name, mimeType: 'text/html', size: saved.size, downloadUrl: saved.downloadUrl, artifactId: saved.id });
    });

    const render = await step('render', '渲染 MP4', 'hyperframes', ['render', '--output', input.output, '--fps', String(input.fps ?? 30), '--workers', '1', '--refuse-outside-files'], projectDir, 150_000);
    if (render.state === 'timed_out' && process.platform === 'win32' && path.basename(browser) !== 'chrome-headless-shell.exe') {
      return incomplete('渲染超时，已终止进程。请在平台目录运行 npx --no-install hyperframes browser ensure，安装兼容的渲染浏览器后重试。');
    }
    if (render.state !== 'succeeded') return failure('渲染 MP4', render.state);
    options.signal?.throwIfAborted();
    const output = path.join(projectDir, input.output);
    const file = await lstat(output).catch(() => null);
    if (!file?.isFile() || !file.size || file.size > MAX_VIDEO_BYTES) return incomplete('渲染器未生成大小有效的 MP4 文件。');
    const probe = await step('verify', '核验视频', programs.ffprobe, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', input.output], projectDir, 10_000);
    if (probe.state !== 'succeeded') return failure('核验视频', probe.state);
    await fileStep('save-mp4', '保存已核验视频', input.output, async () => {
      const state = await getPublicState();
      const data = await readFile(output, { signal: options.signal });
      const saved = await persistVideoBuffer(data, 'video/mp4', state.settings.videoStoragePath);
      files.push({ name: input.output, mimeType: 'video/mp4', size: saved.bytes, downloadUrl: saved.url });
    });
    return { ok: true, files };
  } catch {
    return incomplete(options.signal?.aborted ? options.signal.reason?.name === 'TimeoutError'
      ? '达到本次渲染总时限，未能交付 MP4。' : '本次渲染已取消。' : `${phase}失败，未能交付 MP4。`);
  } finally {
    // Only remove the directory allocated by mkdtemp, after verifying its root.
    if (work && cleanupConfirmed && path.dirname(work) === await realpath(os.tmpdir()).catch(() => '') && path.basename(work).startsWith('sanmao-hyperframes-')) {
      await rm(work, { recursive: true, force: true, maxRetries: 2 }).catch(() => undefined);
    }
  }
};
