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
