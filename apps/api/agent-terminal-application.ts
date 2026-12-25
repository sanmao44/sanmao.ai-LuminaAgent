import type { AgentTerminalSessionPort, AgentTerminalSessionSnapshot } from '@/packages/contracts/agent-terminal';
import type { AgentProjectTerminalPort } from '@/packages/contracts/project-terminal';
import { isAgentProjectDirectory } from '@/packages/contracts/project-command';

export class AgentTerminalApplicationError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'AgentTerminalApplicationError';
  }
}

export function createAgentTerminalApplication(dependencies: {
  sessions: AgentTerminalSessionPort;
  projectTerminal: AgentProjectTerminalPort;
  listProjects: () => readonly string[];
}) {
  function getOwned(owner: string, sessionId: string, after = 0) {
    const snapshot = dependencies.sessions.read({ owner, sessionId, after });
    if (!snapshot) throw new AgentTerminalApplicationError('找不到这个终端会话，或它已在服务重启后结束。', 404);
    return snapshot;
  }

  return {
    async start(input: { owner: string; directory: string; rows: number; columns: number }): Promise<AgentTerminalSessionSnapshot> {
      if (!input.owner || !isAgentProjectDirectory(input.directory)) {
        throw new AgentTerminalApplicationError('请先选择一个本机项目，再启动终端。', 400);
      }
      if (!dependencies.listProjects().includes(input.directory)) {
        throw new AgentTerminalApplicationError('所选目录不在已授权项目列表中；请重新选择本机项目。', 403);
      }
      const selected = dependencies.projectTerminal.validateDirectory(input.directory,
        dependencies.projectTerminal.listAuthorizedRoots());
      if (!selected.ok || selected.directory !== input.directory) {
        throw new AgentTerminalApplicationError(selected.ok ? '项目目录在终端启动期间发生变化。' : selected.reason, 403);
      }
      try { return await dependencies.sessions.start(input); }
      catch (error: unknown) {
        throw new AgentTerminalApplicationError(error instanceof Error ? error.message : '安全沙箱终端启动失败；没有退回普通 Shell。', 503);
      }
    },
    read(input: { owner: string; sessionId: string; after: number }) {
      return getOwned(input.owner, input.sessionId, input.after);
    },
    write(input: { owner: string; sessionId: string; data: string }) {
      if (!dependencies.sessions.write(input)) throw new AgentTerminalApplicationError('终端已结束，无法继续输入。', 409);
    },
    resize(input: { owner: string; sessionId: string; rows: number; columns: number }) {
      if (!dependencies.sessions.resize(input)) throw new AgentTerminalApplicationError('终端已结束或尺寸无效。', 409);
    },
    async stop(input: { owner: string; sessionId: string }) {
      const snapshot = await dependencies.sessions.stop(input);
      if (!snapshot) throw new AgentTerminalApplicationError('找不到这个终端会话。', 404);
      return snapshot;
    },
  };
}

export type AgentTerminalApplication = ReturnType<typeof createAgentTerminalApplication>;
