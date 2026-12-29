import { lstat, mkdir, open, readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import type { GeneratedImage } from './types';
import { dataProfileMediaDirectory, knownMediaRoots, legacyCheckoutMediaDirectories, legacyDefaultMediaDirectory, mediaDirectory, rememberMediaRoots } from './media-paths';
import { resolveLocalDataDir } from './data-paths';
import { readMediaWithFallback, writeDurableMediaFile } from './media-file-storage';
import { isSvgImageBytes } from './svg-image';
import { isAvifImageBytes } from './avif-image';

const MAX_STORED_IMAGE_BYTES = 100 * 1024 * 1024;
const GENERATED_IMAGE_DOWNLOAD_TIMEOUT_MS = 120_000;

export type ImageDownloadAuth = {
  headers: Record<string, string>;
  trustedHosts: string[];
  trustedHostSuffixes?: string[];
};

function configuredRoot(cwd = process.cwd()) {
  // 默认采用跨版本稳定的用户级媒体库；SANMAO_IMAGE_STORAGE_PATH 仍可显式覆盖。
  return path.resolve(cwd, process.env.SANMAO_IMAGE_STORAGE_PATH || mediaDirectory('image', cwd));
}

export function getDefaultStoragePath(cwd = process.cwd()) { return configuredRoot(cwd); }
export function getLegacyStoragePath(cwd = process.cwd()) { return path.resolve(cwd, '..', 'image_generation_records'); }

export function resolveImageStoragePath(configuredPath?: string, cwd = process.cwd()) {
  return path.resolve(cwd, configuredPath?.trim() || configuredRoot(cwd));
}

/** 保存图片和打开目录使用同一绝对目标；仅准备目录，不迁移或删除已有素材。 */
export async function ensureImageStorageDirectory(configuredPath?: string) {
  const root = resolveImageStoragePath(configuredPath);
  await mkdir(root, { recursive: true });
  return root;
}

/** 在设置落库之前验证写入能力，并保留切换前后的读取目录。 */
export async function prepareImageStoragePath(nextPath: string, previousPath?: string) {
  const value = String(nextPath || '').trim();
  let root: string;
  try {
    root = await ensureImageStorageDirectory(value);
    const probeFile = path.join(root, `.sanmao-storage-${randomUUID()}.tmp`);
    const probe = await open(probeFile, 'wx', 0o600);
    try {
      await probe.writeFile('SANMAO.AI storage write check');
    } finally {
      try { await probe.close(); } finally { await rm(probeFile, { force: true }); }
    }
  } catch (error) {
    throw new Error('图片保存目录不可写，请检查路径、磁盘空间和写入权限。', { cause: error });
  }
  const defaultRoot = getDefaultStoragePath();
  const customRoots = [previousPath?.trim() ? resolveImageStoragePath(previousPath) : '', value ? root : '']
    .filter((candidate) => candidate && candidate !== defaultRoot);
  if (!rememberMediaRoots('image', customRoots, process.cwd(), { lookupOnly: true })) {
    throw new Error('无法记录历史图片目录，保存路径未更改。请检查媒体库的写入权限。');
  }
  return value ? root : '';
}

export function getStorageRoots(configuredPath?: string, cwd = process.cwd()) {
  // Keep old checkout data-profile folders as read-only candidates across launch modes.
  const primary = resolveImageStoragePath(configuredPath, cwd);
  const roots = [primary];
  const legacySharedRoot = process.env.SANMAO_MEDIA_ROOT?.trim() ? [] : [legacyDefaultMediaDirectory('image', cwd)];
  const localData = resolveLocalDataDir(cwd);
  const candidates = [
    getDefaultStoragePath(cwd),
    ...legacySharedRoot,
    ...legacyCheckoutMediaDirectories('image', cwd),
    dataProfileMediaDirectory('image', cwd),
    getLegacyStoragePath(cwd),
    path.join(localData, 'images'),
    ...knownMediaRoots('image', cwd),
  ];
  for (const candidate of candidates) {
    const resolved = path.resolve(candidate);
    if (!roots.includes(resolved)) roots.push(resolved);
  }
  return roots;
}

/** A busy drive or a denied read is not evidence that the last copy is gone. */
export async function missingCanvasImageNames(names: readonly string[], configuredPath?: string) {
  const roots = getStorageRoots(configuredPath);
  const missing: string[] = [];
  const unique = [...new Set(names)];
  for (let index = 0; index < unique.length; index += 16) {
    const batch = unique.slice(index, index + 16);
    const absent = await Promise.all(batch.map(async (name) => {
      if (!name || path.basename(name) !== name) return false;
      for (const root of roots) {
        const file = resolveStoredFile(root, name);
        if (!file) return false;
        try {
          await lstat(file);
          return false;
        } catch (error) {
          const code = (error as NodeJS.ErrnoException).code;
          if (code !== 'ENOENT' && code !== 'ENOTDIR') return false;
        }
      }
      return true;
    }));
    missing.push(...batch.filter((_, offset) => absent[offset]));
  }
  return missing;
}

export function imageMimeFromBytes(bytes: Uint8Array) {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP') return 'image/webp';
  if (bytes.length >= 6 && (String.fromCharCode(...bytes.slice(0, 6)) === 'GIF87a' || String.fromCharCode(...bytes.slice(0, 6)) === 'GIF89a')) return 'image/gif';
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) return 'image/bmp';
  if (isAvifImageBytes(bytes)) return 'image/avif';
  if (isSvgImageBytes(bytes)) return 'image/svg+xml';
  return '';
}

function imageExtension(mime: string) {
  if (mime === 'image/avif') return 'avif';
  return mime === 'image/jpeg' ? 'jpg' : mime === 'image/webp' ? 'webp' : mime === 'image/gif' ? 'gif' : mime === 'image/bmp' ? 'bmp' : mime === 'image/svg+xml' ? 'svg' : 'png';
}

/** Inspect the bytes already being transferred, without decoding the pixel buffer. */
export async function inspectStoredImage(buffer: Buffer) {
  const mime = imageMimeFromBytes(buffer);
  if (!mime) return null;
  // Metadata alone accepts truncated PNG/JPEG headers.
  if (mime === 'image/png' && buffer.lastIndexOf('IEND') < 33) return null;
  if (mime === 'image/jpeg' && buffer.lastIndexOf('\xff\xd9', 'latin1') < 3) return null;
  if (mime === 'image/webp' && buffer.readUInt32LE(4) + 8 > buffer.length) return null;
  if (mime === 'image/bmp') {
    // BMP is browser-readable even on builds of sharp without a BMP loader.
    if (buffer.length < 26 || buffer.readUInt32LE(2) > buffer.length
      || buffer.readUInt32LE(10) < 26 || buffer.readUInt32LE(10) >= buffer.length) return null;
  } else if (mime !== 'image/svg+xml') {
    // Passive SVGs can omit intrinsic dimensions, which sharp requires.
    try { await sharp(buffer).metadata(); } catch { return null; }
  }
  return { mime, extension: imageExtension(mime) };
}

function invalidImageError() {
  return new Error('服务商返回的内容不是有效的 PNG、JPEG、WebP、GIF、BMP、AVIF 或 SVG 图片，无法保存到本地。');
}

async function validateImageBuffer(buffer: Buffer) {
  const image = await inspectStoredImage(buffer);
  if (!image) throw invalidImageError();
  return image.mime;
}

/** Saves a provider result without exposing the provider's temporary URL to the browser. */
export async function persistImageBuffer(buffer: Buffer, _contentType = 'image/png', configuredPath?: string) {
  if (!Buffer.isBuffer(buffer) || buffer.byteLength <= 0) throw new Error('服务商没有返回有效的图片数据');
  if (buffer.byteLength > MAX_STORED_IMAGE_BYTES) throw new Error('高清图片超过 100MB，无法保存');
  const mime = await validateImageBuffer(buffer);
  const requestedRoot = path.resolve(configuredPath?.trim() || configuredRoot());
  const defaultRoot = path.resolve(getDefaultStoragePath());
  const roots = [...new Set([requestedRoot, defaultRoot])];
  let lastError: unknown;
  for (const root of roots) {
    try {
      await ensureImageStorageDirectory(root);
      const name = `${Date.now()}-${randomUUID()}.${imageExtension(mime)}`;
      await writeDurableMediaFile(path.join(root, name), buffer);
      return { url: `/api/storage/file?name=${encodeURIComponent(name)}`, path: root, name, bytes: buffer.byteLength, contentType: mime };
    } catch (error) { lastError = error; }
  }
  throw new Error('本地图片保存失败：' + (lastError instanceof Error ? lastError.message : '未知错误'), { cause: lastError });
}

function canUseDownloadAuth(url: string, auth?: ImageDownloadAuth) {
  if (!auth?.headers || (!auth.trustedHosts.length && !auth.trustedHostSuffixes?.length)) return false;
  try {
    const target = new URL(url);
    // Never forward an API key over plain HTTP, even when the hostname matches.
    if (target.protocol !== 'https:') return false;
    if (auth.trustedHosts.some((host) => host === target.host)) return true;
    return auth.trustedHostSuffixes?.some((suffix) => target.hostname === suffix || target.hostname.endsWith(`.${suffix}`)) || false;
  } catch {
    return false;
  }
}

async function fetchImageResponse(url: string, downloadAuth: ImageDownloadAuth | undefined, signal: AbortSignal) {
  let currentUrl = url;
  for (let redirectCount = 0; redirectCount <= 3; redirectCount++) {
    const headers = canUseDownloadAuth(currentUrl, downloadAuth) ? downloadAuth!.headers : undefined;
    const request = async () => fetch(currentUrl, {
      ...(headers ? { headers } : {}),
      signal,
      cache: 'no-store',
      redirect: 'manual',
    });
    let response: Response | undefined;
    let lastError: unknown;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        response = await request();
        const retryableStatus = response.status === 408 || response.status === 425 || response.status === 429 || response.status >= 500;
        if (!retryableStatus || attempt === 2) break;
        const retryAfter = Number(response.headers.get('retry-after') || 0);
        const delay = retryAfter > 0 && retryAfter <= 5 ? retryAfter * 1_000 : 300 * (attempt + 1);
        await new Promise((resolve) => setTimeout(resolve, delay));
      } catch (error) {
        lastError = error;
        if (attempt === 2) {
          const host = (() => { try { return new URL(currentUrl).host; } catch { return currentUrl; } })();
          const cause = error instanceof Error && error.cause && typeof error.cause === 'object' ? error.cause as { code?: unknown; message?: unknown } : undefined;
          const detail = String(cause?.code || cause?.message || (error instanceof Error ? error.message : error) || 'FETCH_FAILED').trim();
          throw new Error(`下载服务商图片失败：${host}（${detail || 'FETCH_FAILED'}）`);
        }
        await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)));
      }
    }
    if (!response) throw lastError instanceof Error ? lastError : new Error('下载服务商图片失败：未收到响应');
    if ((response.status === 401 || response.status === 403) && headers) {
      const unauthenticated = await fetch(currentUrl, {
        signal,
        cache: 'no-store',
        redirect: 'manual',
      });
      if (unauthenticated.status !== 401 && unauthenticated.status !== 403) return unauthenticated;
    }
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    const location = response.headers.get('location');
    if (!location) return response;
    if (redirectCount === 3) throw new Error('下载服务商图片失败：重定向次数过多');
    currentUrl = new URL(location, currentUrl).toString();
  }
  throw new Error('下载服务商图片失败：重定向次数过多');
}

/*
 * 服务商常把图片放在一个中转地址里（?url=… 包着真实图片地址）。这种中转只活一小段时间、
 * 而且很容易超时或返回 5xx；原地址读不到时，里面那个地址往往还活着，所以这里按内层地址再取一次。
 */
function unwrappedRelayImageUrl(url: string) {
  try {
    for (const value of new URL(url).searchParams.values()) {
      const inner = value.trim();
      if (/^https?:\/\//i.test(inner) && inner !== url) return inner;
    }
  } catch { /* 不是合法 URL，就没有内层地址可取 */ }
  return '';
}

async function fetchReadableImageResponse(url: string, downloadAuth?: ImageDownloadAuth, timeoutMs = GENERATED_IMAGE_DOWNLOAD_TIMEOUT_MS) {
  const relayed = () => unwrappedRelayImageUrl(url);
  const signal = AbortSignal.timeout(timeoutMs);
  let response: Response;
  try {
    response = await fetchImageResponse(url, downloadAuth, signal);
  } catch (error) {
    const inner = relayed();
    if (!inner) throw error;
    return fetchImageResponse(inner, downloadAuth, signal);
  }
  if (response.ok) return response;
  const inner = relayed();
  if (!inner) return response;
  const retried = await fetchImageResponse(inner, downloadAuth, signal);
  return retried.ok ? retried : response;
}

function compactBase64(value: string) {
  const compact = value.trim().replace(/\s/g, '');
  return compact.length >= 16 && compact.length % 4 !== 1 && /^[A-Za-z0-9+/=_-]+$/.test(compact) ? compact : '';
}

function imageReferenceFromPayload(value: unknown, key = '', depth = 0): { url?: string; data?: string } | null {
  if (depth > 8 || value === null || value === undefined) return null;
  if (typeof value === 'string') {
    const text = value.trim();
    if (/^data:image\//i.test(text)) return { data: text };
    if (/^https?:\/\//i.test(text) && /(?:url|uri|href|image|output|result|download|file)/i.test(key)) return { url: text };
    if (/(?:base64|b64|image|data|result|output)/i.test(key)) {
      const encoded = compactBase64(text);
      if (encoded) return { data: `data:image/png;base64,${encoded}` };
    }
    return null;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = imageReferenceFromPayload(item, key, depth + 1);
      if (found) return found;
    }
    return null;
  }
  if (typeof value !== 'object') return null;
  for (const [childKey, childValue] of Object.entries(value as Record<string, unknown>)) {
    if (/^(?:task[_-]?id|request[_-]?id|status|state|message|error|model|prompt)$/i.test(childKey)) continue;
    const found = imageReferenceFromPayload(childValue, childKey, depth + 1);
    if (found) return found;
  }
  return null;
}

async function readImagePayload(value: unknown, sourceUrl: string, downloadAuth: ImageDownloadAuth | undefined, depth: number, timeoutMs = GENERATED_IMAGE_DOWNLOAD_TIMEOUT_MS): Promise<{ buffer: Buffer; mime: string; ext: string }> {
  if (typeof value !== 'string') throw invalidImageError();
  const reference = value.trim();
  if (reference.startsWith('data:image/')) {
    const match = reference.match(/^data:([^;,]+)(;base64)?,([\s\S]*)$/i);
    if (!match) throw invalidImageError();
    const buffer = match[2] ? Buffer.from(match[3], 'base64') : Buffer.from(decodeURIComponent(match[3]), 'utf8');
    const mime = await validateImageBuffer(buffer);
    return { buffer, mime, ext: imageExtension(mime) };
  }
  const encoded = compactBase64(reference);
  if (encoded) {
    const buffer = Buffer.from(encoded, 'base64');
    try {
      const mime = await validateImageBuffer(buffer);
      return { buffer, mime, ext: imageExtension(mime) };
    } catch { /* It may be a JSON/base64 wrapper; continue below. */ }
  }
  let parsed: unknown;
  try { parsed = JSON.parse(reference); } catch { throw invalidImageError(); }
  const nested = imageReferenceFromPayload(parsed);
  if (!nested || depth >= 2) throw invalidImageError();
  if (nested.data) return readImagePayload(nested.data, sourceUrl, downloadAuth, depth + 1, timeoutMs);
  if (nested.url && nested.url !== sourceUrl) return readImageBuffer(nested.url, downloadAuth, depth + 1, timeoutMs);
  throw invalidImageError();
}

async function readImageBuffer(url: string, downloadAuth?: ImageDownloadAuth, depth = 0, timeoutMs = GENERATED_IMAGE_DOWNLOAD_TIMEOUT_MS): Promise<{ buffer: Buffer; mime: string; ext: string }> {
  if (url.startsWith('data:image/')) {
    const match = url.match(/^data:([^;,]+)(;base64)?,([\s\S]*)$/i);
    if (!match) throw invalidImageError();
    let buffer: Buffer;
    try {
      buffer = match[2] ? Buffer.from(match[3], 'base64') : Buffer.from(decodeURIComponent(match[3]), 'utf8');
    } catch {
      throw invalidImageError();
    }
    if (buffer.byteLength > MAX_STORED_IMAGE_BYTES) throw new Error('图片超过 100MB，无法保存');
    const mime = await validateImageBuffer(buffer);
    return { buffer, mime, ext: imageExtension(mime) };
  }
  if (!/^https?:\/\//i.test(url)) throw new Error('图片结果不是可读取的 data URL 或 HTTP 地址，无法保存到本地');
  const response = await fetchReadableImageResponse(url, downloadAuth, timeoutMs);
  if (!response.ok) throw new Error(`下载服务商图片失败：HTTP ${response.status}`);
  const contentLength = Number(response.headers.get('content-length') || 0);
  if (contentLength > MAX_STORED_IMAGE_BYTES) throw new Error('图片超过 100MB，无法保存');
  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.byteLength > MAX_STORED_IMAGE_BYTES) throw new Error('图片超过 100MB，无法保存');
  let mime: string;
  try {
    mime = await validateImageBuffer(buffer);
  } catch {
    if (depth < 2) {
      try {
        return await readImagePayload(buffer.toString('utf8'), url, downloadAuth, depth + 1, timeoutMs);
      } catch { /* Preserve the safe metadata error below. */ }
    }
    const contentType = response.headers.get('content-type')?.split(';', 1)[0].trim() || 'unknown';
    const host = (() => { try { return new URL(url).host; } catch { return 'unknown'; } })();
    throw new Error(`${invalidImageError().message}（来源 ${host}，HTTP ${response.status}，Content-Type ${contentType}）`);
  }
  return { buffer, mime, ext: imageExtension(mime) };
}

/** Read and validate a provider image using the same trusted-host rules as local archival. */
export async function loadGeneratedImageBuffer(url: string, downloadAuth?: ImageDownloadAuth, timeoutMs = GENERATED_IMAGE_DOWNLOAD_TIMEOUT_MS) {
  return readImageBuffer(url, downloadAuth, 0, timeoutMs);
}

export async function persistGeneratedImages(images: GeneratedImage[], configuredPath?: string, downloadAuth?: ImageDownloadAuth) {
  const requestedRoot = path.resolve(configuredPath?.trim() || configuredRoot());
  const defaultRoot = path.resolve(getDefaultStoragePath());
  let root: string;
  try {
    root = await ensureImageStorageDirectory(requestedRoot);
  } catch (error) {
    if (requestedRoot === defaultRoot) throw error;
    root = await ensureImageStorageDirectory(defaultRoot);
  }
  const writtenFiles: string[] = [];
  const failures: string[] = [];
  const saveUrl = async (url: string, index: number, label: string) => {
    try {
      const loaded = await readImageBuffer(url, downloadAuth);
      const name = `${Date.now()}-${randomUUID()}.${loaded.ext}`;
      const file = path.join(root, name);
      await writeDurableMediaFile(file, loaded.buffer);
      writtenFiles.push(file);
      return { url: `/api/storage/file?name=${encodeURIComponent(name)}` };
    } catch (error) {
      const message = error instanceof Error ? error.message : '未知错误';
      failures.push(`${label}：${message}`);
      return null;
    }
  };
  const saved = await Promise.all(images.map(async (image, index) => {
    let layerSet = image.layerSet;
    if (layerSet?.layers.length) {
      const layers = await Promise.all(layerSet.layers.map(async (layer, layerIndex) => {
        const savedLayer = await saveUrl(layer.url, index, `第 ${index + 1} 张作品的图层「${layer.name || layerIndex + 1}」`);
        return savedLayer ? { ...layer, url: savedLayer.url } : null;
      }));
      if (layers.some((layer) => !layer)) return null;
      layerSet = { ...layerSet, layers: layers as NonNullable<typeof layerSet>['layers'] };
    }
    const savedImage = await saveUrl(image.url, index, `第 ${index + 1} 张`);
    return savedImage ? { ...image, url: savedImage.url, ...(layerSet ? { layerSet } : {}) } : null;
  }));
  if (failures.length) {
    await Promise.all(writtenFiles.map((file) => rm(file, { force: true }).catch(() => undefined)));
    if (requestedRoot !== defaultRoot && path.resolve(root) !== defaultRoot) {
      return persistGeneratedImages(images, defaultRoot, downloadAuth);
    }
    throw new Error(`本地图片保存失败：${failures.join('；')}`);
  }
  return { images: saved.filter((image): image is GeneratedImage => image !== null), path: root };
}

export function resolveStoredFile(root: string, name: string) {
  const base = path.resolve(root || configuredRoot());
  const target = path.resolve(base, name);
  if (target !== base && !target.startsWith(`${base}${path.sep}`)) return null;
  return target;
}

export function resolveStoredFileWithFallback(root: string, name: string, cwd = process.cwd()) {
  const candidates = getStorageRoots(root, cwd).map((candidate) => resolveStoredFile(candidate, name)).filter(Boolean) as string[];
  for (const candidate of candidates) if (existsSync(candidate)) return candidate;
  return candidates[0] || null;
}

export async function resolveStoredImageReference(reference: string, configuredPath?: string) {
  if (reference.startsWith('data:image/') || /^https?:\/\//i.test(reference)) return reference;
  if (!reference.startsWith('/api/storage/file?')) return reference;
  const name = new URL(reference, 'http://sanmao.local').searchParams.get('name') || '';
  const result = await readMediaWithFallback(getStorageRoots(configuredPath), name, resolveStoredFile, async (file) => {
    const data = await readFile(file);
    const image = await inspectStoredImage(data);
    return image ? `data:${image.mime};base64,${data.toString('base64')}` : null;
  });
  if (result.ok) return result.value;
  if (result.reason === 'unavailable') throw new Error('原图文件暂时无法读取，请稍后重试');
  throw new Error('无法读取原图文件，请重新选择图片后再试');
}
