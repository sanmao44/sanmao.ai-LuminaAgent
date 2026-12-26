import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { downloadPs2AeOutput, revealPs2AeOutput, verifyPs2AeOutputs } from './outputs';
import { stageDesigns } from './local-files';
import type { Ps2AeBatch, Ps2AeLaunch, Ps2AeOutput, Ps2AePort } from '@/packages/contracts/ps2ae';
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
  Dim candidate, current
  Set candidate = Nothing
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
  PhotoshopReady = False
  If candidate Is Nothing Then Exit Function
  Err.Clear
  ready = candidate.DoJavaScript("app.bringToFront(); ""ready"";")
  If Err.Number = 0 Then PhotoshopReady = True
  Err.Clear
End Function

Set app = ConnectPhotoshop()
appReady = PhotoshopReady(app)
launchRequested = False
If Not appReady And app Is Nothing Then
  photoshopPath = env("SANMAO_PS2AE_PATH")
  If Len(photoshopPath) > 0 Then
    Err.Clear
    shell.Run Chr(34) & photoshopPath & Chr(34), 1, False
    launchRequested = (Err.Number = 0)
    Err.Clear
  End If
End If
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

Err.Clear
result = app.DoJavaScriptFile(env("SANMAO_PS2AE_SCRIPT"))
If Err.Number <> 0 Then
  WScript.Echo "ERROR"
  WScript.Quit 4
End If
WScript.Echo "RESULT:" & Base64Utf8(CStr(result))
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
    const photoshopPath = await discoverPhotoshopExecutable();
    const root = await mkdtemp(path.join(tmpdir(), 'sanmao-ps2ae-run-'));
    const script = path.join(root, 'PS2AE.jsx');
    const helper = path.join(root, 'runner.vbs');
    try {
      await Promise.all([writeFile(script, '\uFEFF' + program, 'utf8'), writeFile(helper, runner, 'ascii')]);
      return await dispatch(signal, photoshopPath, script, helper);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  } finally {
    await staged?.release();
  }
}

function dispatch(signal: AbortSignal, photoshopPath: string | null | undefined, script: string, helper: string): Promise<Ps2AeLaunch | Ps2AeOutput[]> {
  signal.throwIfAborted();
  const binary = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const env = { ...process.env };
  if (photoshopPath) env.SANMAO_PS2AE_PATH = photoshopPath;
  else delete env.SANMAO_PS2AE_PATH;
  env.SANMAO_PS2AE_SCRIPT = script;
  env.SANMAO_PS2AE_RUNNER = helper;
  return new Promise((resolve) => {
    const child = spawn(binary, ['-NoProfile', '-NonInteractive', '-STA', '-Command', bridge], {
      windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'ignore'], env,
    });
    let output = '';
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
    const timer = setTimeout(cancel, 180_000);
    signal.addEventListener('abort', cancel, { once: true });
    child.on('error', () => finish('failed'));
    child.stdin.on('error', () => finish('failed'));
    child.once('close', () => {
      if (done) return;
      if (!sent) return finish('failed');
      const resultStart = output.indexOf('RESULT:');
      if (resultStart < 0) return finish('failed');
      const encodedResult = output.slice(resultStart + 7).match(/^[A-Za-z0-9+/=\r\n\t ]+/u)?.[0].replace(/\s/gu, '');
      if (!encodedResult) return finish('failed');
      const report = Buffer.from(encodedResult, 'base64').toString('utf8');
      void verifyPs2AeOutputs(report).then(rows => finish(rows.length ? rows : 'cancelled'), () => finish('failed'));
    });
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      if (done) return;
      output += chunk;
      if (sent) return;
      const newline = output.indexOf('\n');
      if (newline < 0) return;
      const handshake = output.slice(0, newline).trim();
      output = output.slice(newline + 1);
      if (handshake === 'BUSY') return finish('busy');
      if (handshake === 'MISSING') return finish('unavailable');
      if (handshake === 'STARTING') return finish('starting');
      if (handshake !== 'READY' || signal.aborted) return cancel();
      sent = true;
      clearTimeout(timer);
      // The helper already has the JSX file; close stdin after the handshake.
      signal.removeEventListener('abort', cancel);
      child.stdin.end();
    });
  });
}

export const ps2AeDesktop: Ps2AePort = {
  desktop: process.platform === 'win32',
  available: async () => !!(await discoverPhotoshopExecutable()),
  chooseExecutable: choosePhotoshopExecutable,
  script: readPs2AeScript, launch, reveal: revealPs2AeOutput, download: downloadPs2AeOutput,
};
