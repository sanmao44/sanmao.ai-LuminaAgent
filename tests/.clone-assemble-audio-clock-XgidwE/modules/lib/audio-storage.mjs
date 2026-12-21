import { existsSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { dataProfileMediaDirectory, knownMediaRoots, legacyCheckoutMediaDirectories, legacyDefaultMediaDirectory, mediaDirectory } from './media-paths.mjs';
import { resolveLocalDataDir } from './data-paths.mjs';
import { writeDurableMediaFile } from './media-file-storage.mjs';
const MAX_AUDIO_BYTES = 1024 * 1024 * 1024;
function configuredRoot(cwd = process.cwd()) {
    // 默认采用跨版本稳定的用户级媒体库；SANMAO_AUDIO_STORAGE_PATH 仍可显式覆盖。
    return path.resolve(cwd, process.env.SANMAO_AUDIO_STORAGE_PATH || mediaDirectory('audio', cwd));
}
export function getDefaultAudioStoragePath() { return configuredRoot(); }
function extensionFromContentType(contentType) {
    const mime = contentType.split(';', 1)[0].trim().toLowerCase();
    if (mime === 'audio/mpeg')
        return 'mp3';
    if (mime === 'audio/wav' || mime === 'audio/x-wav')
        return 'wav';
    if (mime === 'audio/ogg' || mime === 'audio/oga')
        return 'ogg';
    if (mime === 'audio/mp4' || mime === 'audio/x-m4a')
        return 'm4a';
    if (mime === 'audio/aac')
        return 'aac';
    if (mime === 'audio/flac')
        return 'flac';
    if (mime === 'audio/opus')
        return 'opus';
    if (mime === 'audio/pcm' || mime === 'audio/l16')
        return 'pcm';
    if (mime === 'audio/webm')
        return 'webm';
    return 'bin';
}
export function audioContentType(file) {
    const lower = file.toLowerCase();
    if (lower.endsWith('.wav'))
        return 'audio/wav';
    if (lower.endsWith('.ogg') || lower.endsWith('.oga'))
        return 'audio/ogg';
    if (lower.endsWith('.m4a'))
        return 'audio/mp4';
    if (lower.endsWith('.aac'))
        return 'audio/aac';
    if (lower.endsWith('.flac'))
        return 'audio/flac';
    if (lower.endsWith('.opus'))
        return 'audio/opus';
    if (lower.endsWith('.pcm'))
        return 'audio/pcm';
    if (lower.endsWith('.webm'))
        return 'audio/webm';
    return 'audio/mpeg';
}
export async function persistAudioBuffer(buffer, contentType = 'audio/mpeg', configuredPath) {
    if (!Buffer.isBuffer(buffer) || buffer.byteLength <= 0)
        throw new Error('没有返回有效的音频数据');
    if (buffer.byteLength > MAX_AUDIO_BYTES)
        throw new Error('音频超过 1GB，无法保存');
    const requestedRoot = path.resolve(configuredPath?.trim() || configuredRoot());
    const defaultRoot = path.resolve(configuredRoot());
    const roots = [...new Set([requestedRoot, defaultRoot])];
    let lastError;
    for (const root of roots) {
        try {
            await mkdir(root, { recursive: true });
            const name = `${Date.now()}-${randomUUID()}.${extensionFromContentType(contentType)}`;
            await writeDurableMediaFile(path.join(root, name), buffer);
            return { url: `/api/storage/audio?name=${encodeURIComponent(name)}`, path: root, name, bytes: buffer.byteLength, contentType: audioContentType(name) };
        }
        catch (error) {
            lastError = error;
        }
    }
    throw new Error('本地音频保存失败：' + (lastError instanceof Error ? lastError.message : '未知错误'), { cause: lastError });
}
export function getLegacyAudioStoragePath(cwd = process.cwd()) {
    return path.resolve(cwd, '..', 'audio_generation_records');
}
/** 主目录优先，其后是历史运行目录与注册表目录，用于继续读取迁移前导入的音频。 */
export function getAudioStorageRoots(configuredPath, cwd = process.cwd()) {
    const primary = path.resolve(cwd, configuredPath?.trim() || configuredRoot(cwd));
    const roots = [primary];
    const legacySharedRoot = process.env.SANMAO_MEDIA_ROOT?.trim() ? [] : [legacyDefaultMediaDirectory('audio', cwd)];
    const localData = resolveLocalDataDir(cwd);
    const candidates = [
        ...legacySharedRoot,
        ...legacyCheckoutMediaDirectories('audio', cwd),
        dataProfileMediaDirectory('audio', cwd),
        getLegacyAudioStoragePath(cwd),
        path.join(localData, 'audio'),
        ...knownMediaRoots('audio', cwd),
    ];
    for (const candidate of candidates) {
        const resolved = path.resolve(candidate);
        if (!roots.includes(resolved))
            roots.push(resolved);
    }
    return roots;
}
export function resolveStoredAudioFile(root, name) {
    const base = path.resolve(root || configuredRoot());
    const target = path.resolve(base, name);
    if (target !== base && !target.startsWith(`${base}${path.sep}`))
        return null;
    return target;
}
/** 主目录找不到时回退到历史目录，命中即返回真实文件；都没有则返回主目录候选。 */
export function resolveStoredAudioFileWithFallback(root, name, cwd = process.cwd()) {
    const candidates = getAudioStorageRoots(root, cwd)
        .map((candidate) => resolveStoredAudioFile(candidate, name))
        .filter(Boolean);
    for (const candidate of candidates)
        if (existsSync(candidate))
            return candidate;
    return candidates[0] || null;
}
export function isStoredAudio(root, name) {
    const file = resolveStoredAudioFile(root, name);
    return Boolean(file && existsSync(file));
}
export async function readStoredAudio(root, name) {
    const file = resolveStoredAudioFile(root, name);
    if (!file)
        return null;
    try {
        return { file, data: await readFile(file) };
    }
    catch {
        return null;
    }
}
