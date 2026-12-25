import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { link, lstat, mkdir, open, stat, unlink } from 'node:fs/promises';
import { dirname, isAbsolute, resolve } from 'node:path';

export type ResumableDownloadOptions = {
  url: string;
  destination: string;
  expectedSha256: string;
  expectedBytes?: number;
  maxBytes?: number;
  signal: AbortSignal;
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
  chunkBytes?: number;
  attempts?: number;
  requestTimeoutMs?: number;
};

export type ResumableDownloadReceipt = {
  path: string;
  size: number;
  sha256: string;
  resumed: boolean;
  chunks: number;
};

function isPublicHttpsUrl(value: string) {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/gu, '');
    if (host === 'localhost' || host.endsWith('.local') || host === '::1' || host === '0.0.0.0') return false;
    if (/^127\./u.test(host) || /^10\./u.test(host) || /^192\.168\./u.test(host) || /^169\.254\./u.test(host)) return false;
    const ipv4 = host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/u);
    if (ipv4) {
      const [, first, second] = ipv4.map(Number);
      if (first === 172 && second >= 16 && second <= 31) return false;
    }
    return true;
  } catch {
    return false;
  }
}

function contentRange(value: string | null) {
  const match = /^bytes (\d+)-(\d+)\/(\d+)$/iu.exec(value?.trim() ?? '');
  if (!match) return;
  return { from: Number(match[1]), to: Number(match[2]), total: Number(match[3]) };
}

async function responseBytes(response: Response, signal: AbortSignal, maxBytes: number) {
  signal.throwIfAborted();
  const reader = response.body?.getReader();
  if (!reader) throw new Error('DOWNLOAD_RANGE_BODY_MISSING');
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    while (true) {
      const next = await reader.read();
      signal.throwIfAborted();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        throw new Error('DOWNLOAD_RANGE_LENGTH_MISMATCH');
      }
      chunks.push(Buffer.from(next.value));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, size);
}

async function saveFullResponse(response: Response, partial: string, signal: AbortSignal, maxBytes: number) {
  if (response.status !== 200 || !response.body) throw new Error('DOWNLOAD_RANGE_UNSUPPORTED');
  const lengthHeader = response.headers.get('content-length');
  const declaredLength = lengthHeader === null ? undefined : Number(lengthHeader);
  if (declaredLength !== undefined && (!Number.isSafeInteger(declaredLength) || declaredLength < 0 || declaredLength > maxBytes)) {
    throw new Error('DOWNLOAD_SIZE_LIMIT_EXCEEDED');
  }
  const reader = response.body.getReader();
  const output = await open(partial, 'w', 0o600);
  let size = 0;
  try {
    while (true) {
      signal.throwIfAborted();
      const next = await reader.read();
      signal.throwIfAborted();
      if (next.done) break;
      if (!next.value) continue;
      size += next.value.byteLength;
      if (size > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error('DOWNLOAD_SIZE_LIMIT_EXCEEDED');
      }
      const bytes = Buffer.from(next.value);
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
  if (!size) throw new Error('DOWNLOAD_SIZE_UNCONFIRMED');
  if (declaredLength !== undefined && response.headers.get('content-encoding') === null && size !== declaredLength) {
    throw new Error('DOWNLOAD_SIZE_MISMATCH');
  }
  return size;
}

async function sha256(path: string, signal: AbortSignal) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path, { signal })) hash.update(chunk);
  return hash.digest('hex');
}

const activeDownloads = new Set<string>();

async function performResumableDownload(options: ResumableDownloadOptions): Promise<ResumableDownloadReceipt> {
  const {
    url,
    destination,
    expectedSha256,
    signal,
    fetch: request = globalThis.fetch,
    chunkBytes = 2 * 1024 * 1024,
    attempts = 3,
    requestTimeoutMs = 45_000,
    maxBytes = Number.MAX_SAFE_INTEGER,
  } = options;
  if (!isPublicHttpsUrl(url) || !isAbsolute(destination) || !/^[a-f0-9]{64}$/iu.test(expectedSha256)
    || !Number.isSafeInteger(chunkBytes) || chunkBytes < 1 || chunkBytes > 64 * 1024 * 1024
    || !Number.isSafeInteger(attempts) || attempts < 1 || attempts > 5
    || !Number.isSafeInteger(requestTimeoutMs) || requestTimeoutMs < 1_000 || requestTimeoutMs > 300_000
    || !Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new Error('INVALID_RESUMABLE_DOWNLOAD');

  const target = resolve(destination);
  const partial = target + '.partial';
  await mkdir(dirname(target), { recursive: true });
  signal.throwIfAborted();

  try {
    const details = await lstat(target);
    if (!details.isFile() || details.isSymbolicLink()) throw new Error('DOWNLOAD_DESTINATION_UNSAFE');
    const actualSha256 = await sha256(target, signal);
    if ((options.expectedBytes !== undefined && details.size !== options.expectedBytes)
      || actualSha256.toLowerCase() !== expectedSha256.toLowerCase()) {
      throw new Error('DOWNLOAD_DESTINATION_EXISTS');
    }
    return { path: target, size: details.size, sha256: actualSha256, resumed: false, chunks: 0 };
  } catch (error) {
    if (error instanceof Error && ['DOWNLOAD_DESTINATION_UNSAFE', 'DOWNLOAD_DESTINATION_EXISTS'].includes(error.message)) throw error;
    if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'ENOENT') throw error;
  }

  let total = options.expectedBytes;
  let existing = 0;
  try {
    const details = await lstat(partial);
    if (!details.isFile() || details.isSymbolicLink()) throw new Error('DOWNLOAD_PARTIAL_UNSAFE');
    existing = details.size;
  } catch (error) {
    if (error instanceof Error && error.message === 'DOWNLOAD_PARTIAL_UNSAFE') throw error;
    if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'ENOENT') throw error;
  }
  if (total !== undefined && (!Number.isSafeInteger(total) || total <= 0 || total > maxBytes)) throw new Error('INVALID_RESUMABLE_SIZE');
  if (total !== undefined && existing > total) {
    await open(partial, 'w').then(handle => handle.close());
    existing = 0;
  }

  if (total === undefined) {
    const probe = await request(url, {
      headers: { Range: 'bytes=0-0', 'Accept-Encoding': 'identity' },
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(requestTimeoutMs)]),
    });
    try {
      if (probe.status === 200) {
        total = await saveFullResponse(probe, partial, signal, maxBytes);
      } else {
        if (probe.status !== 206) throw new Error('DOWNLOAD_RANGE_UNSUPPORTED');
        const range = contentRange(probe.headers.get('content-range'));
        if (!range || range.from !== 0 || range.to !== 0 || range.total <= 0) throw new Error('DOWNLOAD_RANGE_UNCONFIRMED');
        if (range.total > maxBytes) throw new Error('DOWNLOAD_SIZE_LIMIT_EXCEEDED');
        total = range.total;
      }
    } finally {
      await probe.body?.cancel().catch(() => {});
    }
  }
  if (!total || existing > total) throw new Error('DOWNLOAD_SIZE_UNCONFIRMED');

  const resumed = existing > 0;
  let chunks = 0;
  let integrityRetries = 0;
  while (true) {
    let details = await stat(partial).catch(async error => {
      if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'ENOENT') throw error;
      const handle = await open(partial, 'wx');
      await handle.close();
      return stat(partial);
    });
    if (details.size > total) throw new Error('DOWNLOAD_SIZE_UNCONFIRMED');
    if (details.size === total) {
      const existingHash = await sha256(partial, signal);
      if (existingHash.toLowerCase() === expectedSha256.toLowerCase()) {
        try {
          await link(partial, target);
        } catch (error) {
          if (error && typeof error === 'object' && 'code' in error && error.code === 'EEXIST') {
            throw new Error('DOWNLOAD_DESTINATION_EXISTS');
          }
          throw error;
        }
        await unlink(partial);
        return { path: target, size: details.size, sha256: existingHash, resumed, chunks };
      }
      if (integrityRetries >= 1) throw new Error('DOWNLOAD_HASH_MISMATCH');
      const reset = await open(partial, 'r+');
      try { await reset.truncate(0); await reset.sync(); } finally { await reset.close(); }
      integrityRetries += 1;
      details = await stat(partial);
    }

    let offset = details.size;
    const output = await open(partial, 'r+');
    try {
      while (offset < total) {
        signal.throwIfAborted();
        const end = Math.min(offset + chunkBytes - 1, total - 1);
        let accepted = false;
        let lastError: unknown;
        for (let attempt = 1; attempt <= attempts && !accepted; attempt += 1) {
          try {
            const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(requestTimeoutMs)]);
            const response = await request(url, {
              headers: { Range: 'bytes=' + offset + '-' + end, 'Accept-Encoding': 'identity' },
              redirect: 'error',
              signal: requestSignal,
            });
            try {
              if (response.status !== 206) throw new Error('DOWNLOAD_RANGE_UNSUPPORTED');
              const range = contentRange(response.headers.get('content-range'));
              if (!range || range.from !== offset || range.to !== end || range.total !== total) {
                throw new Error('DOWNLOAD_RANGE_UNCONFIRMED');
              }
              const bytes = await responseBytes(response, requestSignal, end - offset + 1);
              if (bytes.length !== end - offset + 1) throw new Error('DOWNLOAD_RANGE_LENGTH_MISMATCH');
              let written = 0;
              while (written < bytes.length) {
                const result = await output.write(bytes, written, bytes.length - written, offset + written);
                if (result.bytesWritten <= 0) throw new Error('DOWNLOAD_WRITE_INCOMPLETE');
                written += result.bytesWritten;
              }
              await output.sync();
              offset = end + 1;
              chunks += 1;
              accepted = true;
            } finally {
              await response.body?.cancel().catch(() => {});
            }
          } catch (error) {
            if (signal.aborted) throw error;
            lastError = error;
            if (attempt < attempts) await new Promise(resolveDelay => setTimeout(resolveDelay, Math.min(2_000 * attempt, 6_000)));
          }
        }
        if (!accepted) throw lastError instanceof Error ? lastError : new Error('DOWNLOAD_RANGE_FAILED');
      }
    } finally {
      await output.close();
    }

    details = await stat(partial);
    if (details.size !== total) throw new Error('DOWNLOAD_SIZE_MISMATCH');
    const actualSha256 = await sha256(partial, signal);
    if (actualSha256.toLowerCase() === expectedSha256.toLowerCase()) {
      try {
        await link(partial, target);
      } catch (error) {
        if (error && typeof error === 'object' && 'code' in error && error.code === 'EEXIST') {
          throw new Error('DOWNLOAD_DESTINATION_EXISTS');
        }
        throw error;
      }
      await unlink(partial);
      return { path: target, size: details.size, sha256: actualSha256, resumed, chunks };
    }
    if (integrityRetries >= 1) throw new Error('DOWNLOAD_HASH_MISMATCH');
    const reset = await open(partial, 'r+');
    try { await reset.truncate(0); await reset.sync(); } finally { await reset.close(); }
    integrityRetries += 1;
  }
}

export async function downloadResumable(options: ResumableDownloadOptions): Promise<ResumableDownloadReceipt> {
  const key = resolve(options.destination) + '.partial';
  if (activeDownloads.has(key)) throw new Error('DOWNLOAD_ALREADY_RUNNING');
  activeDownloads.add(key);
  try {
    return await performResumableDownload(options);
  } finally {
    activeDownloads.delete(key);
  }
}
