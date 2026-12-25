/*
 * Adapted from packages/jobs/jobs-local/src/ring.ts in DeepSeek Harness,
 * commit 9e7a0955611d0ce6ad198b8b750cbb90ee1d120b.
 * Copyright (c) 2026 DeepSeek; MIT. See third_party/licenses/deepseek-harness-MIT.txt.
 * The upstream ring is kept as a small AgentRun-owned utility here; SANMAO
 * supplies its own output contract, owner checks, and run lifecycle.
 */

import type {
  AgentProjectTerminalJobOutputAppendOptions,
  AgentProjectTerminalJobOutputChunk,
  AgentProjectTerminalJobOutputRead,
} from '@/packages/contracts/project-terminal';

export type ProjectTerminalOutputRingSnapshot = {
  total: number;
  earliest: number;
  chunks: AgentProjectTerminalJobOutputChunk[];
};

interface RingChunk {
  at: number;
  text: string;
  bytes: number;
  channel?: AgentProjectTerminalJobOutputAppendOptions['channel'];
  gapBefore?: true;
}

function utf8Tail(text: string, maxBytes: number): { text: string; bytes: number } {
  const raw = Buffer.from(text, 'utf8');
  let start = raw.length - maxBytes;
  while (start < raw.length && ((raw[start] as number) & 0xC0) === 0x80) start += 1;
  const tail = raw.subarray(start);
  return { text: tail.toString('utf8'), bytes: tail.length };
}

/** A bounded UTF-8 output ring with stable byte offsets across head eviction. */
export class ProjectTerminalOutputRing {
  private readonly chunks: RingChunk[] = [];
  retainedBytes = 0;
  total = 0;
  earliest = 0;

  static restore(value: unknown, cap: number): ProjectTerminalOutputRing | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const snapshot = value as Partial<ProjectTerminalOutputRingSnapshot>;
    if (!Number.isSafeInteger(snapshot.total) || (snapshot.total as number) < 0
      || !Number.isSafeInteger(snapshot.earliest) || (snapshot.earliest as number) < 0
      || (snapshot.earliest as number) > (snapshot.total as number)
      || !Array.isArray(snapshot.chunks) || snapshot.chunks.length > 8_192) return null;
    const restored = new ProjectTerminalOutputRing();
    let retainedBytes = 0;
    let previousEnd = snapshot.earliest as number;
    for (const candidate of snapshot.chunks) {
      if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return null;
      const chunk = candidate as AgentProjectTerminalJobOutputChunk;
      if (!Number.isSafeInteger(chunk.at) || chunk.at < previousEnd || typeof chunk.text !== 'string'
        || (chunk.channel !== undefined && chunk.channel !== 'stdout' && chunk.channel !== 'stderr')
        || (chunk.gapBefore !== undefined && chunk.gapBefore !== true)) return null;
      const bytes = Buffer.byteLength(chunk.text, 'utf8');
      if (bytes === 0) return null;
      const end = chunk.at + bytes;
      if (!Number.isSafeInteger(end) || end > (snapshot.total as number)) return null;
      restored.chunks.push({
        at: chunk.at,
        text: chunk.text,
        bytes,
        ...(chunk.channel !== undefined ? { channel: chunk.channel } : {}),
        ...(chunk.gapBefore !== undefined ? { gapBefore: true } : {}),
      });
      retainedBytes += bytes;
      if (retainedBytes > cap) return null;
      previousEnd = end;
    }
    if (snapshot.chunks.length === 0) {
      if (snapshot.earliest !== snapshot.total) return null;
    } else if (snapshot.chunks[0]?.at !== snapshot.earliest || previousEnd !== snapshot.total) {
      return null;
    }
    restored.retainedBytes = retainedBytes;
    restored.total = snapshot.total as number;
    restored.earliest = snapshot.earliest as number;
    return restored;
  }

  append(text: string, options: AgentProjectTerminalJobOutputAppendOptions | undefined, cap: number): boolean {
    if (text.length === 0) return false;
    const bytes = Buffer.byteLength(text, 'utf8');
    this.chunks.push({
      at: this.total,
      text,
      bytes,
      ...(options?.channel !== undefined ? { channel: options.channel } : {}),
      ...(options?.gapBefore !== undefined ? { gapBefore: options.gapBefore } : {}),
    });
    this.total += bytes;
    this.retainedBytes += bytes;
    this.trim(cap);
    return true;
  }

  private trim(cap: number): void {
    while (this.retainedBytes > cap && this.chunks.length > 1) {
      const dropped = this.chunks.shift();
      if (dropped === undefined) break;
      this.retainedBytes -= dropped.bytes;
    }
    const single = this.chunks.length === 1 ? this.chunks[0] : undefined;
    if (single !== undefined && single.bytes > cap) {
      const tail = utf8Tail(single.text, cap);
      single.at += single.bytes - tail.bytes;
      single.text = tail.text;
      single.bytes = tail.bytes;
      single.gapBefore = true;
      this.retainedBytes = tail.bytes;
    }
    this.earliest = this.chunks[0]?.at ?? this.total;
  }

  readFrom(from: number): AgentProjectTerminalJobOutputRead {
    const chunks = [];
    for (const chunk of this.chunks) {
      if (chunk.at + chunk.bytes <= from) continue;
      chunks.push({
        at: chunk.at,
        text: chunk.text,
        ...(chunk.channel !== undefined ? { channel: chunk.channel } : {}),
        ...(chunk.gapBefore !== undefined ? { gapBefore: chunk.gapBefore } : {}),
      });
    }
    return { chunks, next: this.total, lossy: from < this.earliest };
  }

  snapshot(): ProjectTerminalOutputRingSnapshot {
    return {
      total: this.total,
      earliest: this.earliest,
      chunks: this.chunks.map((chunk) => ({
        at: chunk.at,
        text: chunk.text,
        ...(chunk.channel !== undefined ? { channel: chunk.channel } : {}),
        ...(chunk.gapBefore !== undefined ? { gapBefore: true as const } : {}),
      })),
    };
  }
}
