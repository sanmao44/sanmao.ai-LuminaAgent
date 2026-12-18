/**
 * Single registry for server-side JSON task domains.
 *
 * Every durable task file must be declared here so migration, local snapshots
 * and portable backups cannot silently drift apart. `agent-project-access.json`
 * is intentionally local-only: it is bound to a machine/user/project grant and
 * must never be exported as a portable backup secret.
 */
export const SQLITE_TASK_FILES = [
  'agent-assistant-runs.json',
  'agent-progress.json',
  'cangyuan-creative-tasks.json',
  'clone-jobs.json',
  'upscale-tasks.json',
  'video-tasks.json',
  'agent-project-access.json',
] as const;

export const PORTABLE_TASK_FILES = [
  'agent-assistant-runs.json',
  'agent-progress.json',
  'cangyuan-creative-tasks.json',
  'clone-jobs.json',
  'upscale-tasks.json',
  'video-tasks.json',
] as const;

export const LOCAL_ONLY_TASK_FILES = ['agent-project-access.json'] as const;

export type SqliteTaskFileName = (typeof SQLITE_TASK_FILES)[number];
export type PortableTaskFileName = (typeof PORTABLE_TASK_FILES)[number];


/** Strictly validate durable task arrays before replacement; never filter bad rows into data loss. */
export function validateDurableTaskRecords(value: unknown, fileName: string): Array<Record<string, unknown> & { id: string }> {
  if (!Array.isArray(value)) throw new Error(`任务存储格式无效：${fileName}`);
  const ids = new Set<string>();
  return value.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)
      || typeof (item as { id?: unknown }).id !== 'string' || !(item as { id: string }).id.trim()) {
      throw new Error(`任务记录格式无效：${fileName}#${index}`);
    }
    const record = item as Record<string, unknown> & { id: string };
    if (ids.has(record.id)) throw new Error(`任务记录 ID 重复：${fileName}#${record.id}`);
    ids.add(record.id);
    return record;
  });
}
