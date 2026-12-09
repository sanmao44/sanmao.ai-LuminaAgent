import { constants } from 'node:fs';
import { copyFile, realpath, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { projectDeliveryImageName, type AgentProjectArtifactDeliveryPort, type AgentProjectArtifactWriteFailure, type AgentProjectArtifactWriteResult } from '@/packages/contracts/project-artifact';
import { isValidArtifactId } from '@/packages/contracts/artifact';
import { artifactStore, readArtifactBytes } from '@/lib/artifacts/storage';
import type { ArtifactStore } from '@/lib/artifacts/storage';
import { sanitizeArtifactFileName } from '@/lib/artifacts/sanitize';
import { isSelectedProjectDirectory } from './project-typecheck';
import { listLocalProjectDirectories } from './project-access';
import { isPathInside, samePath } from '@/lib/mcp/filesystem-roots';

export function createProjectArtifactDelivery(options: {
  store?: ArtifactStore;
  projects?: () => readonly string[];
  readImage?: (ref: string, storagePath?: string) => Promise<Uint8Array | null>;
} = {}): Required<AgentProjectArtifactDeliveryPort> {
  const store = options.store || artifactStore;
  const projects = options.projects || listLocalProjectDirectories;
  const readImage = options.readImage || (async (ref, storagePath) => {
    const { readPersistedAgentImageBytes } = await import('@/lib/creative-review/image');
    return readPersistedAgentImageBytes(ref, storagePath);
  });

  function authorizedProject(requested: string): { directory: string } | AgentProjectArtifactWriteFailure {
    const authorized = projects();
    const directory = authorized.find((root) => samePath(root, requested));
    if (!directory || !isSelectedProjectDirectory(directory, authorized)) {
      return { ok: false, errorCode: 'PROJECT_NOT_AUTHORIZED', error: '项目目录已失效或未授权。' };
    }
    return { directory };
  }

  async function writeIntoProject(directory: string, name: string, bytes: Uint8Array): Promise<AgentProjectArtifactWriteResult> {
    const originalName = sanitizeArtifactFileName(name, 'generated-file');
    const parsed = path.parse(originalName);
    for (let index = 0; index < 100; index += 1) {
      const current = authorizedProject(directory);
      if ('error' in current) return current;
      const fileName = index === 0 ? originalName : `${parsed.name} (${index + 1})${parsed.ext}`;
      const destination = path.resolve(current.directory, fileName);
      if (path.dirname(destination) !== path.resolve(current.directory)) break;
      try {
        await writeFile(destination, bytes, { flag: 'wx' });
        return { ok: true, fileName, size: bytes.length };
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
          return { ok: false, errorCode: 'WRITE_FAILED', error: '写入项目失败，原生成文件仍可下载。' };
        }
      }
    }
    return { ok: false, errorCode: 'WRITE_FAILED', error: '无法为生成文件分配不冲突的项目文件名。' };
  }

  return {
    async save({ artifactId, directory }) {
      if (!isValidArtifactId(artifactId)) {
        return { ok: false, errorCode: 'INVALID_ARTIFACT_ID', error: '文件标识无效，请重新生成文件。' };
      }
      const target = authorizedProject(directory);
      if ('error' in target) return target;
      const stored = await store.read(artifactId.trim());
      if (!stored) return { ok: false, errorCode: 'ARTIFACT_NOT_FOUND', error: '生成文件已过期或不存在，请重新生成。' };
      const bytes = await readArtifactBytes(stored).catch(() => null);
      if (!bytes) return { ok: false, errorCode: 'ARTIFACT_NOT_FOUND', error: '读取生成文件失败，请重新生成。' };
      const result = await writeIntoProject(target.directory, stored.descriptor.name, bytes);
      return result.ok ? { ...result, artifactId: stored.descriptor.id } : result;
    },
    async copyGeneratedImage({ directory, artifactRef, storagePath }) {
      const target = authorizedProject(directory);
      if ('error' in target) return target;
      const name = projectDeliveryImageName(artifactRef);
      const bytes = name ? await readImage(artifactRef, storagePath).catch(() => null) : null;
      if (!bytes || !name) return { ok: false, errorCode: 'ARTIFACT_NOT_FOUND', error: '图库里没有可复制的本地图片。' };
      return writeIntoProject(target.directory, name, bytes);
    },
    async copyGeneratedFile({ directory, sourcePath, sourceRoot, name }) {
      const target = authorizedProject(directory);
      if ('error' in target) return target;
      const [root, source] = await Promise.all([
        realpath(sourceRoot).catch(() => null),
        realpath(sourcePath).catch(() => null),
      ]);
      if (!root || !source || !isPathInside(source, root)) {
        return { ok: false, errorCode: 'ARTIFACT_NOT_FOUND', error: '本机生成文件不在本轮允许的输出目录中。' };
      }
      const details = await stat(source).catch(() => null);
      if (!details?.isFile()) return { ok: false, errorCode: 'ARTIFACT_NOT_FOUND', error: '本机生成文件不存在或已失效。' };
      const originalName = sanitizeArtifactFileName(name, 'generated-file');
      const parsed = path.parse(originalName);
      for (let index = 0; index < 100; index += 1) {
        const current = authorizedProject(directory);
        if ('error' in current) return current;
        const fileName = index === 0 ? originalName : `${parsed.name} (${index + 1})${parsed.ext}`;
        const destination = path.resolve(current.directory, fileName);
        if (path.dirname(destination) !== path.resolve(current.directory)) break;
        try {
          await copyFile(source, destination, constants.COPYFILE_EXCL);
          return { ok: true, fileName, size: details.size };
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
            return { ok: false, errorCode: 'WRITE_FAILED', error: '写入项目失败，原生成文件仍可下载。' };
          }
        }
      }
      return { ok: false, errorCode: 'WRITE_FAILED', error: '无法为生成文件分配不冲突的项目文件名。' };
    },
  };
}

export const projectArtifactDelivery = createProjectArtifactDelivery();
