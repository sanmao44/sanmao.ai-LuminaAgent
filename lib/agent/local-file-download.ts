import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { link, lstat, mkdir, open, realpath, unlink } from 'node:fs/promises';
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { createPinnedPublicHttpsRequest } from '@/lib/mcp/public-remote';
import type { PinnedPublicHttpsRequestFactory } from '@/lib/mcp/public-remote';
import { LOCAL_FILE_DOWNLOAD_MAX_BYTES } from '@/packages/contracts/local-device';
import type { LocalDownloadDestination, LocalFileDownload } from '@/packages/contracts/local-device';

const REQUEST_TIMEOUT_MS = 300_000;

function isChildPath(parent: string, child: string) {
  const childPath = relative(parent, child);
  return childPath.length > 0 && childPath !== '..' && !childPath.startsWith('..' + sep) && !isAbsolute(childPath);
}

function safeName(value: string) {
  let name = value;
  try { name = decodeURIComponent(name); } catch { /* Preserve the encoded name for sanitization. */ }
  name = name.normalize('NFKC').replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/gu, '_').replace(/[. ]+$/u, '').trim();
  if (!name || name === '.' || name === '..') return 'download';
  if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(name)) name = '_' + name;
  return name.slice(0, 180);
}

function downloadName(url: URL, contentDisposition: string | null) {
  const encoded = /(?:^|;)\s*filename\*\s*=\s*(?:UTF-8'')?([^;]+)/iu.exec(contentDisposition || '')?.[1]?.trim().replace(/^"|"$/gu, '');
  const quoted = /(?:^|;)\s*filename\s*=\s*(?:"((?:\\.|[^"\\])*)"|([^;\s]+))/iu.exec(contentDisposition || '');
  const fromHeader = encoded || (quoted?.[1]?.replace(/\\([\\"])/gu, '$1') ?? quoted?.[2]);
  const fallback = url.pathname.split('/').filter(Boolean).at(-1) || 'download';
  return safeName((fromHeader || fallback).split(/[\\/]/u).at(-1) || fallback);
}

function numberedName(name: string, index: number) {
  if (index === 1) return name;
  const extension = extname(name);
  const stem = extension ? name.slice(0, -extension.length) : name;
  return `${stem} (${index})${extension}`;
}

async function ensureDownloadRoot(baseDirectory: string) {
  if (!isAbsolute(baseDirectory) || resolve(baseDirectory) === resolve(baseDirectory, '..')) throw new Error('DOWNLOAD_DIRECTORY_UNSAFE');
  await mkdir(baseDirectory, { recursive: true });
  const realBaseDirectory = await realpath(baseDirectory);
  const applicationRoot = join(realBaseDirectory, 'SANMAO.AI');
  try { await mkdir(applicationRoot); }
  catch (error) {
    if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'EEXIST') throw error;
  }
  const details = await lstat(applicationRoot);
  if (!details.isDirectory() || details.isSymbolicLink()) throw new Error('DOWNLOAD_ROOT_UNSAFE');
  const root = await realpath(applicationRoot);
  if (!isChildPath(realBaseDirectory, root)) throw new Error('DOWNLOAD_ROOT_UNSAFE');
  return root;
}

export async function ensureProjectDownloadsDirectory(projectDirectory: string | undefined) {
  if (!projectDirectory || !isAbsolute(projectDirectory)) throw new Error('PROJECT_DIRECTORY_UNAVAILABLE');
  const projectRoot = await realpath(projectDirectory);
  const projectDetails = await lstat(projectRoot);
  if (!projectDetails.isDirectory() || projectDetails.isSymbolicLink()) throw new Error('PROJECT_DIRECTORY_UNSAFE');
  const downloads = join(projectRoot, 'Downloads');
  try { await mkdir(downloads); }
  catch (error) {
    if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'EEXIST') throw error;
  }
  const details = await lstat(downloads);
  if (!details.isDirectory() || details.isSymbolicLink()) throw new Error('PROJECT_DOWNLOAD_DIRECTORY_UNSAFE');
  const root = await realpath(downloads);
  if (!isChildPath(projectRoot, root)) throw new Error('PROJECT_DOWNLOAD_DIRECTORY_UNSAFE');
  return root;
}
async function digestFile(file: string, signal: AbortSignal) {
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(file, { signal })) digest.update(chunk);
  return digest.digest('hex');
}

export async function downloadLocalFile(input: {
  url: string;
  homeDirectory: string;
  destination: LocalDownloadDestination;
  desktopDirectory?: string;
  projectDirectory?: string;
  signal: AbortSignal;
  requestPublicHttps?: PinnedPublicHttpsRequestFactory;
}): Promise<LocalFileDownload> {
  let url: URL;
  try { url = new URL(input.url); }
  catch { throw new Error('DOWNLOAD_URL_INVALID'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || (url.port && url.port !== '443')) {
    throw new Error('DOWNLOAD_URL_UNSAFE');
  }
  if (!isAbsolute(input.homeDirectory)) throw new Error('DOWNLOAD_HOME_UNAVAILABLE');
  const baseDirectory = input.destination === 'project'
    ? await ensureProjectDownloadsDirectory(input.projectDirectory)
    : input.destination === 'desktop' ? input.desktopDirectory : join(input.homeDirectory, 'Downloads');
  if (!baseDirectory) throw new Error('DESKTOP_LOCATION_UNAVAILABLE');
  const root = await ensureDownloadRoot(baseDirectory);
  const timeoutSignal = AbortSignal.any([input.signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]);
  timeoutSignal.throwIfAborted();
  const request = await (input.requestPublicHttps || createPinnedPublicHttpsRequest)(url, {
    method: 'GET', signal: timeoutSignal,
    headers: { 'accept-encoding': 'identity', 'user-agent': 'SANMAO.AI file downloader' },
  });
  const temporary = join(root, `.sanmao-agent-${randomUUID()}.partial`);
  try {
    const response = request.response;
    if (response.status !== 200) throw new Error('DOWNLOAD_HTTP_STATUS');
    const lengthHeader = response.headers.get('content-length');
    const declaredLength = lengthHeader === null ? undefined : Number(lengthHeader);
    if (declaredLength !== undefined && (!Number.isSafeInteger(declaredLength) || declaredLength < 0 || declaredLength > LOCAL_FILE_DOWNLOAD_MAX_BYTES)) {
      throw new Error('DOWNLOAD_SIZE_LIMIT');
    }
    if (!response.body) throw new Error('DOWNLOAD_EMPTY_BODY');
    const reader = response.body.getReader();
    const output = await open(temporary, 'wx', 0o600);
    const digest = createHash('sha256');
    let size = 0;
    try {
      while (true) {
        timeoutSignal.throwIfAborted();
        const next = await reader.read();
        if (next.done) break;
        if (!next.value) continue;
        size += next.value.byteLength;
        if (size > LOCAL_FILE_DOWNLOAD_MAX_BYTES) {
          await reader.cancel().catch(() => undefined);
          throw new Error('DOWNLOAD_SIZE_LIMIT');
        }
        const bytes = Buffer.from(next.value);
        digest.update(bytes);
        let written = 0;
        while (written < bytes.length) {
          const result = await output.write(bytes, written, bytes.length - written);
          if (result.bytesWritten <= 0) throw new Error('DOWNLOAD_WRITE_INCOMPLETE');
          written += result.bytesWritten;
        }
      }
      await output.sync();
    } finally {
      reader.releaseLock();
      await output.close();
    }
    if (!size) throw new Error('DOWNLOAD_EMPTY_BODY');
    if (declaredLength !== undefined && response.headers.get('content-encoding') === null && size !== declaredLength) {
      throw new Error('DOWNLOAD_LENGTH_MISMATCH');
    }
    const sha256 = digest.digest('hex');
    const details = await lstat(temporary);
    if (!details.isFile() || details.isSymbolicLink() || details.size !== size || await digestFile(temporary, timeoutSignal) !== sha256) {
      throw new Error('DOWNLOAD_READBACK_FAILED');
    }
    timeoutSignal.throwIfAborted();
    let target: string | undefined;
    for (let index = 1; index <= 1_000; index += 1) {
      const candidate = join(root, numberedName(downloadName(url, response.headers.get('content-disposition')), index));
      try { await link(temporary, candidate); target = candidate; break; }
      catch (error) {
        if (error && typeof error === 'object' && 'code' in error && error.code === 'EEXIST') continue;
        throw error;
      }
    }
    if (!target) throw new Error('DOWNLOAD_NAME_COLLISION');
    const saved = await lstat(target);
    if (!saved.isFile() || saved.isSymbolicLink() || saved.size !== size || await digestFile(target, timeoutSignal) !== sha256) {
      throw new Error('DOWNLOAD_READBACK_FAILED');
    }
    return { path: target, size, sha256 };
  } finally {
    await unlink(temporary).catch(() => undefined);
    await request.dispose();
  }
}
