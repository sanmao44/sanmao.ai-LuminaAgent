import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { downloadPs2AeOutput, revealPs2AeOutput, verifyPs2AeOutputs } from './outputs';
import { stageDesigns } from './local-files';
import type { Ps2AeBatch, Ps2AeDesktopResult, Ps2AePort } from '@/packages/contracts/ps2ae';
import type { Ps2AePlan } from '@/packages/contracts/ps2ae-motion';
import { readPs2AeInspection } from './preview';
import { createAeSender } from './after-effects';
import { photoshopProgram, readPs2AeScript } from './scripts';
import { choosePhotoshopExecutable, discoverPhotoshopExecutable } from './photoshop-discovery';

// PowerShell owns only the cross-process mutex and forwards a Unicode-safe
// VBScript late-binding runner. PowerShell's dynamic COM adapter tries to load
// Photoshop's registered type library; installations moved after registration
// can leave that library stale even though IDispatch still works.
const bridge = String.raw`
$ErrorActionPreference = 'Stop'
$mutex = [System.Threading.Mutex]::new($false, 'Local\SANMAO.PS2AE.Interactive')
$held = $false
try {
  try { $held = $mutex.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $held = $true }
  if (-not $held) { [Console]::WriteLine('BUSY'); return }
  # When Photoshop was moved, two stale COM registrations can each block
  # before the real installation starts. Launch the discovered app first.
  $env:SANMAO_PS2AE_OPEN = '0'
  if ($env:SANMAO_PS2AE_PATH) {
    $running = Get-Process -Name Photoshop -ErrorAction SilentlyContinue
    if (-not $running) {
      try {
        $start = New-Object System.Diagnostics.ProcessStartInfo
        $start.FileName = $env:SANMAO_PS2AE_PATH
        $start.UseShellExecute = $false
        # Startup diagnostics from the app and its plug-ins must not enter
        # the protocol pipe or hold it open after the VBS runner returns.
        $start.RedirectStandardOutput = $true
        $start.RedirectStandardError = $true
        $start.RedirectStandardInput = $true
        $instance = [System.Diagnostics.Process]::Start($start)
        $instance.StandardInput.Close()
        $instance.BeginOutputReadLine()
        $instance.BeginErrorReadLine()
        $env:SANMAO_PS2AE_OPEN = '1'
      } catch { } # COM may still be registered.
    } else { $env:SANMAO_PS2AE_OPEN = '1' }
  }
  $runner = New-Object System.Diagnostics.Process
  $windowsRoot = if ($env:SystemRoot) { $env:SystemRoot } else { 'C:\Windows' }
  $runner.StartInfo.FileName = Join-Path $windowsRoot 'System32\cscript.exe'
  $runner.StartInfo.Arguments = '//NoLogo "' + $env:SANMAO_PS2AE_RUNNER + '"'
  $runner.StartInfo.UseShellExecute = $false
  $runner.StartInfo.CreateNoWindow = $true
  $runner.StartInfo.RedirectStandardOutput = $true
  $runner.StartInfo.RedirectStandardError = $true
  [void]$runner.Start()
  while (($line = $runner.StandardOutput.ReadLine()) -ne $null) { [Console]::WriteLine($line) }
  $runner.WaitForExit()
  if ($runner.ExitCode -ne 0) { [Console]::WriteLine('ERROR') }
} catch {
  [Console]::WriteLine('ERROR')
} finally {
  if ($held) { $mutex.ReleaseMutex() }
  $mutex.Dispose()
}
`;

const runner = String.raw`
On Error Resume Next
Set shell = CreateObject("WScript.Shell")
Set env = shell.Environment("Process")
Function Base64Utf8(value)
  Set stream = CreateObject("ADODB.Stream")
  stream.Type = 2
  stream.Charset = "utf-8"
  stream.Open
  stream.WriteText value
  stream.Position = 0
  stream.Type = 1
  If stream.Size >= 3 Then stream.Position = 3
  bytes = stream.Read
  stream.Close
  Set xml = CreateObject("Msxml2.DOMDocument.6.0")
  Set node = xml.createElement("b64")
  node.DataType = "bin.base64"
  node.nodeTypedValue = bytes
  ' MSXML wraps base64 at 72 columns; keep the receipt on a single stdout line.
  Base64Utf8 = Replace(Replace(CStr(node.Text), vbCr, ""), vbLf, "")
End Function
Function ConnectPhotoshop()
  On Error Resume Next
  Dim candidate, current
  Set candidate = Nothing
  Err.Clear
  Set candidate = GetObject(, "Photoshop.Application")
  If Err.Number = 0 And Not candidate Is Nothing Then
    Set ConnectPhotoshop = candidate
    Exit Function
  End If
  Err.Clear
  Set candidate = CreateObject("Photoshop.Application")
  If Err.Number = 0 And Not candidate Is Nothing Then
    Set ConnectPhotoshop = candidate
    Exit Function
  End If
  Err.Clear
  current = shell.RegRead("HKCR\Photoshop.Application\CurVer\")
  If Len(current) > 0 Then
    Set candidate = CreateObject(current)
    If Err.Number = 0 And Not candidate Is Nothing Then
      Set ConnectPhotoshop = candidate
      Exit Function
    End If
  End If
  Set ConnectPhotoshop = Nothing
End Function
Function PhotoshopReady(candidate)
  On Error Resume Next
  Dim ready
  PhotoshopReady = False
  If candidate Is Nothing Then Exit Function
  Err.Clear
  ready = candidate.DoJavaScript("app.documents.length >= 0 ? ""ready"" : ""loading"";")
  If Err.Number = 0 And CStr(ready) = "ready" Then PhotoshopReady = True
  Err.Clear
End Function

launchRequested = (env("SANMAO_PS2AE_OPEN") = "1")
Set app = ConnectPhotoshop()
appReady = PhotoshopReady(app)
If Not appReady And (launchRequested Or Not app Is Nothing) Then
  For i = 1 To 300
      WScript.Sleep 500
      Set app = ConnectPhotoshop()
      appReady = PhotoshopReady(app)
      If appReady Then Exit For
  Next
End If
If Not appReady Then
  If launchRequested Or Not app Is Nothing Then
    WScript.Echo "STARTING"
  Else
    WScript.Echo "MISSING"
  End If
  WScript.Quit 2
End If

WScript.Echo "READY"

' A proof needs no dialog. Keep the workbench in front on repeated previews.
If env("SANMAO_PS2AE_INSPECT") <> "1" Then app.DoJavaScript "app.bringToFront();"
Err.Clear
result = app.DoJavaScriptFile(env("SANMAO_PS2AE_SCRIPT"))
If Err.Number <> 0 Then
  WScript.Echo "ERROR"
  WScript.Quit 4
End If
WScript.Echo "RESULT:" & Base64Utf8(CStr(result))
`;

async function launch(signal: AbortSignal, batch?: Ps2AeBatch, plan?: Ps2AePlan): Promise<Ps2AeDesktopResult> {
  if (process.platform !== 'win32') return 'unavailable';
  let staged: Awaited<ReturnType<typeof stageDesigns>> | undefined;
  try {
    if (batch) staged = await stageDesigns(batch, signal);
  } catch {
    signal.throwIfAborted();
    return 'invalid';
  }
  try {
    const photoshopPath = await discoverPhotoshopExecutable();
    const root = await mkdtemp(path.join(tmpdir(), 'sanmao-ps2ae-run-'));
    const script = path.join(root, 'PS2AE.jsx');
    const helper = path.join(root, 'runner.vbs');
    try {
      const program = await photoshopProgram(staged?.folders, true, plan, plan?.inspect ? root : undefined);
      await Promise.all([writeFile(script, '\uFEFF' + program, 'utf8'), writeFile(helper, runner, 'ascii')]);
      return await dispatch(signal, photoshopPath, script, helper, plan);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  } finally {
    await staged?.release();
  }
}

function dispatch(signal: AbortSignal, photoshopPath: string | null | undefined, script: string, helper: string, plan?: Ps2AePlan): Promise<Ps2AeDesktopResult> {
  signal.throwIfAborted();
  const binary = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const env = { ...process.env };
  if (photoshopPath) env.SANMAO_PS2AE_PATH = photoshopPath;
  else delete env.SANMAO_PS2AE_PATH;
  env.SANMAO_PS2AE_SCRIPT = script;
  env.SANMAO_PS2AE_RUNNER = helper;
  env.SANMAO_PS2AE_INSPECT = plan?.inspect ? '1' : '0';
  return new Promise((resolve) => {
    const child = spawn(binary, ['-NoProfile', '-NonInteractive', '-STA', '-Command', bridge], {
      windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'ignore'], env,
    });
    let output = '';
    let sent = false;
    let done = false;
    const finish = (result: Ps2AeDesktopResult) => {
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
    const timer = setTimeout(cancel, 180_000);
    signal.addEventListener('abort', cancel, { once: true });
    child.on('error', () => finish('failed'));
    child.stdin.on('error', () => finish('failed'));
    let reading = false;
    // A launched Adobe process can keep inherited handles alive for its entire
    // session. The VBS runner writes one complete UTF-8/base64 line per job.
    // Read that line immediately without waiting for Photoshop to exit.
    const readResult = (ended: boolean) => {
      if (done || reading) return;
      if (!sent) return finish('failed');
      const record = /(?:^|\n)RESULT:([A-Za-z0-9+/= \t]*)\r?\n/.exec(output);
      if (!record && !ended && !/(?:^|\n)ERROR\r?\n/.test(output)) return;
      if (!record) return finish(plan?.inspect
        ? [{ status: 'failed', detail: '读取图层时未收到 Photoshop 回执。请确认 Photoshop 启动完毕、没有待处理的弹窗后再试。' }]
        : 'failed');
      reading = true;
      const encodedResult = record[1].replace(/\s/gu, '');
      if (!encodedResult) return finish('cancelled');
      const report = Buffer.from(encodedResult, 'base64').toString('utf8');
      if (report === 'INSPECTED' && plan?.inspect) {
        void readPs2AeInspection(path.dirname(script), plan.move).then(finish, () =>
          finish([{ status: 'failed', detail: '未能读取原稿画面或图层，请重试或直接另存分层 PSD。' }]));
        return;
      }
      void verifyPs2AeOutputs(report).then(rows => finish(rows.length ? rows : 'cancelled'), () => finish('failed'));
    };
    child.once('close', () => readResult(true));
    child.once('exit', () => {
      if (!done && !reading) setTimeout(() => readResult(true), 1500).unref();
    });
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      if (done || reading) return;
      output += chunk;
      if (sent) return readResult(false);
      const ready = /(?:^|\n)(READY|BUSY|MISSING|STARTING|ERROR)\r?\n/.exec(output);
      if (!ready) {
        if (output.length > 8192) output = output.slice(-64);
        return;
      }
      const handshake = ready[1];
      output = output.slice(ready.index + ready[0].length);
      if (handshake === 'BUSY') return finish('busy');
      if (handshake === 'MISSING') return finish('unavailable');
      if (handshake === 'STARTING') return finish('starting');
      if (handshake !== 'READY' || signal.aborted) return cancel();
      sent = true;
      clearTimeout(timer);
      // The helper already has the JSX file; close stdin after the handshake.
      signal.removeEventListener('abort', cancel);
      child.stdin.end();
      readResult(false);
    });
  });
}

export const ps2AeDesktop: Ps2AePort = {
  desktop: process.platform === 'win32',
  available: async () => !!(await discoverPhotoshopExecutable()),
  chooseExecutable: choosePhotoshopExecutable,
  script: readPs2AeScript, launch, reveal: revealPs2AeOutput, download: downloadPs2AeOutput, send: createAeSender(),
};
