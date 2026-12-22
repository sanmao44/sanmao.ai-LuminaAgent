import { createHash } from 'node:crypto';
import path from 'node:path';
import type { AgentProjectWorktreeInfrastructurePort } from '@/packages/contracts/project-worktree';

/** Host path semantics and stable identifiers stay outside the framework-free Tool Runtime. */
export const projectWorktreeInfrastructure: AgentProjectWorktreeInfrastructurePort = {
  canonicalPath(value) {
    const normalized = value.replace(/\\/gu, path.sep).replace(/\//gu, path.sep);
    if (!path.isAbsolute(normalized) || /[\u0000-\u001f\u007f]/u.test(normalized)) return null;
    return path.resolve(normalized);
  },
  pathKey(value) {
    const normalized = path.resolve(value).replace(/\\/gu, '/').replace(/\/+$/u, '');
    return process.platform === 'win32' || process.platform === 'darwin' ? normalized.toLocaleLowerCase() : normalized;
  },
  isWithin(parent, child) {
    const relative = path.relative(parent, child);
    return relative === '' || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`));
  },
  reserve(runId, projectDirectory) {
    const id = createHash('sha256').update(runId, 'utf8').digest('hex').slice(0, 20);
    const relativePath = `.sanmao-agent-worktrees/agent-${id}`;
    return {
      relativePath,
      branch: `sanmao/agent-${id}`,
      targetDirectory: path.resolve(projectDirectory, '.sanmao-agent-worktrees', `agent-${id}`),
    };
  },
};
