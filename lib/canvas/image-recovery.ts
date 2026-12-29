import {
  CANVAS_IMAGE_CHECK_LIMIT, canvasLibraryImageName,
  type CanvasImageCheck, type CanvasImageCheckResult,
} from '../../packages/contracts/canvas-image';
import { storageKeyFromAssetUrl } from '../asset-references';
import { archiveCanvasImages, remoteCanvasImageUrls, uploadCanvasAsset } from './api';
import { canvasImageSourceUrls, replaceCanvasMediaUrls } from './inline-images';
import type { CanvasDocument } from './types';

type ProjectScope = {
  isActive(): boolean;
  readDocument(): CanvasDocument;
  updateDoc(update: (value: CanvasDocument) => CanvasDocument): boolean;
};

/** A cache hit must be the original image response, never an error page or a partial range. */
async function recoverBrowserCopy(url: string, name: string) {
  const cached = await fetch(url, { mode: 'same-origin', cache: 'only-if-cached', redirect: 'error' });
  if (cached.status !== 200 || !cached.headers.get('content-type')?.startsWith('image/')) return;
  const blob = await cached.blob();
  if (!blob.size) return;
  const saved = await uploadCanvasAsset(new File([blob], name, { type: blob.type }), { preservePixels: true });
  if (saved.kind === 'image' && canvasLibraryImageName(saved.url)) return saved.url;
}

/** Apply only links still present after the async read. Never restore a removed node or an old draft. */
function applyImageCopies(scope: ProjectScope, copies: ReadonlyMap<string, string>) {
  if (!copies.size) return;
  scope.updateDoc((document) => {
    let changed = false;
    const nodes = document.nodes.map((node) => {
      const data = replaceCanvasMediaUrls(node.data, copies, true);
      if (data === node.data) return node;
      changed = true;
      if (data.url !== node.data.url) data.storageKey = storageKeyFromAssetUrl('image', data.url);
      return { ...node, data };
    });
    return changed ? { ...document, nodes } : document;
  });
}

/** Run once per opening. Only request cached bytes for files absent from every library root. */
export async function recoverCanvasImageCache(scope: ProjectScope) {
  const sources = new Map<string, string>();
  for (const url of canvasImageSourceUrls(scope.readDocument().nodes)) {
    const name = canvasLibraryImageName(url);
    if (name) sources.set(name, url);
  }
  const names = [...sources.keys()];
  let count = 0;
  for (let i = 0; i < names.length && scope.isActive(); i += CANVAS_IMAGE_CHECK_LIMIT) {
    const batch = names.slice(i, i + CANVAS_IMAGE_CHECK_LIMIT);
    try {
      const response = await fetch('/api/canvas/assets/check', {
        method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(20_000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ names: batch } satisfies CanvasImageCheck),
      });
      if (!response.ok) continue;
      const result = await response.json() as CanvasImageCheckResult;
      if (!Array.isArray(result?.missing)) continue;
      const missing = new Set(result.missing);
      for (const name of batch) {
        if (!scope.isActive()) return count;
        const url = sources.get(name);
        if (!url || !missing.has(name)) continue;
        const local = await recoverBrowserCopy(url, name).catch(() => undefined);
        if (!local) continue;
        applyImageCopies(scope, new Map([[url, local]]));
        count++;
      }
    } catch { /* An unavailable service must never clear the original reference. */ }
  }
  return count;
}

/** Keep retries scoped to one opened canvas. An expired link cannot monopolize later batches. */
export function createCanvasImageArchiver(scope: ProjectScope) {
  const retryAfter = new Map<string, number>();
  let running = false;
  return async function archive() {
    if (running || !scope.isActive()) return 0;
    const candidates = new Set(remoteCanvasImageUrls(scope.readDocument().nodes));
    for (const url of retryAfter.keys()) if (!candidates.has(url)) retryAfter.delete(url);
    const queue = [...candidates].filter((url) => (retryAfter.get(url) ?? 0) <= Date.now());
    let count = 0;
    let index = 0;
    const worker = async () => {
      while (index < queue.length && scope.isActive()) {
        const url = queue[index++];
        const archived = await archiveCanvasImages([url]);
        if (archived.has(url)) {
          applyImageCopies(scope, archived);
          retryAfter.delete(url);
          count++;
        } else {
          retryAfter.set(url, Date.now() + 60_000);
        }
      }
    };
    running = true;
    try {
      await Promise.all(Array.from({ length: Math.min(3, queue.length) }, worker));
      return count;
    } finally {
      running = false;
    }
  };
}
