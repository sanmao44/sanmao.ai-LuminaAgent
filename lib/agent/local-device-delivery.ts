import { lstat, realpath } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import { homedir } from 'node:os';
import path from 'node:path';
import { isPathInside, listFilesystemWriteRoots } from '@/lib/mcp/filesystem-roots';

export type LocalDeviceDelivery = { filePath: string; name: string; size: number };

export type LocalDeviceDeliveryOptions = {
  homeDirectory?: string;
  writeRoots?: readonly string[];
  platform?: NodeJS.Platform;
  spawnImpl?: typeof spawn;
};

/** Resolve only files beneath SANMAO-managed download folders. The request cannot select an arbitrary host file. */
export async function resolveLocalDeviceDelivery(
  value: unknown,
  options: LocalDeviceDeliveryOptions = {},
): Promise<LocalDeviceDelivery | null> {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw || raw.length > 4096 || !path.isAbsolute(raw)) return null;

  const roots = [
    path.join(options.homeDirectory || homedir(), 'Downloads', 'SANMAO.AI'),
    ...(options.writeRoots || listFilesystemWriteRoots()).map((root) => path.join(root, 'Downloads', 'SANMAO.AI')),
  ];
  let filePath: string;
  try { filePath = await realpath(raw); } catch { return null; }
  let fileInfo;
  try { fileInfo = await lstat(raw); } catch { return null; }
  if (!fileInfo.isFile() || fileInfo.isSymbolicLink() || fileInfo.size <= 0 || !Number.isSafeInteger(fileInfo.size)) return null;

  for (const root of roots) {
    let canonicalRoot: string;
    let rootInfo;
    try {
      rootInfo = await lstat(root);
      if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) continue;
      canonicalRoot = await realpath(root);
    } catch { continue; }
    if (!isPathInside(filePath, canonicalRoot)) continue;
    return { filePath, name: path.basename(filePath), size: fileInfo.size };
  }
  return null;
}

export function revealLocalDeviceCommand(filePath: string, platform = process.platform) {
  if (platform === 'win32') return { command: 'explorer.exe', args: ['/select,' + filePath] };
  if (platform === 'darwin') return { command: 'open', args: ['-R', filePath] };
  return { command: 'xdg-open', args: [path.dirname(filePath)] };
}

function spawnDetached(spawnImpl: typeof spawn, command: string, args: string[]) {
  return new Promise<void>((resolve, reject) => {
    let child;
    try { child = spawnImpl(command, args, { detached: true, stdio: 'ignore' }); }
    catch (error) { reject(error instanceof Error ? error : new Error('打开文件位置失败')); return; }
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      if (error) reject(error); else resolve();
    };
    child.once('error', (error) => finish(error instanceof Error ? error : new Error('打开文件位置失败')));
    child.once('spawn', () => finish());
    const guard = setTimeout(() => finish(), 1_000);
    guard.unref();
    child.unref();
  });
}

export async function revealLocalDeviceDelivery(value: unknown, options: LocalDeviceDeliveryOptions = {}) {
  const delivery = await resolveLocalDeviceDelivery(value, options);
  if (!delivery) throw new Error('只能打开已核验的本机交付文件；文件可能已移动或不在受控下载目录。');
  const { command, args } = revealLocalDeviceCommand(delivery.filePath, options.platform);
  await spawnDetached(options.spawnImpl || spawn, command, args);
  return delivery;
}

export async function streamLocalDeviceDelivery(
  value: unknown,
  resolver: (target: unknown) => Promise<LocalDeviceDelivery | null> = resolveLocalDeviceDelivery,
): Promise<Response> {
  const delivery = await resolver(value);
  if (!delivery) return new Response('Local download not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  const ascii = delivery.name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_').trim() || 'download';
  const stream = Readable.toWeb(createReadStream(delivery.filePath)) as ReadableStream<Uint8Array>;
  return new Response(stream, {
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(delivery.size),
      'Content-Disposition': `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(delivery.name)}`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
