import { createAgentTerminalApplication } from './agent-terminal-application';
import { listLocalProjectDirectories } from '@/lib/agent/project-access';
import { createProjectTerminalPort } from '@/lib/agent/project-terminal';
import { createProjectTerminalSessionPort } from '@/lib/agent/project-terminal-session';

const projectTerminal = createProjectTerminalPort();
const sessions = createProjectTerminalSessionPort({
  listAuthorizedRoots: () => projectTerminal.listAuthorizedRoots(),
  validateDirectory: (directory, roots) => projectTerminal.validateDirectory(directory, roots),
});

export const agentTerminalApplication = createAgentTerminalApplication({
  sessions,
  projectTerminal,
  listProjects: listLocalProjectDirectories,
});
