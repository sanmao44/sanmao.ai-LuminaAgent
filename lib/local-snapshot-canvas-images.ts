import { randomUUID } from 'node:crypto';
import { link, lstat, mkdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { canvasLibraryImageName } from '../packages/contracts/canvas-image';
import { canvasImageSourceUrls } from './canvas/inline-images';
import { inspectStoredImage, missingCanvasImageNames } from './image-storage';
import type { WorkspaceSnapshot } from './workspace-types';

export type SnapshotMediaReference = { name: string; bytes: number; sha256: string; blob: string };

function referencedImages(workspace: Buffer) {
  const names = new Set<string>();
  const snapshot = JSON.parse(workspace.toString('utf8')) as WorkspaceSnapshot;
  for (const document of Object.values(snapshot?.canvas?.documents ?? {})) {
    if (!Array.isArray(document?.nodes)) continue;
    for (const url of canvasImageSourceUrls(document.nodes.filter((node) => node?.data))) {
      const name = canvasLibraryImageName(url);
      if (name) names.add(name);
    }
  }
  return [...names];
}

/** Run under the snapshot store lock. Only publish a complete, verified image into an empty slot. */
export async function recoverCanvasSnapshotImages(input: {
  workspace: Buffer;
  imageRoot: string;
  sources: AsyncIterable<{ snapshot: string; media: SnapshotMediaReference[] }>;
  restore: (reference: SnapshotMediaReference, output: string) => Promise<string>;
}) {
  const { workspace, imageRoot } = input;
  const referenced = referencedImages(workspace);
  if (!referenced.length) return [];
  const missing = new Set(await missingCanvasImageNames(referenced, imageRoot));
  const retained = new Map<string, string>();
  if (!missing.size) return [];
  for await (const { snapshot, media } of input.sources) {
    for (const reference of media) {
      if (!reference.name.startsWith('images/')) continue;
      const name = reference.name.slice('images/'.length);
      if (!missing.has(name) || !reference.bytes || reference.bytes > 100 * 1024 * 1024) continue;
      const temporary = path.join(imageRoot, '.canvas-recovery-' + randomUUID() + '.tmp');
      let staged = false;
      try {
        await mkdir(imageRoot, { recursive: true });
        if (!(await lstat(imageRoot)).isDirectory()) throw new Error('图片目录不可用');
        await input.restore(reference, temporary);
        staged = true;
        if (!await inspectStoredImage(await readFile(temporary))) continue;
        // Never replace an image uploaded or recovered while decrypting the blob.
        await link(temporary, path.join(imageRoot, name)).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== 'EEXIST') throw error;
        });
        missing.delete(name);
        retained.delete(name);
      } catch {
        // A temporary I/O error must not cause the last recovery point to rotate away.
        if (!retained.has(name)) retained.set(name, snapshot);
      } finally {
        if (staged) await rm(temporary, { force: true }).catch(() => undefined);
      }
    }
    if (!missing.size) break;
  }
  return [...new Set(retained.values())];
}
