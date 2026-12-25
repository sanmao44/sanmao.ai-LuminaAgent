import { spawn } from 'node:child_process';
import path from 'node:path';
import { revealPs2AeOutput, verifyPs2AeOutputs } from './outputs';
import { stageDesigns } from './local-files';
import type { Ps2AeBatch, Ps2AeLaunch, Ps2AeOutput, Ps2AePort } from '@/packages/contracts/ps2ae';
import { photoshopProgram, readPs2AeScript } from './scripts';

// Only a fixed COM bridge is passed to PowerShell. The JSX enters via stdin after
// Photoshop responds. The named mutex spans tabs/processes until the native UI exits.
const bridge = String.raw`
$ErrorActionPreference = 'Stop'
$mutex = [System.Threading.Mutex]::new($false, 'Local\SANMAO.PS2AE.Interactive')
$held = $false
$hostApp = $null
try {
  try { $held = $mutex.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $held = $true }
  if (-not $held) { [Console]::WriteLine('BUSY'); return }
  $type = [type]::GetTypeFromProgID('Photoshop.Application')
  if (-not $type) { [Console]::WriteLine('MISSING'); return }
  $hostApp = [Activator]::CreateInstance($type)
  $null = $hostApp.DoJavaScript('app.bringToFront(); "ready";')
  [Console]::WriteLine('READY')
  $reader = [IO.StreamReader]::new([Console]::OpenStandardInput(), [Text.Encoding]::UTF8)
  $jsx = $reader.ReadToEnd()
  if ($jsx.Length) {
    $report = [string]$hostApp.DoJavaScript($jsx)
    [Console]::WriteLine('RESULT:' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($report)))
  }
} catch {
  [Console]::WriteLine('ERROR')
} finally {
  if ($hostApp) { $null = [Runtime.InteropServices.Marshal]::ReleaseComObject($hostApp) }
  if ($held) { $mutex.ReleaseMutex() }
  $mutex.Dispose()
}
`;

async function launch(signal: AbortSignal, batch?: Ps2AeBatch): Promise<Ps2AeLaunch | Ps2AeOutput[]> {
  if (process.platform !== 'win32') return 'unavailable';
  let staged: Awaited<ReturnType<typeof stageDesigns>> | undefined;
  try {
    if (batch) staged = await stageDesigns(batch, signal);
  } catch {
    signal.throwIfAborted();
    return 'invalid';
  }
  try {
    const program = await photoshopProgram(staged?.folders, true);
    return await dispatch(program, signal);
  } finally {
    await staged?.release();
  }
}

function dispatch(program: string, signal: AbortSignal): Promise<Ps2AeLaunch | Ps2AeOutput[]> {
  signal.throwIfAborted();
  const binary = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return new Promise((resolve) => {
    const child = spawn(binary, ['-NoProfile', '-NonInteractive', '-STA', '-Command', bridge], {
      windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'ignore'],
    });
    let line = '';
    let sent = false;
    let done = false;
    const finish = (result: Ps2AeLaunch | Ps2AeOutput[]) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      if (!sent) child.stdin.end();
      child.stdout.destroy();
      child.unref();
      resolve(result);
    };
    const cancel = () => {
      if (sent || done) return;
      // Only the idle bridge is ours to stop. Never kill Photoshop or interrupt a save.
      child.kill();
      finish('failed');
    };
    const timer = setTimeout(cancel, 60_000);
    signal.addEventListener('abort', cancel, { once: true });
    child.on('error', () => finish('failed'));
    child.stdin.on('error', () => finish('failed'));
    child.once('close', () => {
      if (done) return;
      if (!sent || !line.startsWith('RESULT:')) return finish('failed');
      const report = Buffer.from(line.slice(7).trim(), 'base64').toString('utf8');
      void verifyPs2AeOutputs(report).then(rows => finish(rows.length ? rows : 'cancelled'), () => finish('failed'));
    });
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      if (done) return;
      line += chunk;
      if (sent || !line.includes('\n')) return;
      if (line.trim() === 'BUSY') return finish('busy');
      if (line.trim() === 'MISSING') return finish('unavailable');
      if (line.trim() !== 'READY' || signal.aborted) return cancel();
      sent = true;
      line = '';
      clearTimeout(timer);
      // Once sent, the browser can stop waiting but must never interrupt a Photoshop save.
      signal.removeEventListener('abort', cancel);
      child.stdin.end(program, 'utf8');
    });
  });
}

export const ps2AeDesktop: Ps2AePort = {
  desktop: process.platform === 'win32', script: readPs2AeScript, launch, reveal: revealPs2AeOutput,
};
