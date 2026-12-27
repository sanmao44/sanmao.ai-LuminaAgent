import { localDevicePort } from '@/lib/agent/local-device';
import type { LocalDevicePort } from '@/packages/contracts/local-device';
import type { HtmlReviewPort } from '@/packages/contracts/agent-html-review';
import { createHtmlReviewer } from '@/lib/agent/html-review';
import {
  chatCompletion,
  intentClassificationCompletion,
  externalRouteClassificationCompletion,
  chatCompletionStream,
  supportsChatReasoningEffort,
  describeProviderFailure,
  editImage,
  generateImage,
  generateImageWithReferences,
  imageDownloadAuth,
  type ChatMessage,
  type ChatContentPart,
} from '@/lib/providers';
import {
  collectArchiveEntries,
  generateArchiveArtifact,
  generateDocumentArtifact,
  generatePresentationArtifact,
  generateSpreadsheetArtifact,
  exportOfficeArtifactToPdf,
  isValidArtifactId,
  artifactDownloadUrl,
  artifactStore,
  readArtifactBytes,
} from '@/lib/artifacts';
import { transcribeLocalAudioFile, formatSrt } from '@/lib/transcription/local-whisper';
import { transcribeMoarkAudioFile } from '@/lib/transcription/moark-asr';
import { alignTranscriptTextToLocalTiming, applyReferenceTextToTranscript } from '@/lib/transcription/transcript-timing-alignment';
import { getStorageRoots, persistImageBuffer } from '@/lib/image-storage';
import {
  getPublicState,
  getRuntimeImageGenerationModel,
  getRuntimeImageModelCandidates,
  getRuntimeImageModelForCapability,
  getRuntimeModel,
  getRuntimeModelCandidates,
  getRuntimeIntentClassifierModel,
  getRuntimeMoarkAudioProvider,
} from '@/lib/store';
import { filterModelsByActiveProviders } from '@/lib/provider-availability';
import { getProviderPreset } from '@/lib/provider-presets';
import { appendGenerationLog, finishGenerationLog, startGenerationLog } from '@/lib/generation-log';
import { persistGenerationResult } from '@/lib/generation-persistence';
import { planSearch, searchWeb, type SearchResponse } from '@/lib/web-search';
import { callMcpTool, MCP_CALL_TIMEOUT_MS, MCP_TOOL_MAX_CALLS_PER_TURN, MCP_TURN_TIME_BUDGET_MS } from '@/lib/mcp/client';
import { MCP_TOOL_SEPARATOR, lazyMcpGroupKeywords, loadMcpToolRuntime, mcpServersForTurn } from '@/lib/mcp/tools';
import { listMcpServers } from '@/lib/mcp/store';
import { BROWSER_EXECUTION_LIMITS, browserExternalBlocker, browserTextNeedsContinuation, browserTextSubmissionGap, type BrowserToolUse } from '@/lib/mcp/browser-guidance';
import { BROWSER_TOOL_GUIDE, TABBIT_BROWSER_TOOL_GUIDE } from '@/lib/mcp/browser-guidance';
import { guardMcpServerCall } from '@/lib/mcp/filesystem-policy';
import { importBrowserArtifacts, shouldImportBrowserArtifacts } from '@/lib/mcp/browser-downloads';
import { noteRemoteCatalogCallFailure, noteRemoteCatalogCallSuccess } from '@/lib/mcp/catalog-remote';
import { listFilesystemRoots, listFilesystemWriteRoots } from '@/lib/mcp/filesystem-roots';
import { recordMcpCall, summarizeMcpAuditText, type McpAuditDecision } from '@/lib/mcp/audit';
import { runMcpManageAction } from '@/lib/mcp/admin';
import { isMcpRuntimeAction, runMcpRuntimeAction } from '@/lib/mcp/runtime-admin';
import { prepareAgentDesktopRuntime } from '@/lib/mcp/catalog-runtime';
import { nativeSearchIsEnabled, runNativeWebSearch, stripNativeSearchProcess, type NativeSearchResult } from '@/lib/native-web-search';
import { isTabbitCliAvailable, runTabbitBrowserAction } from '@/lib/tabbit-cli';
import { importLocalImage, isLocalImageRead } from '@/lib/agent/local-image';
import { verifyFilesystemMove } from '@/lib/agent/filesystem-result';
import { callFilesystemEdit, isFilesystemEditCall, prepareFilesystemEdit } from '@/lib/mcp/filesystem-edit';
import { isFilesystemTextSearchCall, searchFilesystemText } from '@/lib/mcp/filesystem-search';
import { stripToolCallMarkup } from '@/lib/skills';
import { discoverMcpForRequest } from '@/lib/mcp/discovery';
import { noteAgentModelFailure, noteAgentModelSuccess, orderAgentModelCandidates } from '@/lib/agent/model-health';
import { resolveLocalDataDir } from '@/lib/data-paths';
import path from 'node:path';
import type { AudioTranscriptionModelSelection } from '@/packages/contracts/audio-transcription';
import { transcribeWithSelectedModel } from './audio-transcription-composition';
import { BufferedRuntimeObserver, CompositeRuntimeObserver, type RuntimeObserver } from '@/packages/contracts/observability';
import type { SkillCapabilityPorts } from '@/packages/contracts/skill';
import type { AgentAssetDiscoveryPort } from '@/packages/contracts/asset-discovery';
import { FileRuntimeObserver } from '@/packages/observability/index';
import { createProviderCoordinator, type ProviderRuntime } from '@/packages/model-runtime/provider-coordinator';
import { createAgentModelInvoker } from '@/packages/model-runtime/agent-invoker';
import { randomUUID } from 'node:crypto';
import type { ModelProviderAttemptEvent } from '@/packages/contracts/model';
import { readProviderUsage } from '@/packages/model-runtime/usage';
import {
  buildAgentSkillContext,
  buildSkillToolContent,
  fetchSkillText,
  installSkill,
  installSkillFromDocument,
  parseGithubSkillTarget,
  readSkill,
  readSkillFile,
  recordSkillUsage,
  searchSkills,
  listSkills,
  installBundledSkillForGithub,
  SKILL_INSTALL_MAX_PER_REQUEST,
  SKILL_TOOL_MAX_CALLS,
  type SkillRecord as LegacySkillRecord,
} from '@/lib/skills';
import { fetchSkillFilesFromGithub } from '@/lib/skill-archive';
import { isIntentClassifierModel } from '@/lib/intent-classifier';
import { downloadWithYtDlp } from '@/lib/yt-dlp-adapter';
import { getDefaultVideoStoragePath } from '@/lib/video-storage';
import { resolveFfmpeg } from '@/lib/video-trim-service';
import { probeMediaSeconds } from '@/lib/clone/media';
import { createAssetDiscoveryPort } from '@/lib/asset-discovery';
import { routeSkillRequest as routeSkillRequestFromMetadata } from '@/packages/agent-core/skill-routing';
import type { SkillRouteDecision, SkillRouteOptions } from '@/packages/contracts/skill';
import type { AgentProjectTypecheckPort } from '@/packages/contracts/agent';
import { createProjectTypecheckPort, isSelectedProjectDirectory } from '@/lib/agent/project-typecheck';
import type { ProjectRetestPort, ProjectRetest } from '@/packages/contracts/agent-project-retest';
import { fingerprintRetestProject } from '@/lib/agent/project-retest-fingerprint';
import { resumeMcpJob } from './agent-mcp-job-resume';
import type { McpJobReadback } from '@/packages/contracts/mcp';
import { assessToolApproval, normalizeMcpApprovalPolicy, toolApprovalPolicy } from '@/lib/agent/approval';
import { projectTerminalTool } from '@/lib/tools/terminal';
import { runProjectRetest } from './agent-project-retest';
import type { AgentManagedExecutionControl } from './agent-assistant-runs';
import type { ModelBilling } from '@/lib/types';
import type { AgentProjectCommandPort } from '@/packages/contracts/project-command';
import { createProjectCommandPort } from '@/lib/agent/project-command';
import type { AgentProjectTerminalPort } from '@/packages/contracts/project-terminal';
import { createProjectTerminalPort } from '@/lib/agent/project-terminal';
import type { AgentProjectTerminalJobsPort } from '@/packages/contracts/project-terminal';
import { projectTerminalJobsPort } from '@/lib/agent/project-terminal-jobs';
import type { AgentProjectWorktreeManagementPort, AgentProjectWorktreePort } from '@/packages/contracts/project-worktree';
import { createProjectWorktreeManagementPort, createProjectWorktreePort } from '@/lib/agent/project-worktree';
import type { AgentProjectFilesystemPort } from '@/packages/contracts/project-filesystem';
import { createAgentProjectFilesystemPort } from '@/lib/agent/project-filesystem';
import { createAgentImageReviewer, verifySavedAgentImage } from '@/lib/creative-review/image';
import { reviewCreativeVisualsLocally } from '@/lib/creative-review/local-vision';
import type { CreativeVisualReviewer } from '@/packages/contracts/creative-review-visual';
import { reviewImageConsistencyLocally } from '@/lib/creative-review/local-image-consistency';
import type { CreativeImageReviewer } from '@/packages/contracts/creative-review-image';
import type { AgentSavedImageDelivery } from '@/packages/contracts/agent-image-delivery';
import { deliverSavedAgentImage } from '@/packages/tool-runtime/image-delivery-capability';
import { beginRuntimeRequest } from '@/lib/runtime-operation';
import { applicationJson } from './agent-application-contract';

export type AgentCompositionRuntime = ProviderRuntime & {
  provider: Parameters<typeof chatCompletion>[0];
  model: {
    id: string;
    rawId: string;
    displayName: string;
    contextWindow?: number;
    maxInputTokens?: number;
    maxOutputTokens?: number;
    billing?: ModelBilling;
    capabilities: readonly string[];
  };
};

export type AgentChatMessage = ChatMessage;
export type AgentChatContentPart = ChatContentPart;
export type AgentSearchResponse = SearchResponse;
export type AgentNativeSearchResult = NativeSearchResult;
export type AgentBrowserToolUse = BrowserToolUse;
export type AgentMcpAuditDecision = McpAuditDecision;
export const AGENT_BROWSER_EXECUTION_LIMITS = BROWSER_EXECUTION_LIMITS;

type AudioTranscriberInput = {
  artifactId: string;
  referenceText?: string;
  signal?: AbortSignal;
  onProgress?: (stage: 'loading-model' | 'transcribing') => void;
};
type AudioTranscriber = (input: AudioTranscriberInput) => ReturnType<typeof transcribeLocalAudioFile>;
export const agentStripNativeSearchProcess = stripNativeSearchProcess;
export type AgentChatPayload = Parameters<typeof chatCompletion>[2];
export type AgentChatProvider = Parameters<typeof chatCompletion>[0];
export type AgentRawModelId = Parameters<typeof chatCompletion>[1];
export type AgentChatResponse = Awaited<ReturnType<typeof chatCompletion>>;
export type AgentChatStreamResponse = Awaited<ReturnType<typeof chatCompletionStream>>;
export type AgentMcpDiscovery = typeof discoverMcpForRequest;

/** Concrete infrastructure is assembled here and injected into the application. */
export type AgentApplicationInfrastructure = {
  projectTypecheck: AgentProjectTypecheckPort;
  projectCommand: AgentProjectCommandPort;
  projectTerminal: AgentProjectTerminalPort;
  projectTerminalJobs?: AgentProjectTerminalJobsPort;
  projectWorktree?: AgentProjectWorktreePort;
  projectWorktreeManagement?: AgentProjectWorktreeManagementPort;
  projectRetest?: ProjectRetestPort;
  device?: LocalDevicePort;
  assetDiscovery: AgentAssetDiscoveryPort;
  creativeReview: { reviewImageArtifact: CreativeImageReviewer; reviewHtml: HtmlReviewPort };
  provider: {
    chatCompletion: typeof chatCompletion;
    intentClassificationCompletion?: typeof intentClassificationCompletion;
    externalRouteClassificationCompletion?: typeof externalRouteClassificationCompletion;
    chatCompletionStream: typeof chatCompletionStream;
    supportsChatReasoningEffort: typeof supportsChatReasoningEffort;
    describeProviderFailure: typeof describeProviderFailure;
    editImage: typeof editImage;
    generateImage: typeof generateImage;
    generateImageWithReferences: typeof generateImageWithReferences;
    imageDownloadAuth: typeof imageDownloadAuth;
  };
  artifacts: {
    textFiles?: import('@/packages/contracts/artifact').TextArtifactDeliveryPort;
    collectArchiveEntries: typeof collectArchiveEntries;
    generateArchiveArtifact: typeof generateArchiveArtifact;
    generateDocumentArtifact: typeof generateDocumentArtifact;
    generatePresentationArtifact: typeof generatePresentationArtifact;
    generateSpreadsheetArtifact: typeof generateSpreadsheetArtifact;
    exportOfficeArtifactToPdf: import('@/packages/contracts/artifact').OfficePdfExportPort;
    isValidArtifactId: typeof isValidArtifactId;
    artifactDownloadUrl: typeof artifactDownloadUrl;
    getStorageRoots: typeof getStorageRoots;
  };
  transcription: {
    readArtifact: typeof artifactStore.read;
    saveArtifact: typeof artifactStore.save;
    transcribeAudioFile: typeof transcribeLocalAudioFile;
    getCloudTranscriber: (selection?: AudioTranscriptionModelSelection) => Promise<((input: {
      artifactId: string;
      referenceText?: string;
      signal?: AbortSignal;
      onProgress?: (stage: 'loading-model' | 'transcribing') => void;
    }) => ReturnType<typeof transcribeLocalAudioFile>) | null>;
    alignCloudTranscript: typeof alignTranscriptTextToLocalTiming;
    applyReferenceText: typeof applyReferenceTextToTranscript;
    formatSrt: typeof formatSrt;
  };
  models: {
    getPublicState: typeof getPublicState;
    getRuntimeImageGenerationModel: typeof getRuntimeImageGenerationModel;
    getRuntimeImageModelCandidates: typeof getRuntimeImageModelCandidates;
    getRuntimeImageModelForCapability: typeof getRuntimeImageModelForCapability;
    getRuntimeModel: typeof getRuntimeModel;
    getRuntimeModelCandidates: typeof getRuntimeModelCandidates;
    getRuntimeIntentClassifierModel?: typeof getRuntimeIntentClassifierModel;
    filterModelsByActiveProviders: typeof filterModelsByActiveProviders;
    getProviderPreset: typeof getProviderPreset;
  };
  persistence: {
    appendGenerationLog: typeof appendGenerationLog;
    finishGenerationLog: typeof finishGenerationLog;
    startGenerationLog: typeof startGenerationLog;
    persistGenerationResult: typeof persistGenerationResult;
  };
  web: { planSearch: typeof planSearch; searchWeb: typeof searchWeb };
  mcp: {
    callMcpTool: typeof callMcpTool;
    MCP_CALL_TIMEOUT_MS: typeof MCP_CALL_TIMEOUT_MS;
    MCP_TOOL_MAX_CALLS_PER_TURN: typeof MCP_TOOL_MAX_CALLS_PER_TURN;
    MCP_TURN_TIME_BUDGET_MS: typeof MCP_TURN_TIME_BUDGET_MS;
    MCP_TOOL_SEPARATOR: typeof MCP_TOOL_SEPARATOR;
    lazyMcpGroupKeywords: typeof lazyMcpGroupKeywords;
    loadMcpToolRuntime: typeof loadMcpToolRuntime;
    mcpServersForTurn: typeof mcpServersForTurn;
    listMcpServers: typeof listMcpServers;
    BROWSER_TOOL_GUIDE: typeof BROWSER_TOOL_GUIDE;
    TABBIT_BROWSER_TOOL_GUIDE: typeof TABBIT_BROWSER_TOOL_GUIDE;
    BROWSER_EXECUTION_LIMITS: typeof BROWSER_EXECUTION_LIMITS;
    browserExternalBlocker: typeof browserExternalBlocker;
    browserTextNeedsContinuation: typeof browserTextNeedsContinuation;
    browserTextSubmissionGap: typeof browserTextSubmissionGap;
    guardMcpServerCall: typeof guardMcpServerCall;
    importBrowserArtifacts: typeof importBrowserArtifacts;
    shouldImportBrowserArtifacts: typeof shouldImportBrowserArtifacts;
    noteRemoteCatalogCallFailure: typeof noteRemoteCatalogCallFailure;
    noteRemoteCatalogCallSuccess: typeof noteRemoteCatalogCallSuccess;
    listFilesystemRoots: typeof listFilesystemRoots;
    listFilesystemWriteRoots: typeof listFilesystemWriteRoots;
    recordMcpCall: typeof recordMcpCall;
    summarizeMcpAuditText: typeof summarizeMcpAuditText;
    runMcpManageAction: typeof runMcpManageAction;
    isMcpRuntimeAction: typeof isMcpRuntimeAction;
    runMcpRuntimeAction: typeof runMcpRuntimeAction;
    prepareAgentDesktopRuntime: typeof prepareAgentDesktopRuntime;
    discoverMcpForRequest: typeof discoverMcpForRequest;
  };
  browser: { isTabbitCliAvailable: typeof isTabbitCliAvailable; runTabbitBrowserAction: typeof runTabbitBrowserAction };
  filesystem: {
    projectFiles: AgentProjectFilesystemPort;
    persistImageBuffer: typeof persistImageBuffer;
    importLocalImage: typeof importLocalImage;
    isLocalImageRead: typeof isLocalImageRead;
    verifyFilesystemMove: typeof verifyFilesystemMove;
    prepareFilesystemEdit: typeof prepareFilesystemEdit;
    callFilesystemEdit: typeof callFilesystemEdit;
    isFilesystemEditCall: typeof isFilesystemEditCall;
    searchFilesystemText: typeof searchFilesystemText;
    isFilesystemTextSearchCall: typeof isFilesystemTextSearchCall;
  };
  skills: {
    buildAgentSkillContext: typeof buildAgentSkillContext;
    routeSkillRequest: (input: string, options?: { dataDir?: string } & SkillRouteOptions) => SkillRouteDecision;
    createCapabilityPorts: (dataDir?: string) => SkillCapabilityPorts;
    SKILL_TOOL_MAX_CALLS: typeof SKILL_TOOL_MAX_CALLS;
    stripToolCallMarkup: typeof stripToolCallMarkup;
  };
  search: { nativeSearchIsEnabled: typeof nativeSearchIsEnabled; runNativeWebSearch: typeof runNativeWebSearch; stripNativeSearchProcess: typeof stripNativeSearchProcess };
  data: { resolveLocalDataDir: typeof resolveLocalDataDir };
  video: {
    downloadWithYtDlp: typeof downloadWithYtDlp;
    getDefaultVideoStoragePath: typeof getDefaultVideoStoragePath;
    resolveFfmpeg?: typeof resolveFfmpeg;
  };
  health: { orderAgentModelCandidates: typeof orderAgentModelCandidates; noteAgentModelSuccess: typeof noteAgentModelSuccess; noteAgentModelFailure: typeof noteAgentModelFailure };
};

const projectRetest: ProjectRetestPort = {
  fingerprint: fingerprintRetestProject,
  authorize: async (directory) => normalizeMcpApprovalPolicy((await getPublicState()).settings.mcpApprovalPolicy) === 'full'
    && toolApprovalPolicy(projectTerminalTool.id) !== 'block' && isSelectedProjectDirectory(directory, listFilesystemRoots()),
};

export async function runComposedMcpJobReadback(proof: McpJobReadback, execution: AgentManagedExecutionControl) {
  const release = await beginRuntimeRequest('agent');
  try {
    return await resumeMcpJob(proof, execution, {
      listMcpServers, loadMcpToolRuntime, callMcpTool, guardMcpServerCall, recordMcpCall,
      MCP_CALL_TIMEOUT_MS, MCP_TOOL_MAX_CALLS_PER_TURN, MCP_TURN_TIME_BUDGET_MS,
      allowed: (definition, args) => {
        if (!definition.gating({ fileGeneration: false, deliveryRequest: false, skillsEnabled: false,
          imageAllowed: false, mcpAdmin: false, canvas: false })) return false;
        const assessment = assessToolApproval({ definition, args, policy: 'always', toolPolicy: toolApprovalPolicy(definition.id) });
        return !assessment.blocked && !assessment.required;
      },
    });
  } finally { await release(); }
}

export async function runComposedProjectRetest(proof: ProjectRetest, execution: AgentManagedExecutionControl) {
  const release = await beginRuntimeRequest('agent');
  try {
    return await runProjectRetest(proof, execution, projectRetest, createProjectTerminalPort({ listAuthorizedRoots: listFilesystemRoots }));
  } finally { await release(); }
}

export async function runComposedSavedAgentImageDelivery(receipt: AgentSavedImageDelivery, signal: AbortSignal) {
  const release = await beginRuntimeRequest('agent');
  try {
    const { settings } = await getPublicState();
    return applicationJson(await deliverSavedAgentImage(receipt, (input) => verifySavedAgentImage({
      ...input, storagePath: settings.imageStoragePath,
    }), signal));
  } finally {
    await release();
  }
}

export function createComposedProjectWorktreeManagementPort() {
  return createProjectWorktreeManagementPort({
    terminal: createProjectTerminalPort({ listAuthorizedRoots: listFilesystemRoots }),
  });
}

export function createAgentApplicationInfrastructure(): AgentApplicationInfrastructure {
  const reviewAgentVisuals: CreativeVisualReviewer = (input) => reviewCreativeVisualsLocally(input, { deadlineMs: 45_000 });
  const routeSkillRequest = (input: string, options: { dataDir?: string } & SkillRouteOptions = {}) => {
    const routeOptions: SkillRouteOptions = {
      ...(options.explicitSkillId ? { explicitSkillId: options.explicitSkillId } : {}),
      ...(options.requestMode ? { requestMode: options.requestMode } : {}),
    };
    // The platform guide has its own read-only routing before model selection.
    return routeSkillRequestFromMetadata(input, listSkills({ dataDir: options.dataDir, pending: false, includeBuiltIn: false }), routeOptions);
  };
  const createSkillCapabilityPorts = (dataDir?: string): SkillCapabilityPorts => ({
    maxCalls: SKILL_TOOL_MAX_CALLS,
    maxInstalls: SKILL_INSTALL_MAX_PER_REQUEST,
    searchSkills: (query, skills, limit) => searchSkills(query, skills.map((skill) => skill as LegacySkillRecord), limit),
    readSkill: (id, options) => readSkill(id, { ...options, dataDir }),
    readSkillFile: (id, filePath, options) => readSkillFile(id, filePath, { ...options, dataDir }),
    recordSkillUsage: (id, options) => { recordSkillUsage(id, { ...options, dataDir }); },
    buildSkillToolContent: (skill, file, offset) => buildSkillToolContent(skill as LegacySkillRecord, file, offset),
    installSkill: (input) => installSkill(input as Parameters<typeof installSkill>[0], { dataDir }),
    installSkillFromDocument: (input) => installSkillFromDocument(input as Parameters<typeof installSkillFromDocument>[0], { dataDir }),
    installBundledSkill: (input) => installBundledSkillForGithub(input as Parameters<typeof installBundledSkillForGithub>[0], { dataDir }),
    fetchSkillText: (source, options) => fetchSkillText(source, options),
    parseGithubSkillTarget: (source) => parseGithubSkillTarget(source),
    fetchSkillFilesFromGithub: (target, options) => fetchSkillFilesFromGithub({ ...target, ref: target.ref || '', dir: target.dir || '' }, options),
  });
  const projectTerminal = createProjectTerminalPort({ listAuthorizedRoots: listFilesystemRoots });
  return {
    projectTypecheck: createProjectTypecheckPort({ listAuthorizedRoots: listFilesystemRoots }),
    projectCommand: createProjectCommandPort({ listAuthorizedRoots: listFilesystemRoots }),
    projectTerminal,
    projectWorktree: createProjectWorktreePort({ terminal: projectTerminal }),
    projectWorktreeManagement: createProjectWorktreeManagementPort({ terminal: projectTerminal }),
    projectTerminalJobs: projectTerminalJobsPort,
    projectRetest,
    device: localDevicePort,
    assetDiscovery: createAssetDiscoveryPort({
      listAuthorizedRoots: listFilesystemRoots,
      dataDir: resolveLocalDataDir(),
      probeVideo: async (filePath, signal) => {
        if (signal.aborted) throw signal.reason || new Error('素材盘点已取消。');
        const durationSeconds = await probeMediaSeconds(filePath);
        if (signal.aborted) throw signal.reason || new Error('素材盘点已取消。');
        return durationSeconds === null ? null : { durationSeconds };
      },
    }),
    creativeReview: { reviewHtml: createHtmlReviewer(reviewAgentVisuals), reviewImageArtifact: createAgentImageReviewer({
      visualReviewer: reviewAgentVisuals, consistencyReviewer: reviewImageConsistencyLocally,
    }) },
    provider: { chatCompletion, intentClassificationCompletion, externalRouteClassificationCompletion, chatCompletionStream, supportsChatReasoningEffort, describeProviderFailure, editImage, generateImage, generateImageWithReferences, imageDownloadAuth },
    artifacts: {
      collectArchiveEntries, generateArchiveArtifact, generateDocumentArtifact, generatePresentationArtifact,
      generateSpreadsheetArtifact,
      exportOfficeArtifactToPdf: (input, signal, onProgress) => exportOfficeArtifactToPdf(input, signal, { onProgress }),
      isValidArtifactId, artifactDownloadUrl, getStorageRoots,
      textFiles: {
        save: ({ name, mimeType, data }, signal) => artifactStore.save({ kind: 'file', name, mimeType, data: Buffer.from(data), signal }),
        read: async (id, size, signal) => {
          signal.throwIfAborted();
          const stored = await artifactStore.read(id, { requireMetadata: true });
          if (!stored || stored.descriptor.kind !== 'file' || stored.descriptor.size !== size) return null;
          return readArtifactBytes(stored);
        },
      },
    },
    transcription: {
      readArtifact: artifactStore.read,
      saveArtifact: artifactStore.save,
      transcribeAudioFile: transcribeLocalAudioFile,
      getCloudTranscriber: async (selection): Promise<AudioTranscriber | null> => {
        if (selection?.source === 'local') return null;

        const moarkTranscriber = async (provider?: Awaited<ReturnType<typeof getRuntimeMoarkAudioProvider>>): Promise<AudioTranscriber> => {
          const selectedProvider = provider || await getRuntimeMoarkAudioProvider();
          if (!selectedProvider) throw new Error('未接入模力方舟转写服务。');
          return async ({ artifactId, referenceText, signal, onProgress }: AudioTranscriberInput) => {
            const stored = await artifactStore.read(artifactId);
            if (!stored) throw new Error('音频附件已过期，请重新上传后再生成字幕。');
            onProgress?.('transcribing');
            return transcribeMoarkAudioFile(stored.filePath, selectedProvider, { referenceText, signal });
          };
        };

        const providerModelTranscriber = async (modelId: string): Promise<AudioTranscriber> => {
          if (!modelId || modelId.length > 240) throw new Error('所选转写模型无效，请重新选择。');
          const candidates = await getRuntimeModelCandidates(modelId, 'audio');
          const runtime = candidates.find((candidate) => candidate.model.id === modelId && candidate.model.capabilities.includes('transcription'));
          if (!runtime) throw new Error('所选模型不可用或不支持音频转写，请在模型库检查其分类和能力。');
          if (runtime.provider.type !== 'openai-compatible') throw new Error('所选语音模型使用的接口协议尚未接入，请选择兼容语音转写接口的模型。');
          return async ({ artifactId, referenceText, signal, onProgress }: AudioTranscriberInput) => {
            const stored = await artifactStore.read(artifactId);
            if (!stored) throw new Error('音频附件已过期，请重新上传后再生成字幕。');
            onProgress?.('transcribing');
            const result = await transcribeWithSelectedModel({
              modelId,
              file: {
                name: stored.descriptor.name || path.basename(stored.filePath),
                mimeType: stored.descriptor.mimeType || 'audio/mpeg',
                bytes: await readArtifactBytes(stored),
              },
              language: String(process.env.SANMAO_ASR_LANGUAGE || '').trim() || 'zh',
              ...(referenceText ? { prompt: referenceText.slice(0, 12_000) } : {}),
              responseFormat: 'verbose_json',
              temperature: 0,
            }, signal);
            return {
              text: result.text,
              segments: result.segments || [],
              words: [],
              model: result.modelName,
              ...(result.language ? { language: result.language } : {}),
            };
          };
        };

        if (selection?.source === 'moark') return moarkTranscriber();
        if (selection) return providerModelTranscriber(selection.modelId);

        const moarkProvider = await getRuntimeMoarkAudioProvider();
        if (moarkProvider) return moarkTranscriber(moarkProvider);
        const candidates = await getRuntimeModelCandidates('auto', 'audio');
        const defaultModel = candidates.find((candidate) => candidate.model.capabilities.includes('transcription'));
        return defaultModel ? providerModelTranscriber(defaultModel.model.id) : null;
      },
      alignCloudTranscript: alignTranscriptTextToLocalTiming,
      applyReferenceText: applyReferenceTextToTranscript,
      formatSrt,
    },
    models: { getPublicState, getRuntimeImageGenerationModel, getRuntimeImageModelCandidates, getRuntimeImageModelForCapability, getRuntimeModel, getRuntimeModelCandidates, getRuntimeIntentClassifierModel, filterModelsByActiveProviders, getProviderPreset },
    persistence: { appendGenerationLog, finishGenerationLog, startGenerationLog, persistGenerationResult },
    web: { planSearch, searchWeb },
    mcp: { callMcpTool, MCP_CALL_TIMEOUT_MS, MCP_TOOL_MAX_CALLS_PER_TURN, MCP_TURN_TIME_BUDGET_MS, MCP_TOOL_SEPARATOR, lazyMcpGroupKeywords, loadMcpToolRuntime, mcpServersForTurn, listMcpServers, BROWSER_TOOL_GUIDE, TABBIT_BROWSER_TOOL_GUIDE, BROWSER_EXECUTION_LIMITS, browserExternalBlocker, browserTextNeedsContinuation, browserTextSubmissionGap, guardMcpServerCall, importBrowserArtifacts, shouldImportBrowserArtifacts, noteRemoteCatalogCallFailure, noteRemoteCatalogCallSuccess, listFilesystemRoots, listFilesystemWriteRoots, recordMcpCall, summarizeMcpAuditText, runMcpManageAction, isMcpRuntimeAction, runMcpRuntimeAction, prepareAgentDesktopRuntime, discoverMcpForRequest },
    browser: { isTabbitCliAvailable, runTabbitBrowserAction },
    filesystem: { persistImageBuffer, importLocalImage, isLocalImageRead, verifyFilesystemMove, prepareFilesystemEdit, callFilesystemEdit, isFilesystemEditCall, searchFilesystemText, isFilesystemTextSearchCall,
      projectFiles: createAgentProjectFilesystemPort({ listAuthorizedRoots: listFilesystemRoots, listAuthorizedWriteRoots: listFilesystemWriteRoots, dataDir: resolveLocalDataDir() }) },
    skills: { buildAgentSkillContext, routeSkillRequest, createCapabilityPorts: createSkillCapabilityPorts, SKILL_TOOL_MAX_CALLS, stripToolCallMarkup },
    search: { nativeSearchIsEnabled, runNativeWebSearch, stripNativeSearchProcess },
    data: { resolveLocalDataDir },
    video: { downloadWithYtDlp, getDefaultVideoStoragePath, resolveFfmpeg },
    health: { orderAgentModelCandidates, noteAgentModelSuccess, noteAgentModelFailure },
  };
}

type ChatPayload = Parameters<typeof chatCompletion>[2];
type ChatResponse = Awaited<ReturnType<typeof chatCompletion>>;
type StreamResponse = Awaited<ReturnType<typeof chatCompletionStream>>;

export type AgentApplicationCompositionOptions<TRuntime extends AgentCompositionRuntime> = {
  requestedModelId: string;
  candidates: readonly TRuntime[];
  signal: AbortSignal;
  operationIdPrefix: string;
  nextAttempt: () => number;
  allowManualFailover?: boolean;
  forceFailoverOnError?: (error: unknown) => boolean;
  reportFallback?: (from: TRuntime, to: TRuntime) => void;
  reportRetry?: (kind: 'reconnect' | 'rate') => void;
  isCancelled?: (error: unknown) => boolean;
  timeoutMs: number;
  failoverTimeoutMs: number;
  timeoutFor?: (runtime: TRuntime, mode: 'manual' | 'failover') => number;
  idleTimeoutMs: number | null;
  timeoutError: (phase: 'initial' | 'idle', timeoutMs: number) => Error;
  orderCandidates: (candidates: readonly TRuntime[]) => readonly TRuntime[];
  onModelHealthSuccess: (runtime: TRuntime, durationMs: number) => void;
  onModelHealthFailure: (runtime: TRuntime, error: unknown, durationMs: number) => void;
  onCurrent?: (runtime: TRuntime) => void;
  onUsage?: (response: ChatResponse) => void;
  onProviderAttempt?: (event: ModelProviderAttemptEvent) => void | Promise<void>;
  invokeProvider?: (runtime: TRuntime, payload: ChatPayload, signal: AbortSignal) => Promise<ChatResponse>;
  /** Separate observed provider call for optional, model-generated history summaries. */
  invokeContextSummary?: (runtime: TRuntime, payload: ChatPayload, signal: AbortSignal) => Promise<ChatResponse>;
  invokeProviderStream?: (runtime: TRuntime, payload: ChatPayload, signal: AbortSignal) => Promise<StreamResponse>;
  infrastructure?: AgentApplicationInfrastructure;
};

export type AgentApplicationComposition<TRuntime extends AgentCompositionRuntime> = {
  observer: RuntimeObserver;
  infrastructure: AgentApplicationInfrastructure;
  invokeChatModel: (payload: ChatPayload, signal?: AbortSignal) => Promise<ChatResponse>;
  invokeChatModelStream: (payload: ChatPayload, signal?: AbortSignal) => Promise<StreamResponse>;
  invokeSpecificChatModel: (runtime: TRuntime, payload: ChatPayload, signal: AbortSignal) => Promise<ChatResponse>;
  invokeContextSummaryModel: (runtime: TRuntime, payload: ChatPayload, signal: AbortSignal) => Promise<ChatResponse>;
  invokeSpecificChatModelStream<TResult>(
    runtime: TRuntime,
    payload: ChatPayload,
    signal: AbortSignal,
    consume: (response: StreamResponse, signal: AbortSignal) => Promise<TResult>,
  ): Promise<TResult>;
  invokeIntentClassifier?: (runtime: TRuntime, payload: ChatPayload, signal: AbortSignal) => Promise<ChatResponse>;
  invokeExternalRouteClassifier: (runtime: TRuntime, payload: ChatPayload, signal: AbortSignal) => Promise<ChatResponse>;
  invokeCandidateChatModels: (candidates: readonly TRuntime[], payload: ChatPayload, signal: AbortSignal, timeoutMs?: number) => Promise<ChatResponse>;
};

export function createAgentRuntimeObserver(): RuntimeObserver {
  return new CompositeRuntimeObserver([
    new BufferedRuntimeObserver(256),
    new FileRuntimeObserver({ directory: path.join(resolveLocalDataDir(), 'runtime-events') }),
  ]);
}

/**
 * Composition root for the Agent application. Concrete provider transports,
 * health persistence callbacks and operational observers are assembled here;
 * the application execution path only consumes the returned model ports.
 */
export function createAgentApplicationComposition<TRuntime extends AgentCompositionRuntime>(
  options: AgentApplicationCompositionOptions<TRuntime>,
): AgentApplicationComposition<TRuntime> {
  const infrastructure = options.infrastructure || createAgentApplicationInfrastructure();
  const observer = createAgentRuntimeObserver();
  const attemptScopeId = randomUUID();
  const coordinator = createProviderCoordinator({
    requestedModelId: options.requestedModelId,
    candidates: options.candidates,
    signal: options.signal,
    operationIdPrefix: `${options.operationIdPrefix}-${attemptScopeId}`,
    observer,
    readUsage: readProviderUsage,
    onAttempt: options.onProviderAttempt,
    nextAttempt: options.nextAttempt,
    allowManualFailover: options.allowManualFailover,
    forceFailoverOnError: options.forceFailoverOnError,
    reportFallback: options.reportFallback,
    reportRetry: options.reportRetry,
    isCancelled: options.isCancelled,
    timeoutMs: options.timeoutMs,
    failoverTimeoutMs: options.failoverTimeoutMs,
    timeoutFor: options.timeoutFor,
    idleTimeoutMs: options.idleTimeoutMs,
    timeoutError: options.timeoutError,
    health: {
      order: options.orderCandidates,
      onSuccess: options.onModelHealthSuccess,
      onFailure: options.onModelHealthFailure,
    },
  });
  const invoker = createAgentModelInvoker<TRuntime, ChatPayload, ChatResponse>({
    coordinator,
    defaultSignal: options.signal,
    invoke: options.invokeProvider || ((runtime, payload, signal) => chatCompletion(runtime.provider, runtime.model.rawId, payload, signal)),
    onCurrent: options.onCurrent,
    onUsage: options.onUsage,
  });
  return {
    observer,
    infrastructure,
    invokeChatModel: (payload, signal) => invoker.invoke(payload, signal),
    invokeChatModelStream: (payload, signal) => invoker.invokeWith(
      payload,
      (runtime, callSignal) => (options.invokeProviderStream || ((selected, body, streamSignal) => chatCompletionStream(selected.provider, selected.model.rawId, body, streamSignal)))(runtime, payload, callSignal),
      signal,
    ),
    invokeContextSummaryModel: (runtime, payload, signal) => invoker.invokeSpecificWith(
      runtime,
      payload,
      (selectedRuntime, callSignal) => (options.invokeContextSummary
        || ((selected, body, invokeSignal) => chatCompletion(selected.provider, selected.model.rawId, body, invokeSignal)))(selectedRuntime, payload, callSignal),
      signal,
    ),
    invokeSpecificChatModel: (runtime, payload, signal) => invoker.invokeSpecificWith(
      runtime,
      payload,
      (selectedRuntime, callSignal) => (options.invokeProvider || ((selected, body, invokeSignal) => chatCompletion(selected.provider, selected.model.rawId, body, invokeSignal)))(selectedRuntime, payload, callSignal),
      signal,
    ),
    invokeSpecificChatModelStream: (runtime, payload, signal, consume) => invoker.invokeSpecificWith(
      runtime,
      payload,
      async (selectedRuntime, callSignal) => {
        const response = await (options.invokeProviderStream || ((selected, body, streamSignal) => chatCompletionStream(selected.provider, selected.model.rawId, body, streamSignal)))(selectedRuntime, payload, callSignal);
        return consume(response, callSignal);
      },
      signal,
    ),
    invokeIntentClassifier: (runtime, payload, signal) => {
      const classifierPayload = { ...payload, tool_choice: payload.tool_choice === 'none' ? 'none' as const : 'auto' as const };
      return invoker.invokeSpecificWith(
        runtime,
        payload,
        (selectedRuntime, invokeSignal) => isIntentClassifierModel(selectedRuntime.model)
          ? (infrastructure.provider.intentClassificationCompletion || intentClassificationCompletion)(selectedRuntime.provider, selectedRuntime.model.rawId, classifierPayload, invokeSignal)
          : chatCompletion(selectedRuntime.provider, selectedRuntime.model.rawId, payload, invokeSignal),
        signal,
      );
    },
    invokeExternalRouteClassifier: (runtime, payload, signal) => {
      const classifierPayload = { ...payload, tool_choice: payload.tool_choice === 'none' ? 'none' as const : 'auto' as const };
      return invoker.invokeSpecificWith(
        runtime,
        payload,
        (selectedRuntime, invokeSignal) => isIntentClassifierModel(selectedRuntime.model)
          ? (infrastructure.provider.externalRouteClassificationCompletion || externalRouteClassificationCompletion)(selectedRuntime.provider, selectedRuntime.model.rawId, classifierPayload, invokeSignal)
          : chatCompletion(selectedRuntime.provider, selectedRuntime.model.rawId, payload, invokeSignal),
        signal,
      );
    },
    invokeCandidateChatModels: (candidates, payload, signal, timeoutMs) => invoker.invokeCandidates(candidates, payload, signal, timeoutMs),
  };
}
