import { executeMcpManageCapability, executeMcpCapability, executeTabbitCapability, type McpCapabilityPorts } from './mcp-capability';
import type { CanvasPatch } from '../contracts/canvas';
import type { ChatMessage } from '../contracts/chat';
import type { SkillCapabilityPorts, SkillContext } from '../contracts/skill';
import type { ToolPolicyDecision } from '../contracts/tool';
import type { ToolRuntimeCall } from './runtime';
import type { RuntimeObserver } from '../contracts/observability';
import type { ToolRuntimeState, ToolCall } from './capability-state';
import type { AgentGeneratedFile } from '../contracts/agent';
import { executeCanvasCapability, executeFileCapability, executeVideoDownloadCapability } from './native-capabilities';
import type { VideoDownloadBrowserSession } from '../contracts/video-download';
import { executeImageCapability, type ImageCapabilityPorts } from './image-capability';
import { executeSkillCapability } from './skill-capability';
import { executeArtifactCapability, type ArtifactCapabilityInfrastructure } from './artifact-capability';
import { executeProjectCommandCapability } from './project-command-capability';
import type { AgentProjectCommandPort } from '../contracts/project-command';
import type { AgentProjectTerminalJobsPort, AgentProjectTerminalPort, AgentProjectWorkspaceSnapshot } from '../contracts/project-terminal';
import type { AgentProjectFilesystemPort } from '../contracts/project-filesystem';
import type { AgentCommandReceipt, AgentCommandStep } from '../contracts/local-command';
import { executeProjectTerminalCapability } from './project-terminal-capability';
import { executeProjectTerminalJobCancelCapability, executeProjectTerminalJobDetachCapability, executeProjectTerminalJobsCapability } from './project-terminal-jobs-capability';
import { executeProjectGitReviewCapability, type ProjectGitReviewScope } from './project-git-review-capability';
import { executeProjectWorktreeInventoryCapability } from './project-worktree-inventory-capability';
import { executeProjectWorktreeCreateCapability } from './project-worktree-create-capability';
import type { AgentProjectWorktreeInfrastructurePort } from '../contracts/project-worktree';
import { executeProjectFilesystemCapability } from './project-filesystem-capability';
import { executeAssetDiscoveryCapability } from './asset-discovery-capability';
import type { AgentAssetDiscoveryPort } from '../contracts/asset-discovery';
import type { AgentPlanUpdatePort } from '../contracts/agent-plan-update';
import { executeAgentPlanUpdateCapability } from './agent-plan-update-capability';
export interface ToolExecutionAdapterBindings {
  observer?: RuntimeObserver;
  toolExecutionKind(name: unknown, tools: readonly unknown[]): string | null;
  mcpTools: readonly unknown[];
  /** All definitions exposed in this request, including request-local native tools. */
  toolDefinitions?: readonly unknown[];
  reportToolProgress(patch: unknown): void;
  agentToolProgress(kind: unknown, name: string, mcp?: NonNullable<ToolPolicyDecision['tool']>['mcp']): unknown;
  latest?: { content?: unknown };
  requestController: AbortController;
  normalizeGeneratedFile(raw: unknown, index: number): AgentGeneratedFile | null;
  deliverGeneratedFile?: (file: AgentGeneratedFile) => Promise<AgentGeneratedFile>;
  skillContext: SkillContext;
  skillPorts?: SkillCapabilityPorts;
  skillInstaller: { kind: 'agent'; name: string; detail: string };
  canvasDocument?: unknown;
  parseToolArguments(raw?: string): unknown;
  mcpPorts: McpCapabilityPorts;
  imagePorts: ImageCapabilityPorts;
  artifactInfrastructure: ArtifactCapabilityInfrastructure;
  saveArtifactToProject?: (artifactId: string) => Promise<{ fileName: string } | { error: string } | null>;
  validateCanvasPatch(document: unknown, patch: CanvasPatch): { ok: true } | { ok: false; error: string; operationIndex?: number };
  agentRunId?: string | null;
  executionPublicState: { settings: { imageStoragePath?: string } };
  videoDownload?: (input: { url: string; outputDirectory: string; format?: 'best' | 'bestvideo+bestaudio/best'; cookiesFromBrowser?: VideoDownloadBrowserSession; signal: AbortSignal; onProgress?: (line: string) => void }) => Promise<{ filePath: string; bytes: number }>;
  deliverVideoToProject?: (input: { file: AgentGeneratedFile; sourcePath: string; sourceRoot: string }) => Promise<AgentGeneratedFile>;
  videoStoragePath?: string;
  projectCommand?: AgentProjectCommandPort;
  projectTerminal?: AgentProjectTerminalPort;
  projectWorktree?: AgentProjectWorktreeInfrastructurePort;
  projectTerminalJobs?: AgentProjectTerminalJobsPort;
  projectTerminalDirectory?: string;
  projectGitReviewScope?: ProjectGitReviewScope;
  projectWorkspaceBaseline?: AgentProjectWorkspaceSnapshot | null;
  onProjectWorktreeCreated?: (directory: string, baseline: AgentProjectWorkspaceSnapshot | null) => void;
  projectFilesystem?: AgentProjectFilesystemPort;
  projectFilesystemDirectory?: string;
  authorizeFullAccessProjectWrite?: () => Promise<boolean>;
  onProjectTerminalStep?: (step: AgentCommandStep) => void;
  assetDiscovery?: AgentAssetDiscoveryPort;
  agentPlanUpdate?: AgentPlanUpdatePort;
}
export type ToolCallRun = { results: ChatMessage[]; deferred?: true; stalled?: true };
export type ToolExecutionAdapterDependencies = ToolExecutionAdapterBindings & { state: ToolRuntimeState };
export function createToolExecutionAdapter(dependencies: ToolExecutionAdapterDependencies) {
  const { state, observer, toolExecutionKind, mcpTools, toolDefinitions = mcpTools, reportToolProgress, agentToolProgress, latest, requestController, normalizeGeneratedFile, deliverGeneratedFile, skillContext, skillPorts, skillInstaller, canvasDocument, parseToolArguments, validateCanvasPatch, imagePorts, mcpPorts, artifactInfrastructure, saveArtifactToProject, agentRunId, executionPublicState, videoDownload, deliverVideoToProject, videoStoragePath, projectCommand, projectTerminal, projectWorktree, projectTerminalJobs, projectTerminalDirectory, projectFilesystem, projectFilesystemDirectory, authorizeFullAccessProjectWrite, onProjectTerminalStep, assetDiscovery, agentPlanUpdate } = dependencies;
  let activeProjectTerminalDirectory = projectTerminalDirectory;
  let activeProjectWorkspaceBaseline = dependencies.projectWorkspaceBaseline;
  return async (input: { call: ToolRuntimeCall; policy: ToolPolicyDecision; args: Record<string, unknown>; executionContext?: unknown }): Promise<ToolCallRun> => {
    const { call, policy, args } = input;
    const executionContext = input.executionContext as { stepCalls: readonly ToolCall[]; callIndex: number } | undefined;
    const stepCalls = executionContext?.stepCalls || [call];
    const callIndex = executionContext?.callIndex || 0;
    let { generatedFiles, canvasPatch, mcpToolCallCount, mcpTurnBudget, usedMcpTools, browserUses, browserRecoveryNeeded, generated, browserDownloadCount, stalledMcpReason, preparedCaption, batchItems, generations, recentPageText } = state;
    const results: ChatMessage[] = [];
      const kind = toolExecutionKind(call?.function?.name, toolDefinitions);
      reportToolProgress(agentToolProgress(kind, String(call?.function?.name || ''), policy.tool?.mcp));
      if (kind === 'project-worktree-create') {
        const execution = await executeProjectWorktreeCreateCapability({
          call, signal: requestController.signal, port: projectTerminal, directory: projectTerminalDirectory,
          runId: agentRunId, worktree: projectWorktree, onStep: onProjectTerminalStep,
        });
        if (execution.result.ok && 'workingDirectory' in execution) {
          activeProjectTerminalDirectory = execution.workingDirectory;
          activeProjectWorkspaceBaseline = execution.workspaceBaseline;
          dependencies.onProjectWorktreeCreated?.(execution.workingDirectory, execution.workspaceBaseline);
        }
        results.push(execution.message);
        return { results };
      }
      if (kind === 'project-git-review') {
        const execution = await executeProjectGitReviewCapability({
          call, signal: requestController.signal, port: projectTerminal, directory: activeProjectTerminalDirectory,
          scope: dependencies.projectGitReviewScope || 'agent-run', baseline: activeProjectWorkspaceBaseline,
          onStep: onProjectTerminalStep,
        });
        results.push(execution.message);
        return { results };
      }
      if (kind === 'project-worktree-inventory') {
        const execution = await executeProjectWorktreeInventoryCapability({
          call, signal: requestController.signal, port: projectTerminal, directory: activeProjectTerminalDirectory,
          onStep: onProjectTerminalStep,
        });
        results.push(execution.message);
        return { results };
      }
      if (kind === 'plan-update') {
        const execution = executeAgentPlanUpdateCapability({ callId: call.id, args, signal: requestController.signal, port: agentPlanUpdate });
        results.push(execution.message);
        return { results };
      }
      if (kind === 'file') {
        const execution = executeFileCapability({
          callId: call.id,
          args,
          signal: requestController.signal,
          normalizeGeneratedFile,
        });
        if (execution.files?.length) {
          const files = deliverGeneratedFile ? await Promise.all(execution.files.map(deliverGeneratedFile)) : execution.files;
          generatedFiles.push(...files);
        }
        results.push(execution.message);
        return { results };
      }
      if (kind === 'video-download') {
        const execution = await executeVideoDownloadCapability({
          callId: call.id,
          args,
          signal: requestController.signal,
          videoDownload,
          deliverVideoToProject,
          videoStoragePath,
          onProgress: (line) => reportToolProgress(agentToolProgress('video-download', line.slice(0, 160))),
        });
        if (execution.files?.length) generatedFiles.push(...execution.files);
        results.push(execution.message);
        return { results };
      }
      if (kind === 'artifact') {
        results.push(await executeArtifactCapability({ state, call, args, signal: requestController.signal, imageStoragePath: executionPublicState.settings.imageStoragePath, infrastructure: { ...artifactInfrastructure, ...(saveArtifactToProject ? { saveArtifactToProject } : {}) } }));
        return { results };
      }
      if (kind === 'skill') {
        results.push(await executeSkillCapability({ state, call, args, skillContext, skillPorts, signal: requestController.signal, installer: skillInstaller, parseToolArguments }));
        return { results };
      }
      if (kind === 'canvas') {
        const execution = executeCanvasCapability({
          callId: call.id,
          args,
          signal: requestController.signal,
          canvasDocument,
          parseToolArguments: () => parseToolArguments(call.function?.arguments),
          validateCanvasPatch,
          runId: agentRunId || undefined,
        });
        if (execution.canvasPatch) canvasPatch = execution.canvasPatch;
        results.push(execution.message);
        return { results };
      }
      if (kind === 'mcp-manage') return executeMcpManageCapability({ ...mcpPorts, state, call, policy, args, stepCalls, callIndex });
      if (kind === 'tabbit') return executeTabbitCapability({ ...mcpPorts, state, call, policy, args, stepCalls, callIndex });
      if (kind === 'mcp') return executeMcpCapability({ ...mcpPorts, state, call, policy, args, stepCalls, callIndex });
      if (kind === 'image') {
        return executeImageCapability({
          state, call, args, results, ports: imagePorts,
        });
      }
      if (kind === 'command') {
        if (call.function.name === 'project_terminal') {
          const receipt: AgentCommandReceipt | undefined = onProjectTerminalStep
            ? { id: call.id || 'project-terminal', onStep: onProjectTerminalStep }
            : undefined;
          const execution = await executeProjectTerminalCapability({
            call, args, signal: requestController.signal, port: projectTerminal,
            jobs: projectTerminalJobs, owner: agentRunId,
            directory: activeProjectTerminalDirectory, receipt,
            background: args.background === true,
          });
          results.push(execution.message);
          return { results };
        }
        if (call.function.name === 'project_terminal_jobs') {
          const execution = await executeProjectTerminalJobsCapability({
            call, args, signal: requestController.signal, owner: agentRunId,
            terminal: projectTerminal, jobs: projectTerminalJobs, directory: activeProjectTerminalDirectory,
          });
          results.push(execution.message);
          return { results };
        }
        if (call.function.name === 'project_terminal_job_cancel') {
          const execution = await executeProjectTerminalJobCancelCapability({
            call, args, owner: agentRunId, terminal: projectTerminal, jobs: projectTerminalJobs,
            directory: activeProjectTerminalDirectory,
          });
          results.push(execution.message);
          return { results };
        }
        if (call.function.name === 'project_terminal_job_detach') {
          const execution = await executeProjectTerminalJobDetachCapability({
            call, args, owner: agentRunId, terminal: projectTerminal, jobs: projectTerminalJobs,
            directory: activeProjectTerminalDirectory,
          });
          results.push(execution.message);
          return { results };
        }
        const execution = await executeProjectCommandCapability({
          call,
          args,
          signal: requestController.signal,
          port: projectCommand,
          instruction: typeof latest?.content === 'string' ? latest.content : '',
          cwd: process.cwd(),
        });
        results.push(execution.message);
        return { results };
      }
      if (kind === 'project-filesystem') {
        const execution = await executeProjectFilesystemCapability({
          call,
          args,
          signal: requestController.signal,
          port: projectFilesystem,
          directory: projectFilesystemDirectory,
          authorizeFullAccessProjectWrite,
        });
        results.push(execution.message);
        return { results };
      }
      if (kind === 'asset-discovery') {
        const execution = await executeAssetDiscoveryCapability({
          call,
          args,
          signal: requestController.signal,
          port: assetDiscovery,
          instruction: typeof latest?.content === 'string' ? latest.content : '',
          cwd: process.cwd(),
        });
        results.push(execution.message);
        return { results };
      }
      Object.assign(state, { generatedFiles, canvasPatch, mcpToolCallCount, mcpTurnBudget, usedMcpTools, browserUses, browserRecoveryNeeded, generated, browserDownloadCount, stalledMcpReason, preparedCaption, batchItems, generations, recentPageText });
      return { results };
    };
}
