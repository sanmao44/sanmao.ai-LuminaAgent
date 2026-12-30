import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { openAsBlob } from 'node:fs';
import { lstat, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import type { Ps2AePort, Ps2AeReply } from '@/packages/contracts/ps2ae';
import { readPhotoshopLayerRecords } from '@/lib/photoshop-layer-records';
import { verifiedTicketFile } from './outputs';
import { previewImage } from './preview';
import { psdReference } from './psd-reference';
import { afterEffectsProgram } from './scripts';

const localDrive = (name: string) => /^[a-z]:[\\/][^:\0-\x1f"]+$/i.test(name);
const locate = String.raw`[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
Get-Process -Name AfterFX -ErrorAction SilentlyContinue | ForEach-Object { $_.Path }
$entry = Get-Item -LiteralPath "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\AfterFX.exe" -ErrorAction SilentlyContinue
if ($entry) { $entry.GetValue("") }
exit 0`;

// Prefer the active installation. No executable or JSX path is accepted from the browser.
async function findAfterEffects() {
  const bin = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const candidates: string[] = [];
  try {
    const { stdout } = await promisify(execFile)(bin, ['-NoProfile', '-NonInteractive', '-Command', locate], {
      windowsHide: true, timeout: 4500, maxBuffer: 32_768,
    });
    candidates.push(...stdout.split(/\r?\n/).map(line => line.trim().replace(/^"([^"]+)"$/, '$1')));
  } catch { /* Fall through to standard installations. */ }
  const adobe = path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Adobe');
  const installed = await readdir(adobe).catch((): string[] => []);
  for (const dir of installed.filter(d => /^Adobe After Effects \d{4}$/i.test(d)).sort().reverse()) {
    candidates.push(path.join(adobe, dir, 'Support Files', 'AfterFX.exe'));
  }
  for (const file of candidates) {
    if (localDrive(file) && /\\Support Files\\AfterFX\.exe$/i.test(file) &&
      (await lstat(file).catch(() => null))?.isFile()) return file;
  }
  return null;
}

function dispatch(exe: string, script: string) {
  return new Promise<ChildProcess>((resolve, reject) => {
    const child = spawn(exe, ['-r', script], { cwd: path.dirname(exe), shell: false, windowsHide: true, stdio: 'ignore' });
    child.once('error', reject);
    child.once('spawn', () => { child.unref(); resolve(child); });
  });
}

// Use actual type records in the verified output. Never feed source text,
// arbitrary client names or an abbreviated, ambiguous list into AE.
export function uniqueTypeNames({ records, truncated }: Awaited<ReturnType<typeof readPhotoshopLayerRecords>>) {
  if (truncated) return [];
  const counts = new Map<string, number>();
  for (const { label } of records) counts.set(label, (counts.get(label) ?? 0) + 1);
  return records.filter(r => r.kind === '文字' && r.exact && counts.get(r.label) === 1).slice(0, 64).map(r => r.label);
}

async function readImportArtwork(file: string, root: string, navigator: boolean) {
  const blob = await openAsBlob(file);
  const layout = await readPhotoshopLayerRecords(blob, 'PSD');
  if (navigator) {
    try {
      const picture = await psdReference(blob, layout);
      if (picture) await writeFile(path.join(root, 'design.png'), picture, { flag: 'wx' });
    } catch { /* A missing reference must never block an import. */ }
  }
  return uniqueTypeNames(layout);
}

export function parseAeReceipt(line: string): { reply: Ps2AeReply; frame: boolean } | undefined {
  const failure = /^ERROR\t(file|flat|comp|failed)$/.exec(line);
  if (failure) return { frame: false, reply: { status: 'failed', message: failure[1] === 'flat'
    ? 'AE 不能将此 PSD 作为分层合成导入，请检查图层和颜色模式。'
    : 'AE 未完成导入，请先核对项目面板，避免重复导入。' } };
  const match = /^OK\t([1-9]\d{0,5})\t(\d{1,7})\t(\d{1,7})\t([01])\t(\d{1,7})(?:\t(\d{1,7})\t(-|\d{1,2})(?:\t(\d{1,2}))?)?(?:\tA(0|[1-9]\d{0,5})\/([1-9]\d{0,5}))?$/.exec(line);
  if (!match) return undefined;
  const [, comps, layers, warnings, capture, centered, paths, copies, expected, connected, mattes] = match;
  if (mattes && (Number(connected) > Number(mattes) || Number(mattes) >= Number(comps) || Number(mattes) * 3 > Number(layers))) return undefined;
  if (Number(copies) > 64 || Number(paths) + Number(centered) > Number(layers) || Number(copies) > Number(layers) ||
    Number(centered) > Number(layers) || (expected && (copies === '-' || Number(expected) > 64 || Number(expected) <= Number(copies)))) return undefined;
  return { frame: capture === '1', reply: { status: 'imported',
    message: 'AE 已导入 ' + comps + ' 个合成、' + layers + ' 层。' +
      (mattes ? '独立 Alpha 遮罩已连接 ' + connected + '/' + mattes + ' 组。' +
        (connected !== mattes ? '未连接的组请核对原外观。' : '') : '') +
      (Number(centered) ? '已居中 ' + centered + ' 个组合锚点。' : '') +
      (Number(paths) ? '已居中 ' + paths + ' 个路径锚点。' : '') +
      (copies && copies !== '-' ? (Number(copies) ? '已创建 ' + copies + ' 个隐藏的 AE 文字副本。' :
        '未生成文字副本，请在 AE 选中 PSD 文字素材后用「动效工具」处理。') : '') +
      (expected ? '有 ' + (Number(expected) - Number(copies)) + ' 个候选文字层未转换。' : '') +
      (Number(warnings) ? '部分设置未应用，请核对时长、标色与导航。' : '') } };
}

// AE can render a frame asynchronously, after the JSX has finished.
async function readFrame(root: string, signal: AbortSignal) {
  const file = path.join(root, 'frame.png');
  for (let i = 0; i < 40 && !signal.aborted; i++) {
    try { return await previewImage(file, 24_000_000); }
    catch { await delay(250); }
  }
}

const sent: Ps2AeReply = { status: 'sent', message: '请求已发出，未收到 AE 回执。请先查看项目面板，避免重复导入。AE 未允许脚本写文件时无法回传结果。' };
async function receive(root: string, signal: AbortSignal, launcher: ChildProcess) {
  const result = path.join(root, 'result.txt');
  // A forwarding process exits quickly. A fresh AE process may still be
  // loading plug-ins at 25s. Wait for its original receipt, never relaunch.
  for (let waited = 0; waited < 90_000 && !signal.aborted; waited += 250) {
    const info = await lstat(result).catch(() => null);
    if (info?.isFile() && info.size > 0 && info.size < 160) {
      const raw = await readFile(result, 'utf8').catch(() => '');
      const receipt = raw.endsWith('\n') && parseAeReceipt(raw.trim());
      if (receipt) return receipt;
    }
    if (waited >= 25_000 && (launcher.exitCode !== null || launcher.signalCode !== null)) break;
    await delay(250);
  }
  return undefined;
}

export function createAeSender(): Ps2AePort['send'] {
  let active = false;
  return async (ticket, settings, signal, onDispatched) => {
    if (active) return { status: 'busy', message: '正在等待 AE 完成上一份导入。' };
    active = true;
    let root: string | undefined;
    let dispatched = false;
    let received = false;
    try {
      const file = await verifiedTicketFile(ticket, localDrive);
      if (!file || !localDrive(file)) return { status: 'missing', message: '成品已移动、凭据已过期或文件不在本机磁盘。请手动选择 PSD。' };
      const exe = await findAfterEffects();
      if (!exe) return { status: 'unavailable', message: '未找到 After Effects。可先打开 AE 重试，或下载导入脚本。' };
      root = await mkdtemp(path.join(tmpdir(), 'sanmao-ps2ae-ae-'));
      const script = path.join(root, 'import.jsx');
      const textNames = settings.typeCopies || settings.labels || settings.navigator
        ? await readImportArtwork(file, root, settings.navigator).catch(() => []) : undefined;
      await writeFile(script, await afterEffectsProgram({ file, root, settings, textNames }), { flag: 'wx' });
      if (signal.aborted) return { status: 'cancelled', message: '已取消发送。' };
      const launcher = await dispatch(exe, script);
      dispatched = true;
      onDispatched?.();
      const receipt = await receive(root, signal, launcher);
      if (!receipt) return sent;
      received = true;
      const { reply, frame } = receipt;
      if (settings.capture && reply.status === 'imported') {
        if (frame) reply.aeFrame = await readFrame(root, signal);
        if (!reply.aeFrame) reply.message += '未取得首帧，请在 AE 核对画面。';
      }
      return reply;
    } catch {
      return dispatched ? sent : { status: 'failed', message: '无法启动 AE，请下载导入脚本。' };
    } finally {
      active = false;
      const owned = root;
      if (owned) {
        const release = () => rm(owned, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
        // A cold start may still be loading the JSX when the browser disconnects.
        if (dispatched && !received) setTimeout(release, 180_000).unref();
        else await release();
      }
    }
  };
}
