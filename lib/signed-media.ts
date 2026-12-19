import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Agent } from 'undici';
import sharp from 'sharp';
import { resolveStoredFileWithFallback } from './image-storage';
import { resolveStoredVideoFileWithFallback } from './video-storage';
import { resolveStoredAudioFileWithFallback } from './audio-storage';
import { resolveLocalDataDir, resolveProviderConfigDir } from './data-paths';
import { isSqliteActive } from './database/sqlite';
import { readAuthoritativeProviderSettings } from './repositories/server-provider-config';
import { renameWithRetry, withFileLock } from './file-lock';

export const AGNES_PUBLIC_MEDIA_URL_REQUIRED = 'AGNES_PUBLIC_MEDIA_URL_REQUIRED';
export const AGNES_PUBLIC_MEDIA_URL_INVALID = 'AGNES_PUBLIC_MEDIA_URL_INVALID';
export const AGNES_MEDIA_RELAY_REQUIRED = 'AGNES_MEDIA_RELAY_REQUIRED';
export const AGNES_MEDIA_RELAY_UNAVAILABLE = 'AGNES_MEDIA_RELAY_UNAVAILABLE';
export const AGNES_MEDIA_RELAY_REJECTED = 'AGNES_MEDIA_RELAY_REJECTED';
export const AGNES_MEDIA_TTL_MS = 30 * 60 * 1000;
// Generic names are used by the provider-agnostic relay. The Agnes names
// above remain exported for compatibility with existing local state and
// integrations.
export const PUBLIC_MEDIA_URL_REQUIRED = AGNES_PUBLIC_MEDIA_URL_REQUIRED;
export const PUBLIC_MEDIA_URL_INVALID = AGNES_PUBLIC_MEDIA_URL_INVALID;
export const MEDIA_RELAY_REQUIRED = AGNES_MEDIA_RELAY_REQUIRED;
export const MEDIA_RELAY_UNAVAILABLE = AGNES_MEDIA_RELAY_UNAVAILABLE;
export const MEDIA_RELAY_REJECTED = AGNES_MEDIA_RELAY_REJECTED;
export const PUBLIC_MEDIA_TTL_MS = AGNES_MEDIA_TTL_MS;
const MEDIA_KINDS = new Set(['image', 'video', 'audio']);
const MIME_PATTERN = /^(image|video|audio)\/[a-z0-9.+-]+$/i;
const RELAY_AUDIO_MIME_TYPES = new Set(['audio/mpeg', 'audio/wav', 'audio/ogg', 'audio/flac', 'audio/aac', 'audio/mp4']);
const RELAY_VIDEO_MIME_TYPES = new Set(['video/mp4', 'video/quicktime', 'video/webm']);
const SUPPORTED_RELAY_MIME_TYPES = new Set([
  'image/jpeg', 'image/png', 'image/webp', 'image/gif',
  ...RELAY_AUDIO_MIME_TYPES,
  'audio/x-wav', 'audio/x-m4a', 'audio/m4a', 'audio/x-flac', 'audio/oga', 'audio/x-aac',
  ...RELAY_VIDEO_MIME_TYPES,
  'video/x-m4v',
]);
const CANGYUAN_REFERENCE_IMAGE_MAX_BYTES = 30 * 1024 * 1024;
const RELAY_VIDEO_MAX_BYTES = 25 * 1024 * 1024;
let manifestMutationChain: Promise<unknown> = Promise.resolve();
const RELAY_CACHE_SKEW_MS = 15_000;
const RELAY_UPLOAD_CACHE_MAX = 128;
const RELAY_UPLOAD_TIMEOUT_MS = 30_000;
const RELAY_PRIMARY_UPLOAD_TIMEOUT_MS = 30_000;
const RELAY_IMAGE_MAX_BYTES = 30 * 1024 * 1024;
const INLINE_IMAGE_FALLBACK_MAX_BYTES = 8 * 1024 * 1024;
const RELAY_FAILURE_COOLDOWN_MS = 60_000;
const RELAY_FAILURE_COOLDOWN_MAX = 128;
const RELAY_STATUS_PROBE_TIMEOUT_MS = 4_000;
const AUTOMATIC_RELAY_WAIT_MS = 15_000;
const AUTOMATIC_RELAY_RECOVERY_WAIT_MS = 120_000;
const AUTOMATIC_RELAY_POLL_MS = 250;
type RelayFetchInit = RequestInit & { dispatcher?: Agent };

type RelayUploadResult = { url: string; expiresAt?: string };
type RelayUploadCacheEntry = { url: string; expiresAt: number };

// One user action can send the same local image to the vision model and then
// to the video model. Reuse the signed URL and coalesce concurrent uploads so
// those internal steps do not consume one relay quota slot each.
const relayUploadCache = new Map<string, RelayUploadCacheEntry>();
const relayUploadInFlight = new Map<string, Promise<RelayUploadResult>>();
const relayFailureUntil = new Map<string, number>();

type MediaManifestEntry = {
  id: string;
  filename: string;
  mime: string;
  kind: 'image' | 'video' | 'audio';
  expiresAt: number;
};

type MediaManifest = Record<string, MediaManifestEntry>;

export class PublicMediaError extends Error {
  code: string;
  constructor(message: string, code = AGNES_PUBLIC_MEDIA_URL_REQUIRED) {
    super(message);
    this.name = 'PublicMediaError';
    this.code = code;
  }
}

// Compatibility class for callers that imported the old Agnes-specific name.
export class AgnesMediaError extends PublicMediaError {}

function dataDir() { return resolveLocalDataDir(); }
function mediaDir() { return path.join(dataDir(), 'agnes-media'); }
function manifestPath() { return path.join(mediaDir(), 'manifest.json'); }
function secretPath() { return path.join(mediaDir(), 'signing.key'); }

async function configuredStorageRoot(kind: 'image' | 'video' | 'audio') {
  const environmentRoot = kind === 'image'
    ? process.env.SANMAO_IMAGE_STORAGE_PATH
    : kind === 'video'
      ? process.env.SANMAO_VIDEO_STORAGE_PATH
      : process.env.SANMAO_AUDIO_STORAGE_PATH;
  if (environmentRoot?.trim()) return environmentRoot.trim();
  if (isSqliteActive()) {
    const settings = readAuthoritativeProviderSettings();
    const configured = settings?.[
      kind === 'image' ? 'imageStoragePath' : kind === 'video' ? 'videoStoragePath' : 'audioStoragePath'
    ];
    return typeof configured === 'string' ? configured.trim() : '';
  }
  try {
    const state = JSON.parse(await readFile(path.join(resolveProviderConfigDir(), 'state.json'), 'utf8')) as { settings?: Record<string, unknown> };
    const configured = state.settings?.[
      kind === 'image' ? 'imageStoragePath' : kind === 'video' ? 'videoStoragePath' : 'audioStoragePath'
    ];
    return typeof configured === 'string' ? configured.trim() : '';
  } catch { return ''; }
}

function cleanMime(value: string) {
  return String(value || '').split(';', 1)[0].trim().toLowerCase();
}

function extensionForMime(mime: string) {
  const value = cleanMime(mime);
  if (value === 'image/jpeg') return 'jpg';
  if (value === 'image/svg+xml') return 'svg';
  if (value === 'image/webp') return 'webp';
  if (value === 'video/webm') return 'webm';
  if (value === 'video/quicktime') return 'mov';
  if (value === 'audio/mpeg') return 'mp3';
  if (value === 'audio/wav' || value === 'audio/x-wav') return 'wav';
  if (value === 'audio/ogg') return 'ogg';
  return value.split('/')[1]?.replace(/[^a-z0-9]/gi, '').slice(0, 12) || 'bin';
}

function parseDataUrl(value: string) {
  const match = String(value || '').match(/^data:([^;,]+)(;base64)?,([\s\S]*)$/i);
  if (!match) return null;
  const mime = cleanMime(match[1]);
  try {
    const data = match[2] ? Buffer.from(match[3].replace(/\s/g, ''), 'base64') : Buffer.from(decodeURIComponent(match[3]), 'utf8');
    return { mime, data };
  } catch { return null; }
}

function publicBaseUrl() {
  return String(process.env.SANMAO_PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
}

function automaticRelayFailoverEnabled() {
  return process.env.SANMAO_RELAY_MODE === '1' || process.env.SANMAO_RELAY_FAILOVER_ENABLED === '1';
}

function runningRelayUrl() {
  if (!automaticRelayFailoverEnabled()) return '';
  try {
    const file = path.join(dataDir(), 'free-relay', 'public-url.txt');
    const value = readFileSync(file, 'utf8').trim().replace(/\/+$/, '');
    return isUsablePublicBaseUrl(value) ? value : '';
  } catch { return ''; }
}

function defaultMediaRelayUrl() {
  const value = String(process.env.SANMAO_DEFAULT_MEDIA_RELAY_URL || '').trim().replace(/\/+$/, '');
  return isUsablePublicBaseUrl(value) ? value : '';
}

function mediaRelayUrl() {
  if (automaticRelayFailoverEnabled()) return defaultMediaRelayUrl() || runningRelayUrl();
  return String(process.env.SANMAO_MEDIA_RELAY_URL || defaultMediaRelayUrl()).trim().replace(/\/+$/, '');
}

function relayCandidates(primary = '') {
  const values = [primary];
  if (automaticRelayFailoverEnabled()) {
    values.push(defaultMediaRelayUrl(), runningRelayUrl());
  } else {
    values.push(mediaRelayUrl());
  }
  return [...new Set(values.map((value) => String(value || '').trim().replace(/\/+$/, '')).filter(Boolean))];
}

function relayIsCoolingDown(relay: string) {
  if (!automaticRelayFailoverEnabled()) return false;
  const until = relayFailureUntil.get(relay) || 0;
  if (until <= Date.now()) {
    relayFailureUntil.delete(relay);
    return false;
  }
  return true;
}

function markRelayFailure(relay: string) {
  if (!automaticRelayFailoverEnabled()) return;
  const now = Date.now();
  for (const [candidate, until] of relayFailureUntil) if (until <= now) relayFailureUntil.delete(candidate);
  if (!relayFailureUntil.has(relay) && relayFailureUntil.size >= RELAY_FAILURE_COOLDOWN_MAX) {
    const oldest = relayFailureUntil.keys().next().value;
    if (oldest !== undefined) relayFailureUntil.delete(oldest);
  }
  relayFailureUntil.set(relay, now + RELAY_FAILURE_COOLDOWN_MS);
}

function clearRelayFailure(relay: string) {
  relayFailureUntil.delete(relay);
}

function invalidateRunningRelayUrl(relay: string) {
  if (!automaticRelayFailoverEnabled()) return;
  try {
    const file = path.join(dataDir(), 'free-relay', 'public-url.txt');
    if (readFileSync(file, 'utf8').trim().replace(/\/+$/, '') === relay) rmSync(file, { force: true });
  } catch {}
}

function relayPublicBaseUrl() {
  if (process.env.SANMAO_RELAY_MODE === '1') return runningRelayUrl();
  return String(process.env.SANMAO_RELAY_PUBLIC_BASE_URL || process.env.SANMAO_PUBLIC_BASE_URL || '').trim().replace(/\/+$/, '');
}

async function waitForAutomaticRelay(timeoutMs = AUTOMATIC_RELAY_WAIT_MS) {
  if (process.env.SANMAO_RELAY_MODE !== '1' || publicBaseUrl()) return '';
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const relay = runningRelayUrl();
    if (relay && await publicRelayReachable(relay)) return relay;
    await new Promise((resolve) => setTimeout(resolve, AUTOMATIC_RELAY_POLL_MS));
  }
  return '';
}

function isPrivateOrLocalHostname(hostname: string) {
  const value = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (value === 'localhost' || value.endsWith('.local') || value === '::1' || value === '0.0.0.0') return true;
  if (/^127\./.test(value) || /^10\./.test(value) || /^192\.168\./.test(value) || /^169\.254\./.test(value)) return true;
  const ipv4 = value.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (!ipv4) return false;
  const [, first, second] = ipv4.map(Number);
  return first === 172 && second >= 16 && second <= 31;
}

function isLocalHttpUrl(value: string) {
  try {
    const parsed = new URL(value);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && isPrivateOrLocalHostname(parsed.hostname);
  } catch { return false; }
}

function isUsablePublicBaseUrl(value: string) {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password && !isPrivateOrLocalHostname(parsed.hostname);
  } catch { return false; }
}

async function fetchRelayResponse(input: string, init: RequestInit) {
  let hostname = '';
  try { hostname = new URL(input).hostname.toLowerCase(); } catch {}
  if (!hostname.endsWith('.trycloudflare.com')) return fetch(input, init);

  // The launcher enables Node's system-proxy dispatcher before this process
  // starts. Updating NO_PROXY after discovering a Quick Tunnel URL is too late:
  // that dispatcher has already captured its bypass list. An explicit direct
  // Undici Agent keeps only this temporary media route off the system proxy.
  const dispatcher = new Agent({ connections: 1 });
  try {
    const response = await fetch(input, { ...init, dispatcher } as RelayFetchInit);
    const body = new Uint8Array(await response.arrayBuffer());
    return new Response(body, {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  } finally {
    await dispatcher.close().catch(() => undefined);
  }
}

async function publicRelayReachable(relay: string, timeoutMs = 10_000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchRelayResponse(`${relay}/api/health`, { cache: 'no-store', signal: controller.signal });
    if (!response.ok) return false;
    const payload = await response.json().catch(() => null) as { service?: unknown; ok?: unknown } | null;
    return payload?.service === 'sanmao-ai-studio' && payload.ok === true;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

function assertUsablePublicBaseUrl(value: string, code = AGNES_PUBLIC_MEDIA_URL_INVALID) {
  if (!isUsablePublicBaseUrl(value)) {
    throw new PublicMediaError('图片中转服务地址无效：必须是外网可访问的 HTTPS 地址。', code);
  }
  return value;
}

async function readManifest(): Promise<MediaManifest> {
  try {
    const value = JSON.parse(await readFile(manifestPath(), 'utf8'));
    return value && typeof value === 'object' ? value as MediaManifest : {};
  } catch { return {}; }
}

async function writeManifest(manifest: MediaManifest) {
  await mkdir(mediaDir(), { recursive: true });
  const temporary = `${manifestPath()}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temporary, `${JSON.stringify(manifest, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
  try {
    await renameWithRetry(temporary, manifestPath());
  } finally {
    await rm(temporary, { force: true }).catch(() => undefined);
  }
}

async function mutateManifest<T>(fn: (manifest: MediaManifest) => Promise<T> | T) {
  const operation = manifestMutationChain.then(async () => {
    return withFileLock(manifestPath(), async () => {
      const manifest = await readManifest();
      const result = await fn(manifest);
      await writeManifest(manifest);
      return result;
    });
  });
  manifestMutationChain = operation.then(() => undefined, () => undefined);
  return operation;
}

async function signingKey() {
  const configured = String(process.env.SANMAO_MEDIA_SIGNING_KEY || process.env.SANMAO_MASTER_KEY || '').trim();
  if (configured) return configured;
  await mkdir(mediaDir(), { recursive: true });
  try { return (await readFile(secretPath(), 'utf8')).trim(); } catch {}
  const key = randomUUID() + randomUUID();
  try { await writeFile(secretPath(), `${key}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' }); } catch {}
  return (await readFile(secretPath(), 'utf8')).trim() || key;
}

function signature(payload: string, key: string) {
  return createHmac('sha256', key).update(payload).digest('base64url');
}

function tokenFor(entry: MediaManifestEntry, key: string) {
  const payload = `${entry.id}.${entry.expiresAt}`;
  return `${payload}.${signature(payload, key)}`;
}

function kindForMime(mime: string): 'image' | 'video' | 'audio' | null {
  const kind = cleanMime(mime).split('/', 1)[0];
  return MEDIA_KINDS.has(kind) ? kind as 'image' | 'video' | 'audio' : null;
}

export function isSupportedRelayMime(value: string) {
  return SUPPORTED_RELAY_MIME_TYPES.has(cleanMime(value));
}

async function validateRelayImage(data: Buffer, maximumBytes = RELAY_IMAGE_MAX_BYTES) {
  if (!data.length || data.byteLength > maximumBytes) {
    throw new PublicMediaError(`图片不能超过 ${Math.round(maximumBytes / 1024 / 1024)} MiB（本站中转限制）。`, MEDIA_RELAY_REJECTED);
  }
  const metadata = await sharp(data, { failOn: 'error' }).metadata().catch(() => null);
  const mime = metadata?.format === 'jpeg' ? 'image/jpeg'
    : metadata?.format === 'png' ? 'image/png'
      : metadata?.format === 'webp' ? 'image/webp'
        : metadata?.format === 'gif' ? 'image/gif'
          : '';
  if (!mime) throw new PublicMediaError('只支持 JPG、PNG、WebP 或 GIF 图片。', 'AGNES_MEDIA_TYPE_NOT_ALLOWED');
  return mime;
}

function validateRelayVideo(data: Buffer, mime: string) {
  if (!data.length || data.byteLength > RELAY_VIDEO_MAX_BYTES) {
    throw new PublicMediaError('视频不能超过 25 MiB（本站上传限制）。', MEDIA_RELAY_REJECTED);
  }
  const isIsoBmff = data.byteLength >= 12 && data.toString('ascii', 4, 8) === 'ftyp';
  const isWebm = data.byteLength >= 4 && data[0] === 0x1a && data[1] === 0x45 && data[2] === 0xdf && data[3] === 0xa3;
  if (!RELAY_VIDEO_MIME_TYPES.has(mime)
    || ((mime === 'video/mp4' || mime === 'video/quicktime') && !isIsoBmff)
    || (mime === 'video/webm' && !isWebm)) {
    throw new PublicMediaError('视频仅支持有效的 MP4、MOV 或 WebM 文件。', 'AGNES_MEDIA_TYPE_NOT_ALLOWED');
  }
}

function safeMediaFile(filename: unknown) {
  if (typeof filename !== 'string' || !filename || path.basename(filename) !== filename) return null;
  const root = path.resolve(mediaDir());
  const file = path.resolve(root, filename);
  return file.startsWith(`${root}${path.sep}`) ? file : null;
}

async function localReferencePath(value: string, kind: 'image' | 'video' | 'audio') {
  let parsed: URL;
  try { parsed = new URL(value, 'http://sanmao.local'); } catch { return null; }
  const name = parsed.searchParams.get('name') || '';
  if (!name || name.includes('\0')) return null;
  if (parsed.pathname === '/api/storage/file' && kind === 'image') {
    return resolveStoredFileWithFallback(await configuredStorageRoot(kind), name);
  }
  if (parsed.pathname === '/api/storage/video' && kind === 'video') {
    return resolveStoredVideoFileWithFallback(await configuredStorageRoot(kind), name);
  }
  if (parsed.pathname === '/api/storage/audio' && kind === 'audio') {
    return resolveStoredAudioFileWithFallback(await configuredStorageRoot(kind), name);
  }
  return null;
}

async function loadLocalReference(value: string, kind: 'image' | 'video' | 'audio') {
  const file = await localReferencePath(value, kind);
  if (!file || !existsSync(file)) return null;
  const data = await readFile(file);
  const extension = path.extname(file).toLowerCase();
  const mime = kind === 'image'
    ? extension === '.jpg' || extension === '.jpeg' ? 'image/jpeg' : extension === '.webp' ? 'image/webp' : 'image/png'
    : kind === 'video'
      ? extension === '.webm' ? 'video/webm' : extension === '.mov' ? 'video/quicktime' : 'video/mp4'
      : extension === '.wav' ? 'audio/wav' : extension === '.ogg' ? 'audio/ogg' : 'audio/mpeg';
  return { data, mime };
}

export async function getInlineImageFallbackDataUrl(value: string) {
  const input = String(value || '').trim();
  if (!input) return null;
  let loaded = parseDataUrl(input);
  if (!loaded) loaded = await loadLocalReference(input, 'image');
  if (!loaded || loaded.data.byteLength > INLINE_IMAGE_FALLBACK_MAX_BYTES) return null;
  const mime = await validateRelayImage(loaded.data, INLINE_IMAGE_FALLBACK_MAX_BYTES);
  return 'data:' + mime + ';base64,' + loaded.data.toString('base64');
}

export async function cleanupExpiredMedia(now = Date.now()) {
  return mutateManifest(async (manifest) => {
    const remaining: MediaManifest = {};
    for (const [id, entry] of Object.entries(manifest)) {
      if (!entry || entry.expiresAt <= now || entry.id !== id) {
        const file = safeMediaFile(entry?.filename);
        if (file) await rm(file, { force: true }).catch(() => undefined);
      } else remaining[id] = entry;
    }
    const removed = Object.keys(manifest).length - Object.keys(remaining).length;
    for (const id of Object.keys(manifest)) if (!remaining[id]) delete manifest[id];
    return { removed, remaining: Object.keys(remaining).length };
  });
}

export const cleanupExpiredAgnesMedia = cleanupExpiredMedia;

export async function storeSignedMedia(data: Buffer, mime: string, kind: 'image' | 'video' | 'audio', options: { ttlMs?: number; publicBase?: string; pathPrefix?: string } = {}) {
  const clean = cleanMime(mime);
  if (!MIME_PATTERN.test(clean) || kindForMime(clean) !== kind) throw new PublicMediaError('只允许上传与媒体类型匹配的图片、视频或音频文件。', 'AGNES_MEDIA_TYPE_NOT_ALLOWED');
  const base = assertUsablePublicBaseUrl(String(options.publicBase || relayPublicBaseUrl()).trim().replace(/\/+$/, ''));
  const id = randomUUID();
  const expiresAt = Date.now() + Math.max(60_000, Math.min(24 * 60 * 60 * 1000, Number(options.ttlMs) || AGNES_MEDIA_TTL_MS));
  const filename = `${id}.${extensionForMime(clean)}`;
  await mkdir(mediaDir(), { recursive: true });
  await writeFile(path.join(mediaDir(), filename), data, { flag: 'wx', mode: 0o600 });
  const entry: MediaManifestEntry = { id, filename, mime: clean, kind, expiresAt };
  await mutateManifest((manifest) => { manifest[id] = entry; });
  const key = await signingKey();
  const token = tokenFor(entry, key);
  await cleanupExpiredMedia();
  const prefix = String(options.pathPrefix || '/api/media').replace(/\/+$/, '');
  return { url: `${base}${prefix}/${encodeURIComponent(token)}`, expiresAt, bytes: data.byteLength, mime: clean, kind };
}

export const storeSignedAgnesMedia = storeSignedMedia;

function relayUploadDigest(data: Buffer, mime: string, kind: 'image' | 'video' | 'audio') {
  return `${kind}:${cleanMime(mime)}:${createHash('sha256').update(data).digest('hex')}`;
}

function relayUploadCacheKey(relay: string, digest: string) {
  return `${relay}|${digest}`;
}

function relayUploadExpiry(result: RelayUploadResult) {
  if (!result.expiresAt) return Date.now() + PUBLIC_MEDIA_TTL_MS;
  const parsed = Date.parse(result.expiresAt);
  return Number.isFinite(parsed) && parsed > Date.now() + RELAY_CACHE_SKEW_MS ? parsed : null;
}

function cacheRelayUpload(key: string, entry: RelayUploadCacheEntry) {
  relayUploadCache.delete(key);
  relayUploadCache.set(key, entry);
  while (relayUploadCache.size > RELAY_UPLOAD_CACHE_MAX) {
    const oldest = relayUploadCache.keys().next().value;
    if (oldest === undefined) break;
    relayUploadCache.delete(oldest);
  }
}

async function uploadToPublicMediaRelayUncached(data: Buffer, mime: string, kind: 'image' | 'video' | 'audio', relay: string, recoveryWaitMs = AUTOMATIC_RELAY_RECOVERY_WAIT_MS): Promise<RelayUploadResult> {
  const uploadToken = String(process.env.SANMAO_MEDIA_RELAY_UPLOAD_TOKEN || '').trim();
  const attempted = new Set<string>();
  // The shared relay is only the primary route in automatic mode. A local
  // quick tunnel may already be running as a standby route; try it after a
  // network failure instead of spending all retries on the same dead host.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const candidates = relayCandidates(relay);
    const candidate = candidates.find((value) => !attempted.has(value) && !relayIsCoolingDown(value))
      || (automaticRelayFailoverEnabled() ? '' : candidates.find((value) => !relayIsCoolingDown(value)))
      || '';
    if (!candidate) {
      break;
    }
    attempted.add(candidate);
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      const endpoint = assertUsablePublicBaseUrl(candidate, AGNES_MEDIA_RELAY_UNAVAILABLE);
      const blobBytes = new Uint8Array(data.byteLength);
      blobBytes.set(data);
      const useRawUpload = endpoint === defaultMediaRelayUrl();
      let body: FormData | Blob;
      const headers: Record<string, string> = {};
      // The shared Worker uses its own signing secret; this token belongs only to the local tunnel.
      if (uploadToken && !useRawUpload) headers['x-sanmao-relay-token'] = uploadToken;
      if (useRawUpload) {
        body = new Blob([blobBytes.buffer], { type: mime });
        headers['content-type'] = mime;
      } else {
        const form = new FormData();
        form.append('file', new Blob([blobBytes.buffer], { type: mime }), `agnes-input.${extensionForMime(mime)}`);
        form.append('kind', kind);
        body = form;
      }
      const controller = new AbortController();
      const timeoutMs = endpoint === defaultMediaRelayUrl() ? RELAY_PRIMARY_UPLOAD_TIMEOUT_MS : RELAY_UPLOAD_TIMEOUT_MS;
      timeout = setTimeout(() => controller.abort(), timeoutMs);
      const response = await fetchRelayResponse(`${endpoint}/api/relay/media`, {
        method: 'POST',
        ...(Object.keys(headers).length ? { headers } : {}),
        body,
        signal: controller.signal,
      });
      const payload = await response.json().catch(() => ({})) as { url?: unknown; expiresAt?: unknown; error?: unknown; code?: unknown };
      clearTimeout(timeout);
      timeout = undefined;
      if (!response.ok || typeof payload.url !== 'string') {
        const mediaLabel = kind === 'audio' ? '音频' : kind === 'video' ? '视频' : '图片';
        const message = typeof payload.error === 'string' ? payload.error : response.status === 429 ? '上传过于频繁，请稍后重试' : `${mediaLabel}不符合中转服务要求`;
        const sharedCapacityExhausted = endpoint === defaultMediaRelayUrl()
          && automaticRelayFailoverEnabled()
          && response.status === 429
          && typeof payload.error === 'string'
          && /(容量.*(?:用完|耗尽)|capacity.*(?:exhausted|exceeded|used up))/i.test(payload.error);
        if (sharedCapacityExhausted) {
          markRelayFailure(endpoint);
          continue;
        }
        if (response.status >= 400 && response.status < 500) throw new PublicMediaError(`${mediaLabel}暂时无法提交：${message}。`, MEDIA_RELAY_REJECTED);
        throw new Error(message);
      }
      const url = payload.url.trim();
      let parsed: URL;
      try { parsed = new URL(url); } catch { throw new Error('中转服务返回的媒体地址无效'); }
      if (!isUsablePublicBaseUrl(url) || parsed.origin !== new URL(endpoint).origin) throw new Error('中转服务返回的媒体地址不安全');
      clearRelayFailure(endpoint);
      return { url, expiresAt: typeof payload.expiresAt === 'string' ? payload.expiresAt : undefined };
    } catch (error) {
      if (timeout) clearTimeout(timeout);
      if (error instanceof PublicMediaError) throw error;
      markRelayFailure(candidate);
      invalidateRunningRelayUrl(candidate);
      if (attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 750 * (attempt + 1)));
        continue;
      }
      break;
    }
  }
  if (automaticRelayFailoverEnabled() && relay === defaultMediaRelayUrl() && !runningRelayUrl()) {
    const recoveredRelay = await waitForAutomaticRelay(recoveryWaitMs);
    if (recoveredRelay) return uploadToPublicMediaRelayUncached(data, mime, kind, recoveredRelay);
  }
  const mediaLabel = kind === 'audio' ? '音频' : kind === 'video' ? '视频' : '图片';
  throw new PublicMediaError(`${mediaLabel}暂时无法提交：自动中转服务不可用，请稍后重试；也可以在高级设置中配置自己的公网媒体地址。`, MEDIA_RELAY_UNAVAILABLE);
}

async function uploadToPublicMediaRelay(data: Buffer, mime: string, kind: 'image' | 'video' | 'audio', recoveryWaitMs = AUTOMATIC_RELAY_RECOVERY_WAIT_MS) {
  const relay = mediaRelayUrl();
  if (!relay) return null;

  const digest = relayUploadDigest(data, mime, kind);
  const cacheKey = relayUploadCacheKey(relay, digest);
  const now = Date.now();
  for (const [key, entry] of relayUploadCache) {
    if (entry.expiresAt <= now + RELAY_CACHE_SKEW_MS) relayUploadCache.delete(key);
  }
  const lookupKeys = [cacheKey];
  if (automaticRelayFailoverEnabled() && relayIsCoolingDown(relay)) {
    const fallback = runningRelayUrl();
    if (fallback && fallback !== relay) lookupKeys.push(relayUploadCacheKey(fallback, digest));
  }
  for (const key of lookupKeys) {
    const cached = relayUploadCache.get(key);
    if (cached && cached.expiresAt > now + RELAY_CACHE_SKEW_MS) {
      return { url: cached.url, expiresAt: new Date(cached.expiresAt).toISOString() };
    }
  }

  const existing = relayUploadInFlight.get(cacheKey);
  if (existing) return existing;

  const pending = uploadToPublicMediaRelayUncached(data, mime, kind, relay, recoveryWaitMs)
    .then((result) => {
      const expiresAt = relayUploadExpiry(result);
      if (!expiresAt) return result;
      const entry = { url: result.url, expiresAt };
      let successfulRelay = relay;
      try { successfulRelay = new URL(result.url).origin; } catch {}
      const cacheOwner = automaticRelayFailoverEnabled() && successfulRelay !== relay ? successfulRelay : relay;
      cacheRelayUpload(relayUploadCacheKey(cacheOwner, digest), entry);
      return { url: result.url, expiresAt: new Date(expiresAt).toISOString() };
    })
    .finally(() => relayUploadInFlight.delete(cacheKey));
  relayUploadInFlight.set(cacheKey, pending);
  return pending;
}

export function getPublicMediaTransportStatus() {
  const relay = mediaRelayUrl();
  const publicBase = publicBaseUrl();
  return {
    mode: relay ? 'relay' : publicBase ? 'self-hosted' : 'unavailable',
    relayConfigured: Boolean(relay),
    publicBaseConfigured: Boolean(publicBase),
  } as const;
}

/**
 * Return transport status with a short live probe for the automatically
 * managed relay. A quick-tunnel URL can remain on disk after cloudflared has
 * lost its edge connection, so configuration alone is not a health signal.
 */
export async function getPublicMediaTransportStatusLive() {
  const status = getPublicMediaTransportStatus();
  const relay = mediaRelayUrl();
  if (!relay) return status;
  const candidates = relayCandidates(relay);
  const probes = await Promise.all(candidates.map(async (candidate) => ({
    relay: candidate,
    reachable: await publicRelayReachable(candidate, RELAY_STATUS_PROBE_TIMEOUT_MS),
  })));
  const activeRelay = probes.find((probe) => probe.reachable)?.relay || relay;
  const reachable = probes.some((probe) => probe.reachable);
  return {
    ...status,
    mode: reachable ? 'relay' : 'unavailable',
    relayConfigured: true,
    publicUrl: activeRelay,
    reachable,
  } as const;
}

export const getAgnesMediaTransportStatus = getPublicMediaTransportStatus;

export async function preparePublicMediaUrl(
  value: string,
  kind: 'image' | 'video' | 'audio',
  ttlMs = AGNES_MEDIA_TTL_MS,
  options: { automaticRecoveryWaitMs?: number } = {},
) {
  const input = String(value || '').trim();
  if (!input) return input;
  let loaded: { data: Buffer; mime: string } | null = null;
  if (/^https?:\/\//i.test(input) && !isLocalHttpUrl(input)) return input;
  loaded = parseDataUrl(input);
  if (!loaded) loaded = await loadLocalReference(input, kind);
  if (!loaded) throw new PublicMediaError('当前服务商需要可公开访问的媒体地址；请提供有效的本地媒体或公网 URL。');
  const mime = cleanMime(loaded.mime);
  if (!MIME_PATTERN.test(mime) || kindForMime(mime) !== kind) throw new PublicMediaError('当前服务商只接受与媒体类型匹配的图片、视频或音频文件。', 'AGNES_MEDIA_TYPE_NOT_ALLOWED');
  const recoveryWaitMs = Number.isFinite(options.automaticRecoveryWaitMs)
    ? Math.max(0, Math.min(AUTOMATIC_RELAY_RECOVERY_WAIT_MS, Number(options.automaticRecoveryWaitMs)))
    : AUTOMATIC_RELAY_RECOVERY_WAIT_MS;
  const configuredRelay = mediaRelayUrl();
  if (kind === 'image' && defaultMediaRelayUrl() && configuredRelay) {
    const relayMime = await validateRelayImage(loaded.data);
    const uploaded = await uploadToPublicMediaRelay(loaded.data, relayMime, kind, recoveryWaitMs);
    if (uploaded) return uploaded.url;
  }
  if (kind === 'image' && automaticRelayFailoverEnabled()) {
    const configuredBase = publicBaseUrl();
    const relay = configuredBase ? '' : await waitForAutomaticRelay(recoveryWaitMs);
    const base = configuredBase || relay;
    if (!base) throw new PublicMediaError('图片暂时无法提交：自动中转服务不可用，请稍后重试；也可以在高级设置中配置自己的公网图片地址。', MEDIA_RELAY_UNAVAILABLE);
    const relayMime = await validateRelayImage(loaded.data);
    const stored = await storeSignedMedia(loaded.data, relayMime, kind, {
      ttlMs,
      publicBase: base,
      pathPrefix: configuredBase ? '/api/media' : '/api/relay/media',
    });
    return stored.url;
  }

  const relay = mediaRelayUrl();
  if (relay && kind === 'image') {
    const uploaded = await uploadToPublicMediaRelay(loaded.data, mime, kind, recoveryWaitMs);
    if (uploaded) return uploaded.url;
  }
  const base = publicBaseUrl();
  if (!base) throw new PublicMediaError('图片暂时无法提交：应用的自动中转服务尚未连接。请稍后重试，或在高级设置中配置自己的公网图片地址。', MEDIA_RELAY_REQUIRED);
  assertUsablePublicBaseUrl(base);
  const stored = await storeSignedMedia(loaded.data, mime, kind, { ttlMs, publicBase: base, pathPrefix: '/api/media' });
  return stored.url;
}

export async function preparePublicMediaBytes(data: Buffer, mimeValue: string, kind: 'image' | 'video' | 'audio', ttlMs = AGNES_MEDIA_TTL_MS): Promise<{ url: string; expiresAt?: string }> {
  if (!Buffer.isBuffer(data) || data.byteLength === 0) throw new PublicMediaError('没有收到有效的媒体文件。', 'AGNES_MEDIA_TYPE_NOT_ALLOWED');
  const mime = cleanMime(mimeValue);
  if (!MIME_PATTERN.test(mime) || kindForMime(mime) !== kind) throw new PublicMediaError('文件格式与媒体类型不匹配。', 'AGNES_MEDIA_TYPE_NOT_ALLOWED');
  if (kind === 'image') await validateRelayImage(data, CANGYUAN_REFERENCE_IMAGE_MAX_BYTES);
  if (kind === 'audio' && (data.byteLength > 50 * 1024 * 1024 || !RELAY_AUDIO_MIME_TYPES.has(mime))) {
    throw new PublicMediaError('音频仅支持 MP3、WAV、OGG、FLAC、AAC 或 M4A，且不能超过 50 MiB（本站中转限制）。', 'AGNES_MEDIA_TYPE_NOT_ALLOWED');
  }
  if (kind === 'video') validateRelayVideo(data, mime);

  const defaultRelay = defaultMediaRelayUrl();
  const relay = mediaRelayUrl();
  if (kind === 'image' && defaultRelay && relay) {
    const relayMime = await validateRelayImage(data, CANGYUAN_REFERENCE_IMAGE_MAX_BYTES);
    const uploaded = await uploadToPublicMediaRelay(data, relayMime, kind);
    if (uploaded) return uploaded;
  }
  if (kind === 'image' && process.env.SANMAO_RELAY_MODE === '1') {
    const configuredBase = publicBaseUrl();
    const automaticRelay = configuredBase ? '' : await waitForAutomaticRelay(AUTOMATIC_RELAY_RECOVERY_WAIT_MS);
    const base = configuredBase || automaticRelay;
    if (!base) throw new PublicMediaError('图片暂时无法提交：自动中转服务不可用，请稍后重试；也可以配置自己的公网图片地址。', MEDIA_RELAY_UNAVAILABLE);
    const relayMime = await validateRelayImage(data, CANGYUAN_REFERENCE_IMAGE_MAX_BYTES);
    const stored = await storeSignedMedia(data, relayMime, kind, {
      ttlMs,
      publicBase: base,
      pathPrefix: configuredBase ? '/api/media' : '/api/media',
    });
    return { url: stored.url, expiresAt: new Date(stored.expiresAt).toISOString() };
  }
  if (kind === 'image' && relay) {
    const uploaded = await uploadToPublicMediaRelay(data, mime, kind);
    if (uploaded) return uploaded;
  }
  if ((kind === 'audio' || kind === 'video') && relay && (process.env.SANMAO_RELAY_MODE !== '1' || defaultRelay)) {
    const uploaded = await uploadToPublicMediaRelay(data, mime, kind);
    if (uploaded) return uploaded;
  }
  if ((kind === 'audio' || kind === 'video') && automaticRelayFailoverEnabled() && !defaultRelay) {
    const configuredBase = publicBaseUrl();
    const automaticRelay = configuredBase ? '' : await waitForAutomaticRelay(AUTOMATIC_RELAY_RECOVERY_WAIT_MS);
    const base = configuredBase || automaticRelay;
    if (!base) throw new PublicMediaError(`${kind === 'video' ? '视频' : '音频'}中转服务未连接，请检查公网媒体中转状态后重试。`, MEDIA_RELAY_UNAVAILABLE);
    const stored = await storeSignedMedia(data, mime, kind, { ttlMs, publicBase: base, pathPrefix: '/api/media' });
    return { url: stored.url, expiresAt: new Date(stored.expiresAt).toISOString() };
  }
  const base = publicBaseUrl();
  if (!base) {
    const label = kind === 'audio' ? '音频' : kind === 'video' ? '视频' : '图片';
    throw new PublicMediaError(`${label}暂时无法提交：应用的公网媒体中转尚未连接，请稍后重试或配置公网媒体地址。`, MEDIA_RELAY_REQUIRED);
  }
  assertUsablePublicBaseUrl(base);
  const stored = await storeSignedMedia(data, mime, kind, { ttlMs, publicBase: base, pathPrefix: '/api/media' });
  return { url: stored.url, expiresAt: new Date(stored.expiresAt).toISOString() };
}

// Kept as a compatibility alias for existing Agnes integrations and backups.
export const prepareAgnesMediaUrl = preparePublicMediaUrl;

export async function preparePublicMediaUrls(values: string[], kind: 'image' | 'video' | 'audio') {
  return Promise.all(values.map((value) => preparePublicMediaUrl(value, kind)));
}

export const prepareAgnesMediaUrls = preparePublicMediaUrls;

export async function readSignedMedia(token: string) {
  await cleanupExpiredMedia();
  let decoded = '';
  try { decoded = decodeURIComponent(String(token || '')); } catch { return null; }
  const parts = decoded.split('.');
  if (parts.length !== 3 || !/^[A-Za-z0-9_-]+$/.test(parts[0]) || !/^\d+$/.test(parts[1])) return null;
  const [id, expiresRaw, provided] = parts;
  const expiresAt = Number(expiresRaw);
  if (!id || !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) return null;
  const key = await signingKey();
  const expected = signature(`${id}.${expiresAt}`, key);
  const a = Buffer.from(provided); const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  const manifest = await readManifest();
  const entry = manifest[id];
  if (!entry || entry.id !== id || entry.expiresAt !== expiresAt || entry.expiresAt <= Date.now() || !MEDIA_KINDS.has(entry.kind) || !isSupportedRelayMime(entry.mime)) return null;
  const file = safeMediaFile(entry.filename);
  if (!file) return null;
  try { return { data: await readFile(file), mime: entry.mime, expiresAt: entry.expiresAt }; } catch { return null; }
}

export const readSignedAgnesMedia = readSignedMedia;

export async function prepareAgnesChatMessages<T extends { content: unknown }>(messages: T[]) {
  return Promise.all(messages.map(async (message) => {
    if (!Array.isArray(message.content)) return message;
    const content = await Promise.all(message.content.map(async (part: any) => {
      if (part?.type === 'image_url' && typeof part?.image_url?.url === 'string') {
        return { ...part, image_url: { ...part.image_url, url: await prepareAgnesMediaUrl(part.image_url.url, 'image') } };
      }
      if (part?.type === 'video_url' && typeof part?.video_url?.url === 'string') {
        return { ...part, video_url: { ...part.video_url, url: await prepareAgnesMediaUrl(part.video_url.url, 'video') } };
      }
      return part;
    }));
    return { ...message, content };
  }));
}
