import type { ChatFile } from '@/lib/client-history';

const DOWNLOAD_URL_REVOKE_DELAY_MS = 60_000;

function triggerDownload(url: string, filename: string, revoke = false) {
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    // Keep the anchor alive for one task turn. Some Windows browsers defer
    // starting the download until after the click handler has returned.
    window.setTimeout(() => anchor.remove(), 0);
    // Some Windows browsers and security scanners read a blob URL after the
    // click returns. Revoking it after 1.5s can leave a zero-byte download.
    if (revoke) window.setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_URL_REVOKE_DELAY_MS);
}

export function downloadChatBlob(blob: Blob, filename: string) {
    triggerDownload(URL.createObjectURL(blob), filename, true);
}

function isVideoFile(file: ChatFile) {
    const mimeType = String(file.mimeType || '').split(';', 1)[0].trim().toLowerCase();
    return mimeType.startsWith('video/') || /\.(mp4|webm|mov|m4v|ogv)$/i.test(file.name || '');
}

/** Downloads either an authenticated artifact URL or the inline file content stored in history. */
export async function downloadChatFile(file: ChatFile): Promise<void> {
    if (file.downloadUrl) {
        // Large local installers already exist on the host. Let the browser
        // stream them directly instead of buffering a second full copy in JS.
        if (file.streamDownload) {
            triggerDownload(file.downloadUrl, file.name || 'SANMAO-file');
            return;
        }
        // Keep large local videos as a browser stream. Fetching them into a Blob
        // first duplicates hundreds of megabytes in memory and makes a click
        // appear to do nothing while the browser buffers the entire file.
        if (isVideoFile(file)) {
            triggerDownload(file.downloadUrl, file.name || 'SANMAO-video');
            return;
        }
        const response = await fetch(file.downloadUrl, { cache: 'no-store' });
        if (!response.ok) {
            throw new Error(response.status === 404 ? '文件已过期或被清理，请重新生成' : '文件下载失败');
        }
        const blob = await response.blob();
        if (blob.size === 0) throw new Error('文件下载内容为空');
        downloadChatBlob(blob, file.name || 'SANMAO-file');
        return;
    }

    const blob = file.encoding === 'base64'
        ? new Blob([
            Uint8Array.from(atob(file.content?.replace(/\s/g, '') || ''), (character) => character.charCodeAt(0)),
        ], { type: file.mimeType || 'application/octet-stream' })
        : new Blob([file.content || ''], { type: file.mimeType || 'text/plain;charset=utf-8' });
    downloadChatBlob(blob, file.name || 'SANMAO-file.txt');
}
