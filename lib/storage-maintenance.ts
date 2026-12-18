import { lstat, readFile, readdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { getStorageRoots } from './image-storage';
import { getVideoStorageRoots } from './video-storage';
import { getAudioStorageRoots } from './audio-storage';
import { resolveMediaStoragePaths } from './media-paths';
import { resolveLocalDataDir, resolveProviderConfigDir } from './data-paths';
import { isSqliteActive } from './database/sqlite';
import { readAuthoritativeProviderSettings } from './repositories/server-provider-config';

const IMAGE_FILE = /\.(png|jpe?g|webp|gif|bmp|svg|avif)$/i;
const VIDEO_FILE = /\.(mp4|webm|mov|m4v|ogv)$/i;
const AUDIO_FILE = /\.(mp3|wav|ogg|oga|m4a|aac|flac|opus)$/i;
const CATEGORY_NAMES = ['images', 'videos', 'audio', 'logs', 'snapshots', 'trash', 'artifacts', 'state', 'workspace', 'tasks', 'mcp', 'database', 'other'] as const;
type Category = typeof CATEGORY_NAMES[number];
type FolderUsage = { files: number; bytes: number; latestMs: number };

function mediaCategory(name: string): Category | undefined {
  if (IMAGE_FILE.test(name)) return 'images';
  if (VIDEO_FILE.test(name)) return 'videos';
  if (AUDIO_FILE.test(name)) return 'audio';
}

/** Physical bytes, including retained legacy files after a SQLite cutover. */
function profileCategory(relative: string): Category {
  const name = relative.replaceAll(path.sep, '/');
  if (name.startsWith('backups/')) return 'snapshots';
  if (name.startsWith('trash/')) return 'trash';
  if (name.startsWith('artifacts/')) return 'artifacts';
  if (name.startsWith('mcp/')) return 'mcp';
  if (/^sanmao\.sqlite(?:-(?:wal|shm|journal))?$/.test(name) || name === 'database.json') return 'database';
  if (/^generation-logs(?:-\d+)?\.jsonl$/.test(name)) return 'logs';
  if (/^(?:state[.-]|master\.key)/.test(name)) return 'state';
  if (/^workspace[.-]/.test(name)) return 'workspace';
  if (/(?:^|[-/])(?:tasks?|clone-jobs)(?:[./-]|$)/.test(name)) return 'tasks';
  return mediaCategory(name) || 'other';
}

function usageView(usage: FolderUsage, withLatest = true) {
  return withLatest
    ? { files: usage.files, bytes: usage.bytes, latestAt: usage.latestMs ? new Date(usage.latestMs).toISOString() : null }
    : { files: usage.files, bytes: usage.bytes };
}

/** No public-state normalization, key creation or legacy-state repair on GET. */
async function storageSettings(): Promise<Record<string, unknown>> {
  if (isSqliteActive()) return readAuthoritativeProviderSettings() || {};
  try {
    const stored: unknown = JSON.parse(await readFile(path.join(resolveProviderConfigDir(), 'state.json'), 'utf8'));
    if (stored && typeof stored === 'object' && 'settings' in stored
      && stored.settings && typeof stored.settings === 'object') return stored.settings as Record<string, unknown>;
    return {};
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {};
    throw error;
  }
}

export async function getStorageUsage(configuredPath?: string, configuredVideoPath?: string) {
  const dataDir = resolveLocalDataDir();
  const usage = Object.fromEntries(CATEGORY_NAMES.map((name) => [name, { files: 0, bytes: 0, latestMs: 0 }])) as Record<Category, FolderUsage>;
  const seenFiles = new Set<string>();
  const seenDirectories = new Set<string>();
  let scanErrors = 0;
  const noteError = (error: unknown) => {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') scanErrors += 1;
  };
  let settings: Record<string, unknown> = {};
  if (configuredPath === undefined || configuredVideoPath === undefined) {
    try { settings = await storageSettings(); } catch (error) { noteError(error); }
  }
  const mediaPaths = resolveMediaStoragePaths(settings);
  const unifiedMediaLibrary = Object.prototype.hasOwnProperty.call(settings, 'mediaStoragePath');
  const imagePath = configuredPath !== undefined ? configuredPath : unifiedMediaLibrary
    ? mediaPaths.image
    : typeof settings.imageStoragePath === 'string' ? settings.imageStoragePath : '';
  const videoPath = configuredVideoPath !== undefined ? configuredVideoPath : unifiedMediaLibrary
    ? mediaPaths.video
    : typeof settings.videoStoragePath === 'string' ? settings.videoStoragePath : '';
  const audioPath = unifiedMediaLibrary ? mediaPaths.audio
    : typeof settings.audioStoragePath === 'string' ? settings.audioStoragePath : '';

  // Specific profile categories take priority over broad/custom media roots.
  // Canonical paths deduplicate nested roots, aliases and overlapping categories.
  async function scan(root: string, classify: (file: string, root: string) => Category | undefined) {
    let canonical: string;
    try { canonical = await realpath(root); } catch (error) { noteError(error); return; }
    async function visit(file: string): Promise<void> {
      try {
        const info = await lstat(file);
        // Do not follow child symlinks/junctions outside the profile or into cycles.
        if (info.isDirectory()) {
          if (seenDirectories.has(file)) return;
          seenDirectories.add(file);
          const entries = await readdir(file);
          for (const name of entries) await visit(path.join(file, name));
        } else if (info.isFile() && !seenFiles.has(file)) {
          const category = classify(file, canonical);
          if (!category) return;
          seenFiles.add(file);
          const current = usage[category];
          current.files += 1;
          current.bytes += info.size;
          current.latestMs = Math.max(current.latestMs, info.mtimeMs);
        }
      } catch (error) { noteError(error); }
    }
    await visit(canonical);
  }

  await scan(dataDir, (file, root) => profileCategory(path.relative(root, file)));
  // A linked worktree may share provider state with the main checkout. Count
  // only provider-owned files there, not the other checkout's whole profile.
  for (const name of ['state.json', 'master.key', 'snapshot.key']) {
    await scan(path.join(resolveProviderConfigDir(), name), () => 'state');
  }
  const mediaRoots = [...getStorageRoots(imagePath), ...getVideoStorageRoots(videoPath), ...getAudioStorageRoots(audioPath)];
  // All supported media extensions are counted once even when roots overlap.
  for (const root of mediaRoots) await scan(root, (file) => mediaCategory(file));

  return {
    images: usageView(usage.images), videos: usageView(usage.videos), audio: usageView(usage.audio),
    logs: usageView(usage.logs, false), snapshots: usageView(usage.snapshots, false),
    trash: usageView(usage.trash, false), artifacts: usageView(usage.artifacts),
    state: usageView(usage.state), workspace: usageView(usage.workspace), tasks: usageView(usage.tasks),
    mcp: usageView(usage.mcp), database: usageView(usage.database), other: usageView(usage.other),
    totalBytes: CATEGORY_NAMES.reduce((sum, name) => sum + usage[name].bytes, 0),
    partial: scanErrors > 0, scanErrors,
  };
}
