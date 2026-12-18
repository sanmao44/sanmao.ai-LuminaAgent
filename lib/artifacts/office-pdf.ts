import { constants } from 'node:fs';
import { access, lstat, mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type {
  ArtifactDescriptor,
  ArtifactKind,
  OfficePdfExportInput,
  OfficePdfExportResult,
} from '../../packages/contracts/artifact';
import { ARTIFACT_MAX_BYTES } from './limits';
import { isValidArtifactId, sanitizeArtifactFileName } from './sanitize';
import { artifactStore, type ArtifactStore } from './storage';
import { runLibreOfficeProcess, type LibreOfficeProcessRunner } from './libreoffice-process';
import { ARTIFACT_MIME_TYPES } from './types';
import { ensureLibreOfficeExecutable } from './libreoffice-runtime';

const PDF_MIME_TYPE = 'application/pdf';
const CONVERSION_TIMEOUT_MS = 120_000;
const VERSION_TIMEOUT_MS = 5_000;
const OFFICE_KINDS = new Map<string, ArtifactKind>([['.docx', 'document'], ['.xlsx', 'spreadsheet'], ['.pptx', 'presentation']]);
const OOXML_SIGNATURE = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const CHILD_ENV_KEYS = /^(?:path|systemroot|systemdrive|windir|home|userprofile|appdata|localappdata|programdata|programfiles(?:\(x86\))?|lang|lc_\w+|fontconfig_path)$/i;
const NO_MACROS_PROFILE = '<?xml version="1.0"?><oor:items xmlns:oor="http://openoffice.org/2001/registry"><item oor:path="/org.openoffice.Office.Common/Security/Scripting"><prop oor:name="DisableMacrosExecution" oor:op="fuse"><value>true</value></prop></item></oor:items>';

export type OfficePdfExportOptions = {
  store?: Pick<ArtifactStore, 'read' | 'save'>;
  runner?: LibreOfficeProcessRunner;
  env?: NodeJS.ProcessEnv;
  tempRoot?: string;
  timeoutMs?: number;
  now?: () => number;
  onProgress?: (progress: import('../../packages/contracts/artifact').OfficePdfExportProgress) => void;
  ensureExecutable?: typeof ensureLibreOfficeExecutable;
};

type OfficePdfExportFailure = Extract<OfficePdfExportResult, { ok: false }>;

function failure(errorCode: OfficePdfExportFailure['errorCode'], error: string, startedAt: number, now: () => number): OfficePdfExportFailure {
  return { ok: false, errorCode, error, durationMs: Math.max(0, now() - startedAt) };
}

async function isExecutableFile(filePath: string) {
  try {
    if (!(await stat(filePath)).isFile()) return false;
    await access(filePath, process.platform === 'win32' ? constants.F_OK : constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function executableCandidates(env: NodeJS.ProcessEnv) {
  const configured = env.SANMAO_LIBREOFFICE_PATH?.trim();
  if (configured) return path.isAbsolute(configured) && (process.platform !== 'win32' || /\.(?:com|exe)$/i.test(configured)) ? [configured] : [];

  const candidates: string[] = [];
  if (process.platform === 'win32') {
    for (const root of [env.ProgramFiles, env['ProgramFiles(x86)']]) {
      if (!root) continue;
      candidates.push(path.join(root, 'LibreOffice', 'program', 'soffice.com'));
      candidates.push(path.join(root, 'LibreOffice', 'program', 'soffice.exe'));
    }
  } else if (process.platform === 'darwin') {
    candidates.push('/Applications/LibreOffice.app/Contents/MacOS/soffice');
  }

  const names = process.platform === 'win32'
    ? ['soffice.com', 'soffice.exe', 'libreoffice.exe']
    : ['soffice', 'libreoffice'];
  const searchPaths = (env.PATH || env.Path || '').split(path.delimiter).filter((directory) => path.isAbsolute(directory));
  if (process.platform !== 'win32') searchPaths.push('/usr/bin', '/usr/local/bin');
  for (const directory of new Set(searchPaths)) {
    for (const name of names) candidates.push(path.join(directory, name));
  }
  return [...new Set(candidates.filter((candidate) => path.isAbsolute(candidate)))];
}

async function resolveLibreOffice(env: NodeJS.ProcessEnv) {
  for (const candidate of executableCandidates(env)) {
    if (await isExecutableFile(candidate)) return candidate;
  }
  return null;
}

function pdfName(sourceName: string) {
  const extension = path.extname(sourceName);
  const stem = extension ? sourceName.slice(0, -extension.length) : sourceName;
  return sanitizeArtifactFileName(`${stem}.pdf`, 'SANMAO-export.pdf', ['.pdf']);
}

function backendVersion(stdout: string) {
  const match = stdout.match(/LibreOffice\s+([\d.]+)/i);
  return match?.[1] || '';
}

function signalError(signal: AbortSignal) {
  return signal.reason instanceof Error ? signal.reason : new Error('Office PDF 导出已取消。');
}

function childEnvironment(env: NodeJS.ProcessEnv, tempDir: string): NodeJS.ProcessEnv {
  return {
    NODE_ENV: 'production',
    ...Object.fromEntries(Object.entries(env).filter(([key]) => CHILD_ENV_KEYS.test(key))),
    TMPDIR: tempDir,
    TMP: tempDir,
    TEMP: tempDir,
  };
}

/** Convert one platform-generated Office artifact and persist the PDF through the existing store. */
export async function exportOfficeArtifactToPdf(
  input: OfficePdfExportInput,
  signal: AbortSignal,
  options: OfficePdfExportOptions = {},
): Promise<OfficePdfExportResult> {
  const now = options.now || Date.now;
  const startedAt = now();
  const env = options.env || process.env;
  const store = options.store || artifactStore;
  const runner = options.runner || runLibreOfficeProcess;
  if (!input || !isValidArtifactId(input.artifactId)) {
    return failure('OFFICE_INPUT_INVALID', '文件 ID 无效，无法导出。', startedAt, now);
  }
  signal.throwIfAborted();

  let stored: Awaited<ReturnType<typeof store.read>>;
  try {
    stored = await store.read(input.artifactId.trim(), { requireMetadata: true });
  } catch {
    stored = null;
  }
  signal.throwIfAborted();
  if (!stored) return failure('OFFICE_ARTIFACT_UNAVAILABLE', '找不到这份文件，或文件记录不完整。', startedAt, now);

  const sourceName = stored.descriptor.name;
  const extension = path.extname(sourceName).toLowerCase();
  const kind = OFFICE_KINDS.get(extension);
  if (!kind || stored.descriptor.kind !== kind || stored.descriptor.mimeType !== ARTIFACT_MIME_TYPES[kind]) {
    return failure('OFFICE_FORMAT_UNSUPPORTED', '目前只支持平台生成的 DOCX、XLSX 和 PPTX 导出 PDF。', startedAt, now);
  }

  let source: Buffer;
  try {
    const size = await lstat(stored.filePath);
    if (!size.isFile() || !size.size || size.size > ARTIFACT_MAX_BYTES) {
      return failure('OFFICE_INPUT_INVALID', '源文件为空、不受支持或超过文件大小限制。', startedAt, now);
    }
    source = await readFile(stored.filePath, { signal });
  } catch {
    signal.throwIfAborted();
    return failure('OFFICE_ARTIFACT_UNAVAILABLE', '读取源文件失败，请重新生成文件后重试。', startedAt, now);
  }
  if (source.length > ARTIFACT_MAX_BYTES || !source.subarray(0, OOXML_SIGNATURE.length).equals(OOXML_SIGNATURE)) {
    return failure('OFFICE_INPUT_INVALID', '源文件不是有效的 Office 文件包，或超过文件大小限制。', startedAt, now);
  }
  signal.throwIfAborted();

  options.onProgress?.({ stage: 'checking' });
  let executable = await resolveLibreOffice(env);
  if (!executable) {
    try {
      executable = await (options.ensureExecutable || ensureLibreOfficeExecutable)({
        signal, env, onProgress: options.onProgress,
      });
    } catch {
      signal.throwIfAborted();
      return failure('CAPABILITY_MISSING', '本机没有 LibreOffice，SANMAO.AI 自动准备失败。检查网络连接后重试即可，无需手动下载或配置。', startedAt, now);
    }
  }

  const tempRoot = path.resolve(options.tempRoot || os.tmpdir());
  let workDir = '';
  try {
    workDir = await mkdtemp(path.join(tempRoot, 'sanmao-office-pdf-'));
    const inputDir = path.join(workDir, 'input');
    const outputDir = path.join(workDir, 'output');
    const profileDir = path.join(workDir, 'profile');
    const profileUserDir = path.join(profileDir, 'user');
    await Promise.all([mkdir(inputDir), mkdir(outputDir), mkdir(profileUserDir, { recursive: true })]);
    await writeFile(path.join(profileUserDir, 'registrymodifications.xcu'), NO_MACROS_PROFILE, { flag: 'wx' });
    const inputPath = path.join(inputDir, `source${extension}`);
    const outputPath = path.join(outputDir, 'source.pdf');
    await writeFile(inputPath, source, { flag: 'wx' });
    signal.throwIfAborted();

    const args = [
      '--headless', '--nologo', '--nodefault', '--nofirststartwizard', '--nolockcheck', '--norestore',
      `-env:UserInstallation=${pathToFileURL(profileDir).href}`,
      '--convert-to', 'pdf', '--outdir', outputDir, inputPath,
    ];
    const processEnv = childEnvironment(env, workDir);
    options.onProgress?.({ stage: 'converting' });
    const conversion = await runner(executable, args, {
      cwd: workDir,
      env: processEnv,
      timeoutMs: options.timeoutMs ?? CONVERSION_TIMEOUT_MS,
      signal,
    });
    signal.throwIfAborted();
    if (conversion.startFailed) {
      return failure('PROCESS_START_FAILED', 'LibreOffice 启动失败，请检查安装路径和运行权限。', startedAt, now);
    }
    if (conversion.timedOut) {
      return failure('COMMAND_TIMEOUT', 'LibreOffice 转换超时，未保存 PDF。', startedAt, now);
    }
    if (conversion.exitCode !== 0) {
      const result = failure('OFFICE_CONVERSION_FAILED', 'LibreOffice 未能完成文件转换。', startedAt, now);
      return { ...result, exitCode: conversion.exitCode ?? undefined };
    }

    let pdf: Buffer;
    try {
      const size = await lstat(outputPath);
      if (!size.isFile() || size.size > ARTIFACT_MAX_BYTES) {
        return failure('OFFICE_OUTPUT_INVALID', '导出的 PDF 超过大小限制或不是普通文件，未保存。', startedAt, now);
      }
      pdf = await readFile(outputPath, { signal });
    } catch {
      signal.throwIfAborted();
      return failure('OFFICE_OUTPUT_INVALID', 'LibreOffice 未生成 PDF 文件。', startedAt, now);
    }
    if (pdf.subarray(0, 5).toString('ascii') !== '%PDF-' || !pdf.subarray(-1024).toString('latin1').trimEnd().endsWith('%%EOF')) {
      return failure('OFFICE_OUTPUT_INVALID', '转换结果未通过 PDF 文件格式校验。', startedAt, now);
    }
    if (pdf.length > ARTIFACT_MAX_BYTES) {
      return failure('OFFICE_OUTPUT_INVALID', '导出的 PDF 超过文件大小限制，未保存。', startedAt, now);
    }
    signal.throwIfAborted();

    const warnings: string[] = [];
    let version = '';
    const versionResult = await runner(executable, ['--version'], {
      cwd: workDir,
      env: processEnv,
      timeoutMs: VERSION_TIMEOUT_MS,
      signal,
    });
    signal.throwIfAborted();
    if (!versionResult.startFailed && !versionResult.timedOut && versionResult.exitCode === 0) {
      version = backendVersion(versionResult.stdout);
    }
    if (!version) warnings.push('LibreOffice 版本号不可用；PDF 已生成并通过格式校验。');
    if (conversion.hasStderr) warnings.push('LibreOffice 返回了处理提示，请检查导出后的页面排版。');

    let artifact: ArtifactDescriptor;
    try {
      artifact = await store.save({
        kind: 'file',
        name: pdfName(sourceName),
        mimeType: PDF_MIME_TYPE,
        data: pdf,
        signal,
      });
    } catch {
      signal.throwIfAborted();
      return failure('OFFICE_STORAGE_FAILED', 'PDF 已生成，但保存到文件库失败。', startedAt, now);
    }
    return {
      ok: true,
      artifact,
      backend: { name: 'LibreOffice', version: version || 'unknown' },
      durationMs: Math.max(0, now() - startedAt),
      warnings,
    };
  } catch (error) {
    if (signal.aborted) throw signalError(signal);
    return failure('OFFICE_STORAGE_FAILED', 'Office PDF 导出准备失败，未创建可下载文件。', startedAt, now);
  } finally {
    if (workDir && path.dirname(workDir) === tempRoot) await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export type { ArtifactStore };
