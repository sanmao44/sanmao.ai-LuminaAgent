import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createTaskRepository } from '@/lib/repositories/task-repository';
import { AGENT_PROJECT_GRANT_TTL_MS, type AgentProjectGrant } from '@/packages/contracts/project-command';
import { createProjectCommandPort } from './project-command';
import { createProjectTypecheckPort } from './project-typecheck';

type GrantRecord = AgentProjectGrant & { id: string; createdAt: string; bindingHash: string; tokenHash: string };
export type ProjectAccessBinding = { origin: string; owner: string };

const grantId = 'local-project-grant';
const grants = createTaskRepository<GrantRecord>({ fileName: 'agent-project-access.json', fileMode: 0o600, maxList: 1 });
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const bindingHash = (binding: ProjectAccessBinding) => digest(JSON.stringify([binding.origin, binding.owner]));

/** Use the existing exact, configured project roots; nothing is granted by a chat/model path. */
export function eligibleLocalProjects() {
  const command = createProjectCommandPort();
  const typecheck = createProjectTypecheckPort();
  const roots = command.listAuthorizedRoots();
  return [...new Set(roots.flatMap((root) => {
    const script = command.validateDirectory(root, roots);
    if (script.ok) return [script.directory];
    const types = typecheck.validateDirectory(root, roots);
    return types.ok ? [types.directory] : [];
  }))];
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
    || (revision !== undefined && record.revision !== revision) || !eligibleLocalProjects().includes(record.directory)) return null;
  return record.expiresAt > Date.now() ? publicGrant(record) : null;
}

export async function grantLocalProjectAccess(binding: ProjectAccessBinding, directory: string) {
  if (!eligibleLocalProjects().includes(directory)) return null;
  const token = randomBytes(32).toString('hex');
  const grant = await grants.mutate((records) => {
    if (!eligibleLocalProjects().includes(directory)) return null;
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
