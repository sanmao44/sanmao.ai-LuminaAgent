import { existsSync, readFileSync } from 'node:fs';
import { copyFile, lstat, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { HYPERFRAMES_VERSION, type HyperframesPort } from '@/packages/contracts/local-command';
import { isHyperframesRequest } from '@/packages/agent-core/hyperframes-request';
import { persistVideoBuffer } from '@/lib/video-storage';
import { getPublicState } from '@/lib/store';
import { runLocalCommand } from './local-command-process';
import { commandStepPreview } from './command-step-preview';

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
  return [bin, ffmpeg, ffprobe, gsap].every(existsSync) ? { bin, ffmpeg, ffprobe, gsap } : null;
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

function verifiedVideo(text: string) {
  try {
    const meta = JSON.parse(text) as { streams?: Array<{ codec_name?: string; codec_type?: string; width?: number; height?: number }>; format?: { duration?: string; format_name?: string } };
    const video = meta.streams?.find((stream) => stream.codec_type === 'video');
    return Boolean(video && video.codec_name === 'h264' && Number(video.width) > 0 && Number(video.height) > 0
      && meta.format?.format_name?.split(',').includes('mp4') && Number(meta.format.duration) > 0);
  } catch { return false; }
}

export const runHyperframes: HyperframesPort = async (input, options) => {
  if (!isHyperframesRequest(input)) return { ok: false, error: '本地渲染请求无效。请使用新项目名和 MP4 文件名。' };
  let programs;
  try { programs = localPrograms(); } catch { programs = null; }
  if (!programs) return { ok: false, error: '本机 HyperFrames 或 FFmpeg / FFprobe 依赖不完整。请用 SANMAO 启动器修复依赖后重试。' };
  const browser = browserExecutable();
  if (!browser) return { ok: false, error: '未找到可用的渲染浏览器。请在平台目录运行 npx --no-install hyperframes browser ensure，或检查 HYPERFRAMES_BROWSER_PATH 后重试。' };
  let work: string | undefined;
  let cleanupConfirmed = true;
  try {
    options.signal?.throwIfAborted();
    work = await realpath(await mkdtemp(path.join(os.tmpdir(), 'sanmao-hyperframes-')));
    const projectDir = path.join(work, input.project);
    const env = commandEnvironment(work, browser, programs.ffmpeg, programs.ffprobe);
    const step = async (key: string, label: string, command: string, argv: readonly string[], directory: string, timeoutMs: number) => {
      const cli = command === 'hyperframes';
      const result = await runLocalCommand({
        id: `${options.callId}:${key}`, label, directory, env, timeoutMs, signal: options.signal,
        executable: cli ? process.execPath : command,
        args: cli ? [programs.bin, ...argv] : argv,
        display: { executable: cli ? `hyperframes@${HYPERFRAMES_VERSION}` : 'ffprobe', args: argv },
        onProgress: (progress) => options.onStep(commandStepPreview(progress)),
      });
      if (result.state === 'unknown') cleanupConfirmed = false;
      options.onStep(commandStepPreview(result));
      return result;
    };
    const failure = (label: string, state: string) => ({ ok: false as const, error:
      state === 'cancelled' ? `已取消${label}。`
        : state === 'timed_out' ? `${label}超时，已终止进程。`
          : state === 'unknown' ? `${label}的进程退出情况待核对。`
            : `${label}失败，请展开步骤查看执行回执。` });
    const init = await step('init', '初始化项目', 'hyperframes', ['init', input.project, '--example', 'blank', '--non-interactive', '--skip-skills'], work, 20_000);
    if (init.state !== 'succeeded') return failure('初始化项目', init.state);

    // The pinned blank template references a CDN. Localize its bundled copy so
    // the rendering result does not depend on a network request inside Chrome.
    const entry = path.join(projectDir, 'index.html');
    const entryInfo = await lstat(entry);
    if (!entryInfo.isFile() || entryInfo.size > 256 * 1024 || await realpath(projectDir) !== projectDir) {
      return { ok: false, error: '项目初始化产物不符合内置模板预期。' };
    }
    const template = await readFile(entry, 'utf8');
    if (!template.includes(GSAP_URL)) return { ok: false, error: '内置模板的资源版本不匹配。请修复 HyperFrames 依赖。' };
    options.signal?.throwIfAborted();
    await copyFile(programs.gsap, path.join(projectDir, 'gsap.min.js'));
    await writeFile(entry, template.replaceAll(GSAP_URL, './gsap.min.js'), 'utf8');

    const render = await step('render', '渲染 MP4', 'hyperframes', ['render', '--output', input.output, '--workers', '1', '--refuse-outside-files'], projectDir, 150_000);
    if (render.state === 'timed_out' && process.platform === 'win32' && path.basename(browser) !== 'chrome-headless-shell.exe') {
      return { ok: false, error: '渲染超时，已终止进程。请在平台目录运行 npx --no-install hyperframes browser ensure，安装兼容的渲染浏览器后重试。' };
    }
    if (render.state !== 'succeeded') return failure('渲染 MP4', render.state);
    options.signal?.throwIfAborted();
    const output = path.join(projectDir, input.output);
    const file = await lstat(output).catch(() => null);
    if (!file?.isFile() || !file.size || file.size > MAX_VIDEO_BYTES) return { ok: false, error: '渲染器未生成大小有效的 MP4 文件。' };
    const probe = await step('verify', '核验视频', programs.ffprobe, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', input.output], projectDir, 10_000);
    if (probe.state !== 'succeeded') return failure('核验视频', probe.state);
    if (!verifiedVideo(probe.stdout)) return { ok: false, error: 'FFprobe 未确认有效的 H.264 MP4 视频。' };
    options.signal?.throwIfAborted();
    const state = await getPublicState();
    const data = await readFile(output, { signal: options.signal });
    const saved = await persistVideoBuffer(data, 'video/mp4', state.settings.videoStoragePath);
    return { ok: true, file: { name: input.output, mimeType: 'video/mp4', size: saved.bytes, downloadUrl: saved.url } };
  } catch {
    return { ok: false, error: options.signal?.aborted ? '本次渲染已取消。' : '本地项目准备、视频核验或保存失败，未能交付 MP4。' };
  } finally {
    // Only remove the directory allocated by mkdtemp, after verifying its root.
    if (work && cleanupConfirmed && path.dirname(work) === await realpath(os.tmpdir()).catch(() => '') && path.basename(work).startsWith('sanmao-hyperframes-')) {
      await rm(work, { recursive: true, force: true, maxRetries: 2 }).catch(() => undefined);
    }
  }
};
