const MEDIA_CHUNK_BYTES = 1_900_000;
const MAX_MEDIA_BYTES = 30 * 1024 * 1024;
const USAGE_BUCKET_MS = 15 * 60 * 1000;
const USAGE_WINDOW_MS = 24 * 60 * 60 * 1000;
const MAX_UPLOAD_BYTES_PER_WINDOW = 300 * 1024 * 1024;
const MAX_UPLOADS_PER_WINDOW = 3_000;

export class MediaQuotaExceededError extends Error {
  constructor() {
    super('Shared free relay capacity is temporarily exhausted');
    this.name = 'MediaQuotaExceededError';
  }
}

function asReadableStream(body) {
  if (body && typeof body.getReader === 'function') return body;
  if (!(body instanceof Uint8Array)) throw new TypeError('Unsupported media body');
  return new ReadableStream({
    start(controller) {
      controller.enqueue(body);
      controller.close();
    },
  });
}

function toBytes(value) {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (Array.isArray(value)) return Uint8Array.from(value);
  throw new TypeError('Stored media chunk is invalid');
}

function makeChunk(segments, byteLength) {
  const chunk = new Uint8Array(byteLength);
  let offset = 0;
  for (const segment of segments) {
    chunk.set(segment, offset);
    offset += segment.byteLength;
  }
  return chunk;
}

async function reserveUsage(database, windowStart, cutoff, bytes, uploads) {
  return database.prepare(`
    INSERT INTO relay_usage_windows (window_start, uploaded_bytes, upload_count)
    SELECT ?1, ?2, ?3
    WHERE COALESCE((SELECT SUM(uploaded_bytes) FROM relay_usage_windows WHERE window_start >= ?4), 0) + ?2 <= ?5
      AND COALESCE((SELECT SUM(upload_count) FROM relay_usage_windows WHERE window_start >= ?4), 0) + ?3 <= ?6
    ON CONFLICT(window_start) DO UPDATE SET
      uploaded_bytes = uploaded_bytes + excluded.uploaded_bytes,
      upload_count = upload_count + excluded.upload_count
    WHERE COALESCE((SELECT SUM(uploaded_bytes) FROM relay_usage_windows WHERE window_start >= ?4), 0) + excluded.uploaded_bytes <= ?5
      AND COALESCE((SELECT SUM(upload_count) FROM relay_usage_windows WHERE window_start >= ?4), 0) + excluded.upload_count <= ?6
    RETURNING window_start
  `).bind(
    windowStart,
    bytes,
    uploads,
    cutoff,
    MAX_UPLOAD_BYTES_PER_WINDOW,
    MAX_UPLOADS_PER_WINDOW,
  ).first();
}

async function rollbackMedia(database, id, windowStart, reservedBytes, reservedUploads) {
  const statements = [
    database.prepare('DELETE FROM media_chunks WHERE id = ?').bind(id),
    database.prepare('DELETE FROM media_objects WHERE id = ?').bind(id),
  ];
  if (reservedBytes || reservedUploads) {
    statements.push(database.prepare(`
      UPDATE relay_usage_windows
      SET uploaded_bytes = MAX(0, uploaded_bytes - ?1),
          upload_count = MAX(0, upload_count - ?2)
      WHERE window_start = ?3
    `).bind(reservedBytes, reservedUploads, windowStart));
  }
  await database.batch(statements);
}

export async function storeMedia(database, id, body, mime, expiresAt, now = Date.now()) {
  const reader = asReadableStream(body).getReader();
  const windowStart = Math.floor(now / USAGE_BUCKET_MS) * USAGE_BUCKET_MS;
  const cutoff = now - USAGE_WINDOW_MS;
  let reservedBytes = 0;
  let reservedUploads = 0;
  let totalBytes = 0;
  let chunkIndex = 0;
  let pendingSegments = [];
  let pendingBytes = 0;

  const flushChunk = async (chunk) => {
    const uploadCount = chunkIndex === 0 ? 1 : 0;
    const quota = await reserveUsage(database, windowStart, cutoff, chunk.byteLength, uploadCount);
    if (!quota) throw new MediaQuotaExceededError();
    reservedBytes += chunk.byteLength;
    reservedUploads += uploadCount;
    await database.prepare(`
      INSERT INTO media_chunks (id, expires_at, chunk_index, payload)
      VALUES (?1, ?2, ?3, ?4)
    `).bind(id, expiresAt, chunkIndex, chunk).run();
    chunkIndex += 1;
  };

  try {
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      totalBytes += result.value.byteLength;
      if (totalBytes > MAX_MEDIA_BYTES) {
        await reader.cancel();
        throw Object.assign(new Error('媒体不能超过 30 MiB（本站上传限制）'), { status: 413 });
      }

      let offset = 0;
      while (offset < result.value.byteLength) {
        const take = Math.min(MEDIA_CHUNK_BYTES - pendingBytes, result.value.byteLength - offset);
        pendingSegments.push(result.value.subarray(offset, offset + take));
        pendingBytes += take;
        offset += take;
        if (pendingBytes === MEDIA_CHUNK_BYTES) {
          await flushChunk(makeChunk(pendingSegments, pendingBytes));
          pendingSegments = [];
          pendingBytes = 0;
        }
      }
    }

    if (pendingBytes) await flushChunk(makeChunk(pendingSegments, pendingBytes));
    if (!totalBytes) throw Object.assign(new Error('上传内容为空'), { status: 415 });

    await database.prepare(`
      INSERT INTO media_objects (id, expires_at, mime, total_bytes, chunk_count)
      VALUES (?1, ?2, ?3, ?4, ?5)
    `).bind(id, expiresAt, mime, totalBytes, chunkIndex).run();
    return { bytes: totalBytes };
  } catch (error) {
    await reader.cancel(error).catch(() => {});
    await rollbackMedia(database, id, windowStart, reservedBytes, reservedUploads).catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}

export async function getMedia(database, id, expiresAt, now = Date.now()) {
  const item = await database.prepare(`
    SELECT mime, expires_at, total_bytes, chunk_count
    FROM media_objects
    WHERE id = ?1 AND expires_at = ?2
  `).bind(id, expiresAt).first();
  if (!item || Number(item.expires_at) <= now) return null;

  const chunkCount = Number(item.chunk_count);
  const totalBytes = Number(item.total_bytes);
  if (!Number.isInteger(chunkCount) || chunkCount < 1 || !Number.isSafeInteger(totalBytes) || totalBytes < 1 || totalBytes > MAX_MEDIA_BYTES) {
    throw new TypeError('Stored media metadata is invalid');
  }

  let chunkIndex = 0;
  let emittedBytes = 0;
  const body = new ReadableStream({
    async pull(controller) {
      if (chunkIndex >= chunkCount) {
        if (emittedBytes !== totalBytes) {
          controller.error(new TypeError('Stored media length is invalid'));
          return;
        }
        controller.close();
        return;
      }
      const row = await database.prepare(`
        SELECT payload
        FROM media_chunks
        WHERE id = ?1 AND expires_at = ?2 AND chunk_index = ?3
      `).bind(id, expiresAt, chunkIndex).first();
      if (!row) {
        controller.error(new TypeError('Stored media chunk is missing'));
        return;
      }
      const chunk = toBytes(row.payload);
      if (!chunk.byteLength || chunk.byteLength > MEDIA_CHUNK_BYTES || emittedBytes + chunk.byteLength > totalBytes) {
        controller.error(new TypeError('Stored media chunk is invalid'));
        return;
      }
      chunkIndex += 1;
      emittedBytes += chunk.byteLength;
      controller.enqueue(chunk);
    },
  });

  return { mime: String(item.mime), totalBytes, body };
}

export async function cleanupExpiredMedia(database, now = Date.now()) {
  await database.batch([
    database.prepare('DELETE FROM media_chunks WHERE expires_at <= ?1').bind(now),
    database.prepare('DELETE FROM media_objects WHERE expires_at <= ?1').bind(now),
    database.prepare('DELETE FROM relay_usage_windows WHERE window_start < ?1').bind(now - USAGE_WINDOW_MS - USAGE_BUCKET_MS),
  ]);
}