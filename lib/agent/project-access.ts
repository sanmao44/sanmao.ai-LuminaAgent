import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createTaskRepository } from '@/lib/repositories/task-repository';
import { AGENT_PROJECT_GRANT_TTL_MS, isAgentProjectDirectory, type AgentProjectGrant } from '@/packages/contracts/project-command';
import { addFilesystemRoot, listFilesystemRoots, listFilesystemWriteRoots, removeFilesystemRoot, samePath, setFilesystemRootWrite } from '@/lib/mcp/filesystem-roots';
import { createProjectCommandPort } from './project-command';
import { createProjectTypecheckPort, validateAuthorizedDirectory } from './project-typecheck';

type GrantRecord = AgentProjectGrant & { id: string; createdAt: string; bindingHash: string; tokenHash: string };
export type ProjectAccessBinding = { origin: string; owner: string };

const grantId = 'local-project-grant';
const grants = createTaskRepository<GrantRecord>({ fileName: 'agent-project-access.json', fileMode: 0o600, maxList: 1, cacheReads: false });
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const bindingHash = (binding: ProjectAccessBinding) => digest(JSON.stringify([binding.origin, binding.owner]));

export function listLocalProjectDirectories() {
  const roots = listFilesystemRoots();
  return [...new Set(roots.flatMap((root) => {
    const checked = validateAuthorizedDirectory(root, roots);
    return checked.ok && isAgentProjectDirectory(checked.directory) ? [checked.directory] : [];
  }))];
}

/** A native picker result may add read access, but cannot change existing write access. */
export function addPickedLocalProject(directory: string) {
  const checked = validateAuthorizedDirectory(directory, [directory]);
  if (!checked.ok) throw new Error(checked.reason);
  if (!isAgentProjectDirectory(checked.directory)) throw new Error('项目路径太长或不受支持，请选择另一个目录。');
  if (!listFilesystemRoots().some((root) => samePath(root, checked.directory))) addFilesystemRoot(checked.directory);
  return checked.directory;
}

/** Revoke an exact registered root without touching the directory or its contents. */
export function removeLocalProjectDirectory(directory: string) {
  if (!isTrustedLocalProject(directory)) return false;
  removeFilesystemRoot(directory);
  return true;
}

/** Use the existing exact, configured project roots; nothing is granted by a chat/model path. */
export function eligibleLocalProjects(projects = listLocalProjectDirectories()) {
  const command = createProjectCommandPort();
  const typecheck = createProjectTypecheckPort();
  return projects.filter((root) => command.validateDirectory(root, projects).ok || typecheck.validateDirectory(root, projects).ok);
}

/** Project-scoped write access is only a projection of the existing Filesystem root grant. */
export function listLocalProjectWriteDirectories(projects = listLocalProjectDirectories()) {
  const writeRoots = listFilesystemWriteRoots();
  return projects.filter((project) => writeRoots.some((root) => samePath(root, project)));
}

export function setLocalProjectWriteAccess(directory: string, write: boolean) {
  if (!isTrustedLocalProject(directory)) return false;
  setFilesystemRootWrite(directory, write);
  return true;
}

function isTrustedLocalProject(directory: string) {
  return isAgentProjectDirectory(directory) && listLocalProjectDirectories().some((project) => samePath(project, directory));
}

function publicGrant(record: GrantRecord): AgentProjectGrant {
  return { revision: record.revision, directory: record.directory, expiresAt: record.expiresAt };
}

function ownsGrant(record: GrantRecord, binding: ProjectAccessBinding, token: string) {
  return /^[\da-f]{64}$/u.test(token) && digest(token) === record.tokenHash && bindingHash(binding) === record.bindingHash;
}

export async function readLocalProjectGrant(binding: ProjectAccessBinding, token: string, revision?: string) {
  if (!token || revision === '') return null;
  const record = await grants.find(grantId);
  if (!record || record.expiresAt <= Date.now() || !ownsGrant(record, binding, token)
    || (revision !== undefined && record.revision !== revision) || !isTrustedLocalProject(record.directory)) return null;
  return record.expiresAt > Date.now() ? publicGrant(record) : null;
}

export async function grantLocalProjectAccess(binding: ProjectAccessBinding, directory: string) {
  if (!isTrustedLocalProject(directory)) return null;
  const token = randomBytes(32).toString('hex');
  const grant = await grants.mutate((records) => {
    if (!isTrustedLocalProject(directory)) return null;
    const now = Date.now();
    const record = {
      id: grantId, revision: randomUUID(), directory, createdAt: new Date(now).toISOString(),
      expiresAt: now + AGENT_PROJECT_GRANT_TTL_MS, tokenHash: digest(token), bindingHash: bindingHash(binding),
    };
    records.splice(0, records.length, record);
    return publicGrant(record);
  });
  return grant ? { grant, token } : null;
}

export async function revokeLocalProjectAccess(binding: ProjectAccessBinding, token: string) {
  if (!token) return;
  await grants.mutate((records) => {
    const index = records.findIndex((record) => record.id === grantId && ownsGrant(record, binding, token));
    if (index >= 0) records.splice(index, 1);
  });
}
