import { mkdir, open, readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { dataProfileMediaDirectory, knownMediaRoots, legacyCheckoutMediaDirectories, legacyDefaultMediaDirectory, mediaDirectory, rememberMediaRoots } from './media-paths.mjs';
import { resolveLocalDataDir } from './data-paths.mjs';
import { writeDurableMediaFile } from './media-file-storage.mjs';
import { isSvgImageBytes } from './svg-image.mjs';
const MAX_STORED_IMAGE_BYTES = 100 * 1024 * 1024;
function configuredRoot(cwd = process.cwd()) {
    // 默认采用跨版本稳定的用户级媒体库；SANMAO_IMAGE_STORAGE_PATH 仍可显式覆盖。
    return path.resolve(cwd, process.env.SANMAO_IMAGE_STORAGE_PATH || mediaDirectory('image', cwd));
}
export function getDefaultStoragePath(cwd = process.cwd()) { return configuredRoot(cwd); }
export function getLegacyStoragePath(cwd = process.cwd()) { return path.resolve(cwd, '..', 'image_generation_records'); }
export function resolveImageStoragePath(configuredPath, cwd = process.cwd()) {
    return path.resolve(cwd, configuredPath?.trim() || configuredRoot(cwd));
}
/** 保存图片和打开目录使用同一绝对目标；仅准备目录，不迁移或删除已有素材。 */
export async function ensureImageStorageDirectory(configuredPath) {
    const root = resolveImageStoragePath(configuredPath);
    await mkdir(root, { recursive: true });
    return root;
}
/** 在设置落库之前验证写入能力，并保留切换前后的读取目录。 */
export async function prepareImageStoragePath(nextPath, previousPath) {
    const value = String(nextPath || '').trim();
    let root;
    try {
        root = await ensureImageStorageDirectory(value);
        const probeFile = path.join(root, `.sanmao-storage-${randomUUID()}.tmp`);
        const probe = await open(probeFile, 'wx', 0o600);
        try {
            await probe.writeFile('SANMAO.AI storage write check');
        }
        finally {
            try {
                await probe.close();
            }
            finally {
                await rm(probeFile, { force: true });
            }
        }
    }
    catch (error) {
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
export function getStorageRoots(configuredPath, cwd = process.cwd()) {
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
        if (!roots.includes(resolved))
            roots.push(resolved);
    }
    return roots;
}
export function imageMimeFromBytes(bytes) {
    if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47)
        return 'image/png';
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
        return 'image/jpeg';
    if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP')
        return 'image/webp';
    if (bytes.length >= 6 && (String.fromCharCode(...bytes.slice(0, 6)) === 'GIF87a' || String.fromCharCode(...bytes.slice(0, 6)) === 'GIF89a'))
        return 'image/gif';
    if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d)
        return 'image/bmp';
    if (isSvgImageBytes(bytes))
        return 'image/svg+xml';
    return '';
}
function imageExtension(mime) {
    return mime === 'image/jpeg' ? 'jpg' : mime === 'image/webp' ? 'webp' : mime === 'image/gif' ? 'gif' : mime === 'image/bmp' ? 'bmp' : mime === 'image/svg+xml' ? 'svg' : 'png';
}
function invalidImageError() {
    return new Error('服务商返回的内容不是有效的 PNG、JPEG、WebP、GIF、BMP 或 SVG 图片，无法保存到本地。');
}
async function validateImageBuffer(buffer) {
    const mime = imageMimeFromBytes(buffer);
    if (!mime)
        throw invalidImageError();
    try {
        await sharp(buffer).metadata();
    }
    catch {
        throw invalidImageError();
    }
    return mime;
}
/** Saves a provider result without exposing the provider's temporary URL to the browser. */
export async function persistImageBuffer(buffer, _contentType = 'image/png', configuredPath) {
    if (!Buffer.isBuffer(buffer) || buffer.byteLength <= 0)
        throw new Error('服务商没有返回有效的图片数据');
    if (buffer.byteLength > MAX_STORED_IMAGE_BYTES)
        throw new Error('高清图片超过 100MB，无法保存');
    const mime = await validateImageBuffer(buffer);
    const requestedRoot = path.resolve(configuredPath?.trim() || configuredRoot());
    const defaultRoot = path.resolve(getDefaultStoragePath());
    const roots = [...new Set([requestedRoot, defaultRoot])];
    let lastError;
    for (const root of roots) {
        try {
            await ensureImageStorageDirectory(root);
            const name = `${Date.now()}-${randomUUID()}.${imageExtension(mime)}`;
            await writeDurableMediaFile(path.join(root, name), buffer);
            return { url: `/api/storage/file?name=${encodeURIComponent(name)}`, path: root, name, bytes: buffer.byteLength, contentType: mime };
        }
        catch (error) {
            lastError = error;
        }
    }
    throw new Error('本地图片保存失败：' + (lastError instanceof Error ? lastError.message : '未知错误'), { cause: lastError });
}
function canUseDownloadAuth(url, auth) {
    if (!auth?.headers || (!auth.trustedHosts.length && !auth.trustedHostSuffixes?.length))
        return false;
    try {
        const target = new URL(url);
        // Never forward an API key over plain HTTP, even when the hostname matches.
        if (target.protocol !== 'https:')
            return false;
        if (auth.trustedHosts.some((host) => host === target.host))
            return true;
        return auth.trustedHostSuffixes?.some((suffix) => target.hostname === suffix || target.hostname.endsWith(`.${suffix}`)) || false;
    }
    catch {
        return false;
    }
}
async function fetchImageResponse(url, downloadAuth, timeoutMs = 30_000) {
    let currentUrl = url;
    for (let redirectCount = 0; redirectCount <= 3; redirectCount++) {
        const headers = canUseDownloadAuth(currentUrl, downloadAuth) ? downloadAuth.headers : undefined;
        const request = async () => fetch(currentUrl, {
            ...(headers ? { headers } : {}),
            signal: AbortSignal.timeout(timeoutMs),
            cache: 'no-store',
            redirect: 'manual',
        });
        let response;
        let lastError;
        for (let attempt = 0; attempt < 3; attempt += 1) {
            try {
                response = await request();
                const retryableStatus = response.status === 408 || response.status === 425 || response.status === 429 || response.status >= 500;
                if (!retryableStatus || attempt === 2)
                    break;
                const retryAfter = Number(response.headers.get('retry-after') || 0);
                const delay = retryAfter > 0 && retryAfter <= 5 ? retryAfter * 1_000 : 300 * (attempt + 1);
                await new Promise((resolve) => setTimeout(resolve, delay));
            }
            catch (error) {
                lastError = error;
                if (attempt === 2) {
                    const host = (() => { try {
                        return new URL(currentUrl).host;
                    }
                    catch {
                        return currentUrl;
                    } })();
                    const cause = error instanceof Error && error.cause && typeof error.cause === 'object' ? error.cause : undefined;
                    const detail = String(cause?.code || cause?.message || (error instanceof Error ? error.message : error) || 'FETCH_FAILED').trim();
                    throw new Error(`下载服务商图片失败：${host}（${detail || 'FETCH_FAILED'}）`);
                }
                await new Promise((resolve) => setTimeout(resolve, 300 * (attempt + 1)));
            }
        }
        if (!response)
            throw lastError instanceof Error ? lastError : new Error('下载服务商图片失败：未收到响应');
        if ((response.status === 401 || response.status === 403) && headers) {
            const unauthenticated = await fetch(currentUrl, {
                signal: AbortSignal.timeout(timeoutMs),
                cache: 'no-store',
                redirect: 'manual',
            });
            if (unauthenticated.status !== 401 && unauthenticated.status !== 403)
                return unauthenticated;
        }
        if (![301, 302, 303, 307, 308].includes(response.status))
            return response;
        const location = response.headers.get('location');
        if (!location)
            return response;
        if (redirectCount === 3)
            throw new Error('下载服务商图片失败：重定向次数过多');
        currentUrl = new URL(location, currentUrl).toString();
    }
    throw new Error('下载服务商图片失败：重定向次数过多');
}
/*
 * 服务商常把图片放在一个中转地址里（?url=… 包着真实图片地址）。这种中转只活一小段时间、
 * 而且很容易超时或返回 5xx；原地址读不到时，里面那个地址往往还活着，所以这里按内层地址再取一次。
 */
function unwrappedRelayImageUrl(url) {
    try {
        for (const value of new URL(url).searchParams.values()) {
            const inner = value.trim();
            if (/^https?:\/\//i.test(inner) && inner !== url)
                return inner;
        }
    }
    catch { /* 不是合法 URL，就没有内层地址可取 */ }
    return '';
}
async function fetchReadableImageResponse(url, downloadAuth, timeoutMs = 30_000) {
    const relayed = () => unwrappedRelayImageUrl(url);
    let response;
    try {
        response = await fetchImageResponse(url, downloadAuth, timeoutMs);
    }
    catch (error) {
        const inner = relayed();
        if (!inner)
            throw error;
        return fetchImageResponse(inner, downloadAuth, timeoutMs);
    }
    if (response.ok)
        return response;
    const inner = relayed();
    if (!inner)
        return response;
    const retried = await fetchImageResponse(inner, downloadAuth, timeoutMs);
    return retried.ok ? retried : response;
}
function compactBase64(value) {
    const compact = value.trim().replace(/\s/g, '');
    return compact.length >= 16 && compact.length % 4 !== 1 && /^[A-Za-z0-9+/=_-]+$/.test(compact) ? compact : '';
}
function imageReferenceFromPayload(value, key = '', depth = 0) {
    if (depth > 8 || value === null || value === undefined)
        return null;
    if (typeof value === 'string') {
        const text = value.trim();
        if (/^data:image\//i.test(text))
            return { data: text };
        if (/^https?:\/\//i.test(text) && /(?:url|uri|href|image|output|result|download|file)/i.test(key))
            return { url: text };
        if (/(?:base64|b64|image|data|result|output)/i.test(key)) {
            const encoded = compactBase64(text);
            if (encoded)
                return { data: `data:image/png;base64,${encoded}` };
        }
        return null;
    }
    if (Array.isArray(value)) {
        for (const item of value) {
            const found = imageReferenceFromPayload(item, key, depth + 1);
            if (found)
                return found;
        }
        return null;
    }
    if (typeof value !== 'object')
        return null;
    for (const [childKey, childValue] of Object.entries(value)) {
        if (/^(?:task[_-]?id|request[_-]?id|status|state|message|error|model|prompt)$/i.test(childKey))
            continue;
        const found = imageReferenceFromPayload(childValue, childKey, depth + 1);
        if (found)
            return found;
    }
    return null;
}
async function readImagePayload(value, sourceUrl, downloadAuth, depth, timeoutMs = 30_000) {
    if (typeof value !== 'string')
        throw invalidImageError();
    const reference = value.trim();
    if (reference.startsWith('data:image/')) {
        const match = reference.match(/^data:([^;,]+)(;base64)?,([\s\S]*)$/i);
        if (!match)
            throw invalidImageError();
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
        }
        catch { /* It may be a JSON/base64 wrapper; continue below. */ }
    }
    let parsed;
    try {
        parsed = JSON.parse(reference);
    }
    catch {
        throw invalidImageError();
    }
    const nested = imageReferenceFromPayload(parsed);
    if (!nested || depth >= 2)
        throw invalidImageError();
    if (nested.data)
        return readImagePayload(nested.data, sourceUrl, downloadAuth, depth + 1, timeoutMs);
    if (nested.url && nested.url !== sourceUrl)
        return readImageBuffer(nested.url, downloadAuth, depth + 1, timeoutMs);
    throw invalidImageError();
}
async function readImageBuffer(url, downloadAuth, depth = 0, timeoutMs = 30_000) {
    if (url.startsWith('data:image/')) {
        const match = url.match(/^data:([^;,]+)(;base64)?,([\s\S]*)$/i);
        if (!match)
            throw invalidImageError();
        let buffer;
        try {
            buffer = match[2] ? Buffer.from(match[3], 'base64') : Buffer.from(decodeURIComponent(match[3]), 'utf8');
        }
        catch {
            throw invalidImageError();
        }
        if (buffer.byteLength > MAX_STORED_IMAGE_BYTES)
            throw new Error('图片超过 100MB，无法保存');
        const mime = await validateImageBuffer(buffer);
        return { buffer, mime, ext: imageExtension(mime) };
    }
    if (!/^https?:\/\//i.test(url))
        throw new Error('图片结果不是可读取的 data URL 或 HTTP 地址，无法保存到本地');
    const response = await fetchReadableImageResponse(url, downloadAuth, timeoutMs);
    if (!response.ok)
        throw new Error(`下载服务商图片失败：HTTP ${response.status}`);
    const contentLength = Number(response.headers.get('content-length') || 0);
    if (contentLength > MAX_STORED_IMAGE_BYTES)
        throw new Error('图片超过 100MB，无法保存');
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.byteLength > MAX_STORED_IMAGE_BYTES)
        throw new Error('图片超过 100MB，无法保存');
    let mime;
    try {
        mime = await validateImageBuffer(buffer);
    }
    catch {
        if (depth < 2) {
            try {
                return await readImagePayload(buffer.toString('utf8'), url, downloadAuth, depth + 1, timeoutMs);
            }
            catch { /* Preserve the safe metadata error below. */ }
        }
        const contentType = response.headers.get('content-type')?.split(';', 1)[0].trim() || 'unknown';
        const host = (() => { try {
            return new URL(url).host;
        }
        catch {
            return 'unknown';
        } })();
        throw new Error(`${invalidImageError().message}（来源 ${host}，HTTP ${response.status}，Content-Type ${contentType}）`);
    }
    return { buffer, mime, ext: imageExtension(mime) };
}
/** Read and validate a provider image using the same trusted-host rules as local archival. */
export async function loadGeneratedImageBuffer(url, downloadAuth, timeoutMs = 30_000) {
    return readImageBuffer(url, downloadAuth, 0, timeoutMs);
}
export async function persistGeneratedImages(images, configuredPath, downloadAuth) {
    const requestedRoot = path.resolve(configuredPath?.trim() || configuredRoot());
    const defaultRoot = path.resolve(getDefaultStoragePath());
    let root;
    try {
        root = await ensureImageStorageDirectory(requestedRoot);
    }
    catch (error) {
        if (requestedRoot === defaultRoot)
            throw error;
        root = await ensureImageStorageDirectory(defaultRoot);
    }
    const writtenFiles = [];
    const failures = [];
    const saveUrl = async (url, index, label) => {
        try {
            const loaded = await readImageBuffer(url, downloadAuth);
            const name = `${Date.now()}-${randomUUID()}.${loaded.ext}`;
            const file = path.join(root, name);
            await writeDurableMediaFile(file, loaded.buffer);
            writtenFiles.push(file);
            return { url: `/api/storage/file?name=${encodeURIComponent(name)}` };
        }
        catch (error) {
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
            if (layers.some((layer) => !layer))
                return null;
            layerSet = { ...layerSet, layers: layers };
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
    return { images: saved.filter((image) => image !== null), path: root };
}
export function resolveStoredFile(root, name) {
    const base = path.resolve(root || configuredRoot());
    const target = path.resolve(base, name);
    if (target !== base && !target.startsWith(`${base}${path.sep}`))
        return null;
    return target;
}
export function resolveStoredFileWithFallback(root, name, cwd = process.cwd()) {
    const candidates = getStorageRoots(root, cwd).map((candidate) => resolveStoredFile(candidate, name)).filter(Boolean);
    for (const candidate of candidates)
        if (existsSync(candidate))
            return candidate;
    return candidates[0] || null;
}
export async function resolveStoredImageReference(reference, configuredPath) {
    if (reference.startsWith('data:image/') || /^https?:\/\//i.test(reference))
        return reference;
    if (!reference.startsWith('/api/storage/file?'))
        return reference;
    const name = new URL(reference, 'http://sanmao.local').searchParams.get('name') || '';
    const file = resolveStoredFileWithFallback(configuredPath || '', name);
    if (!file)
        throw new Error('无法读取原图文件，请重新选择图片后再试');
    const data = await readFile(file);
    const mime = imageMimeFromBytes(data);
    if (!mime)
        throw invalidImageError();
    return `data:${mime};base64,${data.toString('base64')}`;
}
