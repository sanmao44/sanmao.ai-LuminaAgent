import { createCipheriv, createDecipheriv, randomBytes, randomUUID, createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { AppSettings, ModelCapability, ModelKind, ProviderConnection, ProviderPlatform, ProviderStatus, ProviderTextProtocol, ProviderType, PublicState, RegistryModel, WebSearchApiProvider, NativeSearchDetection, NativeSearchOverride, NativeSearchProtocol, ModelBilling, UpscaleConnection, UpscaleConnectionStatus, UpscaleProviderId, ProviderCreativeTaskProtocol } from './types';
import { isProviderCreativeTaskProtocol } from '../packages/contracts/provider-creative-task';
import { modelSupportsCapabilities, selectAutomaticModel } from './model-selection';
import { inferNativeSearch } from './native-search-detection';
import { isProviderModelLibraryEnabled } from './provider-availability';
import { inferModelKind, isAudioTranscriptionModelId, isImageEditOnlyModel, isMusicGenerationModelId, isNonConversationalModelId, isSoundEffectModelId, isSpeechModelId, isThreeDGenerationModelId, resolveModelKind } from './model-kind';
import { buildManualModelRecord, mergeProviderModelRecords, reconcileDiscoveredModelCapabilities } from './model-registry';
import { buildPublicUpscaleModels } from './upscale-catalog';
import { resolveProviderConfigDir } from './data-paths';
import { normalizeMcpApprovalPolicy } from '@/lib/agent/approval';
import { providerStateRepository } from './repositories/server-provider-repository';
import { isIntentClassifierEnabledByDefault, isIntentClassifierModel, isInternalIntentModel } from './intent-classifier';
import { isRetiredAgnesModel } from './agnes';
import { isCangyuanProvider, usesCangyuanVideoProtocol } from './cangyuan-provider';
import { parseCangyuanRoutedModelName } from '../packages/contracts/cangyuan-model-routing';
import { isCangyuanDeprecatedPublicModel } from '../packages/contracts/cangyuan-model-catalog';
import { prepareImageStoragePath } from './image-storage';
import { prepareMediaLibraryRoot } from './media-storage-settings';
import { resolveMediaStoragePaths, usesLegacyMediaStoragePaths } from './media-paths';
import { defaultResponsesPath, normalizeResponsesPath } from './provider-presets';
import { chatReasoningEfforts, is65535Provider } from './providers';
import type { ProviderTransferBundle } from '@/packages/contracts/provider-transfer';
import type { ManualModelAudioTask, ManualProviderModelInput } from '@/packages/contracts/model-library';
import { classifyAudioModelPurpose } from './audio-model-classification';
import type { AudioModelClassification, AudioModelPurpose } from '@/packages/contracts/model-classification';

type StoredProvider = Omit<ProviderConnection, 'maskedKey' | 'enabledModelCount' | 'apiKeyConfigured'> & {
  encryptedApiKey: string;
  encryptedVideoApiKey?: string;
};

export type StoreData = {
  schemaVersion: number;
  providers: StoredProvider[];
  models: RegistryModel[];
  settings: AppSettings;
  webSearchConfigs?: Partial<Record<WebSearchApiProvider, { encryptedApiKey: string }>>;
  /** Legacy single-provider search configuration, migrated on read. */
  webSearch?: { provider: WebSearchApiProvider; encryptedApiKey: string };
  upscaleConnections: StoredUpscaleConnection[];
};

type StoredUpscaleConnection = {
  provider: UpscaleProviderId;
  encryptedSecretId?: string;
  encryptedSecretKey?: string;
  encryptedAccessKeyId?: string;
  encryptedAccessKeySecret?: string;
  bucket?: string;
  region?: string;
  status: UpscaleConnectionStatus;
  errorCode?: string;
  credentialVerifiedAt?: string;
  updatedAt: string;
};

const dataDir = resolveProviderConfigDir();
const keyPath = path.join(dataDir, 'master.key');
const CURRENT_SCHEMA_VERSION = 4;
const emptyState: StoreData = { schemaVersion: CURRENT_SCHEMA_VERSION, providers: [], models: [], settings: { agentModelId: null, intentClassifierModelId: null, defaultImageModelId: null, defaultVideoModelId: null, defaultProviderId: null, imageStoragePath: '', videoStoragePath: '' }, upscaleConnections: [] };

let stateMutationChain: Promise<unknown> = Promise.resolve();
let stateCorruptionError = '';

async function ensureDir() {
  await mkdir(dataDir, { recursive: true });
}

async function getMasterKey(): Promise<Buffer> {
  const fromEnv = process.env.SANMAO_MASTER_KEY?.trim();
  if (fromEnv) {
    // 支持 64 位 hex；其他字符串通过 SHA-256 派生为 32 字节。
    if (/^[a-f0-9]{64}$/i.test(fromEnv)) return Buffer.from(fromEnv, 'hex');
    return createHash('sha256').update(fromEnv).digest();
  }
  await ensureDir();
  try {
    const raw = (await readFile(keyPath, 'utf8')).trim();
    if (/^[a-f0-9]{64}$/i.test(raw)) return Buffer.from(raw, 'hex');
    throw new Error('主密钥文件格式无效，请从备份恢复或删除损坏的 master.key 后重试');
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') throw error;
  }
  const key = randomBytes(32);
  try {
    await writeFile(keyPath, `${key.toString('hex')}\n`, { mode: 0o600, flag: 'wx', flush: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code !== 'EEXIST') throw error;
    const raw = (await readFile(keyPath, 'utf8')).trim();
    if (/^[a-f0-9]{64}$/i.test(raw)) return Buffer.from(raw, 'hex');
    throw new Error('主密钥文件格式无效');
  }
  return key;
}

export async function encryptSecret(secret: string) {
  const key = await getMasterKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export async function decryptSecret(payload: string) {
  const [ivRaw, tagRaw, dataRaw] = payload.split('.');
  // Empty secrets are valid for local-only providers such as the Jimeng CLI.
  // encryptSecret('') intentionally produces an authenticated empty payload,
  // so only a missing ciphertext segment is malformed.
  if (!ivRaw || !tagRaw || dataRaw === undefined) throw new Error('访问密钥的加密数据格式无效');
  const key = await getMasterKey();
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivRaw, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagRaw, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(dataRaw, 'base64url')), decipher.final()]).toString('utf8');
}

async function readState(): Promise<StoreData> {
  await ensureDir();
  try {
    const parsed = await providerStateRepository.read();
    if (!parsed) {
      if (stateCorruptionError) throw new Error(stateCorruptionError);
      return structuredClone(emptyState);
    }
    if (!parsed || typeof parsed !== 'object' || (!Array.isArray(parsed.providers) && parsed.providers !== undefined) || (!Array.isArray(parsed.models) && parsed.models !== undefined) || (parsed.settings !== undefined && (!parsed.settings || typeof parsed.settings !== 'object'))) {
      throw new Error('state.json 数据结构无效');
    }
    const parsedModels = Array.isArray(parsed.models) ? parsed.models : [];
    const models = parsedModels.filter((model) => !isRetiredAgnesModel((model as RegistryModel).rawId));
    const settings = { ...emptyState.settings, ...(parsed.settings || {}) };
    const retiredModelIds = new Set(parsedModels
      .filter((model) => isRetiredAgnesModel((model as RegistryModel).rawId))
      .map((model) => (model as RegistryModel).id));
    let settingsChanged = false;
    for (const key of ['agentModelId', 'intentClassifierModelId', 'defaultImageModelId', 'defaultVideoModelId'] as const) {
      const selectedId = settings[key];
      if (selectedId && retiredModelIds.has(selectedId)) {
        settings[key] = null;
        settingsChanged = true;
      }
    }
    const configuredAgentModel = models.find((model) => model.id === settings.agentModelId);
    if (configuredAgentModel && isInternalIntentModel(configuredAgentModel)) {
      settings.agentModelId = null;
      settingsChanged = true;
    }
    const configuredIntentModel = models.find((model) => model.id === settings.intentClassifierModelId);
    if (configuredIntentModel && !isIntentClassifierModel(configuredIntentModel)) {
      settings.intentClassifierModelId = null;
      settingsChanged = true;
    }
    const parsedProviders = Array.isArray(parsed.providers) ? parsed.providers : [];
    const providers = parsedProviders.map((provider) =>
      !provider.creativeTaskProtocol && isCangyuanProvider(provider)
        ? { ...provider, creativeTaskProtocol: 'cangyuan-creative-v1' as const }
        : provider,
    );
    const providersChanged = providers.some((provider, index) => provider.creativeTaskProtocol !== parsedProviders[index]?.creativeTaskProtocol);
    const webSearchConfigs: NonNullable<StoreData['webSearchConfigs']> = {};
    const parsedWebSearchConfigs = parsed.webSearchConfigs && typeof parsed.webSearchConfigs === 'object'
      ? parsed.webSearchConfigs as Record<string, unknown>
      : {};
    for (const provider of ['anysearch', 'baidu-qianfan'] as const) {
      const config = parsedWebSearchConfigs[provider];
      if (config && typeof config === 'object' && typeof (config as { encryptedApiKey?: unknown }).encryptedApiKey === 'string' && (config as { encryptedApiKey: string }).encryptedApiKey) {
        webSearchConfigs[provider] = { encryptedApiKey: (config as { encryptedApiKey: string }).encryptedApiKey };
      }
    }
    const legacyWebSearch = parsed.webSearch && typeof parsed.webSearch === 'object'
      ? parsed.webSearch as { provider?: unknown; encryptedApiKey?: unknown }
      : null;
    if ((legacyWebSearch?.provider === 'anysearch' || legacyWebSearch?.provider === 'baidu-qianfan')
      && typeof legacyWebSearch.encryptedApiKey === 'string' && legacyWebSearch.encryptedApiKey
      && !webSearchConfigs[legacyWebSearch.provider]) {
      webSearchConfigs[legacyWebSearch.provider] = { encryptedApiKey: legacyWebSearch.encryptedApiKey };
    }
    const hasWebSearchConfigs = Object.keys(webSearchConfigs).length > 0;
    const nextState: StoreData = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      providers,
      models,
      settings,
      upscaleConnections: Array.isArray(parsed.upscaleConnections) ? parsed.upscaleConnections.filter((item): item is StoredUpscaleConnection => Boolean(item && typeof item === 'object' && (item as StoredUpscaleConnection).provider && ['tencent-ci', 'aliyun-viapi'].includes((item as StoredUpscaleConnection).provider))) : [],
      ...(hasWebSearchConfigs ? { webSearchConfigs } : {}),
    };
    if (parsed.schemaVersion !== CURRENT_SCHEMA_VERSION || !Array.isArray(parsed.upscaleConnections) || models.length !== parsedModels.length || settingsChanged || providersChanged) {
      await writeStateDirect(nextState);
    }
    return nextState;
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') {
      if (stateCorruptionError) throw new Error(stateCorruptionError);
      return structuredClone(emptyState);
    }
    if (error instanceof SyntaxError || (error instanceof Error && /state\.json 数据结构无效/.test(error.message))) {
      stateCorruptionError = error instanceof Error ? error.message : '服务端配置已损坏，请从备份恢复';
      throw new Error(stateCorruptionError);
    }
    throw error;
  }
}

async function writeStateDirect(data: StoreData) {
  await providerStateRepository.write(data);
}

async function mutateState<T>(mutator: (state: StoreData) => Promise<T> | T): Promise<T> {
  const operation = stateMutationChain.then(async () => {
    const state = await readState();
    const result = await mutator(state);
    await writeStateDirect(state);
    return result;
  });
  stateMutationChain = operation.then(() => undefined, () => undefined);
  return operation;
}

function maskKey(secret: string) {
  if (secret.length <= 8) return '••••••••';
  return `${secret.slice(0, 3)}••••${secret.slice(-4)}`;
}

export function inferModel(rawId: string, platform?: ProviderPlatform, nativeSearchProtocol?: NativeSearchProtocol, hints: { displayName?: string; capabilities?: ModelCapability[]; classification?: AudioModelClassification } = {}): { kind: ModelKind; capabilities: ModelCapability[]; classification?: AudioModelClassification; nativeSearchProtocol?: NativeSearchProtocol; nativeSearchDetection?: NativeSearchDetection } {
  if (platform === 'cangyuan' && isCangyuanDeprecatedPublicModel(rawId)) return { kind: 'unknown', capabilities: [] };
  const id = rawId.toLowerCase();
  const inferredKind = inferModelKind({ rawId, displayName: hints.displayName, capabilities: hints.capabilities });
  // 与 inferModelKind 共用同一套判据，避免两边正则各自漂移导致「模型库认、弹窗不认」。
  // JEV is intentionally classified as an internal chat-compatible model here.
  // Its name contains “classifier”, so the generic non-conversational guard
  // would otherwise mark a discovered `jev-1.14` record as unknown and the
  // runtime resolver could never select it after a model refresh.
  if (isIntentClassifierModel({ rawId })) return { kind: 'chat', capabilities: ['chat'] };
  const audioModelText = `${rawId} ${hints.displayName || ''}`;
  const audioClassification = hints.classification || classifyAudioModelPurpose({ modelId: rawId, displayName: hints.displayName, declaredCapabilities: hints.capabilities, providerPlatform: platform });
  const audioCapabilities = new Set<ModelCapability>();
  const hasReviewableAiSuggestion = audioClassification.source === 'local-ai-suggested' && audioClassification.requiresReview;
  const classifiedPurposes = hasReviewableAiSuggestion ? [] : audioClassification.purposes;
  for (const purpose of classifiedPurposes) {
    if (purpose === 'speech') audioCapabilities.add('speech');
    if (purpose === 'voice-conversion') audioCapabilities.add('voice-conversion');
    if (purpose === 'audio-isolation') audioCapabilities.add('audio-isolation');
    if (purpose === 'transcription') audioCapabilities.add('transcription');
    if (purpose === 'music') audioCapabilities.add('music-generate');
    if (purpose === 'sound-effect') audioCapabilities.add('sound-effect');
    if (purpose === 'conversation') audioCapabilities.add('audio-conversation');
  }
  if (!audioClassification.purposes.length) {
    if (isMusicGenerationModelId(audioModelText)) audioCapabilities.add('music-generate');
    if (isSoundEffectModelId(audioModelText)) audioCapabilities.add('sound-effect');
    if (isAudioTranscriptionModelId(audioModelText)) audioCapabilities.add('transcription');
    if (isSpeechModelId(audioModelText)) audioCapabilities.add('speech');
  }
  if (audioCapabilities.size) return { kind: 'audio', capabilities: [...audioCapabilities], classification: audioClassification };
  if (inferredKind === 'audio' || /audio|speech|voice|music|sound|asr|tts|transcri|sfx/i.test(audioModelText)) {
    return { kind: 'audio', capabilities: [], classification: audioClassification };
  }
  if (isThreeDGenerationModelId(`${rawId} ${hints.displayName || ''}`) || hints.capabilities?.includes('3d-generate')) {
    return { kind: '3d', capabilities: ['3d-generate'], ...(audioClassification.purposes.length ? { classification: audioClassification } : {}) };
  }
  // 向量 / OCR / ASR 这一类即使命中 chatish（qwen3-embedding）也不能当对话模型。
  if (isNonConversationalModelId(id)) return { kind: 'unknown', capabilities: [] };
  if (platform === 'agnes' || id.startsWith('agnes-')) {
    if (id.startsWith('agnes-video-')) return { kind: 'video', capabilities: ['video-generate', 'video-first-frame', 'video-reference', ...(id.includes('2.5') ? ['video-audio' as const] : [])] };
    if (id.startsWith('agnes-image-')) return { kind: 'image', capabilities: ['generate', 'edit', 'reference'] };
    return { kind: 'chat', capabilities: ['chat', 'vision'] };
  }
  const upscaleish = /(seed[-_ ]?vr2?|real[-_ ]?esrgan|swinir|upscal|super[-_ ]?resolution)/.test(id);
  if (upscaleish) return { kind: 'image', capabilities: ['edit', 'reference', 'upscale'] };
  if (inferredKind === 'video') return { kind: 'video', capabilities: ['video-generate'], ...(audioClassification.purposes.length ? { classification: audioClassification } : {}) };
  const explicitChatOnly = hints.capabilities?.includes('chat')
    && !hints.capabilities.includes('generate')
    && !hints.capabilities.includes('upscale');
  const imageish = (!explicitChatOnly && /(image|imagen|flux|sdxl|stable-diffusion|dall-e|ideogram|recraft|seedream|nano[-_ ]?banana)/.test(id))
    || inferredKind === 'image';
  if (imageish) {
    if (isImageEditOnlyModel({ rawId, displayName: hints.displayName })) return { kind: 'image', capabilities: ['edit', 'reference'] };
    const capabilities: ModelCapability[] = ['generate'];
    if (/(gpt-image|gemini.*image|nano|recraft|flux)/.test(id)) capabilities.push('edit', 'reference');
    if (/(gpt-image|gemini.*image|ideogram|recraft)/.test(id)) capabilities.push('typography');
    return { kind: 'image', capabilities, ...(audioClassification.purposes.length ? { classification: audioClassification } : {}) };
  }
  const chatish = /(gpt|gemini|claude|deepseek|qwen|llama|mistral|glm|kimi|grok|mimo|command-r|o[134]|sonar|perplexity)/.test(id);
  if (chatish || inferredKind === 'chat') {
    const capabilities: ModelCapability[] = ['chat'];
    // Official Pro is text-only; compatible gateways may expose a different
    // implementation under the same ID, so keep their declared behavior.
    if (platform !== 'deepseek' || rawId.trim().toLowerCase().split('/').pop() !== 'deepseek-v4-pro') capabilities.push('vision');
    const inferredNative = inferNativeSearch(rawId, platform);
    const protocol = nativeSearchProtocol || inferredNative.protocol;
    if (protocol || inferredNative.detected) capabilities.push('web-search');
    return { kind: 'chat', capabilities, ...(audioClassification.purposes.length ? { classification: audioClassification } : {}), ...(protocol ? { nativeSearchProtocol: protocol } : {}), ...(inferredNative.detection ? { nativeSearchDetection: inferredNative.detection } : {}) };
  }
  return { kind: 'unknown', capabilities: [], ...(audioClassification.purposes.length || audioClassification.requiresReview ? { classification: audioClassification } : {}) };
}

function normalizeModel(model: RegistryModel, platform?: ProviderPlatform, cangyuanProvider = platform === 'cangyuan'): RegistryModel {
  if (cangyuanProvider && isCangyuanDeprecatedPublicModel(model.rawId)) {
    return { ...model, kind: 'unknown', enabled: false, published: false, capabilities: [] };
  }
  const inferred = inferModel(model.rawId, platform, model.nativeSearchProtocol, { displayName: model.displayName, capabilities: model.capabilities, classification: model.classification });
  const editOnly = isImageEditOnlyModel({ rawId: model.rawId, displayName: model.displayName });
  const nativeEnabled = inferred.capabilities.includes('web-search') || model.capabilities?.includes('web-search');
  const audioTaskCapabilities: readonly ModelCapability[] = ['speech', 'voice-conversion', 'audio-isolation', 'transcription', 'music-generate', 'sound-effect', 'audio-conversation'];
  const unsupportedVision = platform === 'deepseek' && inferred.kind === 'chat' && !inferred.capabilities.includes('vision');
  const retained = (model.capabilities || []).filter((capability) => capability !== 'web-search' && !audioTaskCapabilities.includes(capability) && !(editOnly && capability === 'generate') && !(unsupportedVision && capability === 'vision'));
  const capabilities = Array.from(new Set([...retained, ...inferred.capabilities.filter((capability) => capability !== 'web-search'), ...(nativeEnabled ? ['web-search' as const] : []), ...(model.kind === 'video' ? ['video-generate' as const] : [])]));
  const nativeSearchProtocol = model.nativeSearchProtocol || inferred.nativeSearchProtocol;
  const nativeSearchDetection = model.nativeSearchDetection || inferred.nativeSearchDetection;
  // Discovered records are projections of the provider catalog. Recompute a
  // known category when the catalog gains better capability or ID signals;
  // only manual records retain an explicit user-selected category.
  const normalizedKind = model.source === 'manual'
    ? resolveModelKind(model.kind, inferred.kind, capabilities)
    : inferred.kind !== 'unknown'
      ? inferred.kind
      : model.kind;
  const classification = model.source === 'manual'
    ? model.classification || inferred.classification
    : inferred.classification || model.classification;
  return { ...model, kind: normalizedKind, capabilities, ...(classification ? { classification } : {}), ...(nativeSearchProtocol ? { nativeSearchProtocol } : {}), ...(nativeSearchDetection ? { nativeSearchDetection } : {}) };
}

function modelPlatformForProvider(provider?: StoredProvider): ProviderPlatform | undefined {
  if (!provider) return undefined;
  return is65535Provider(provider) ? '65535' : provider.platform;
}

function normalizeModelForProvider(model: RegistryModel, provider?: StoredProvider) {
  return normalizeModel(model, modelPlatformForProvider(provider), isCangyuanProvider(provider));
}

function normalizeModelForState(model: RegistryModel, providers: readonly StoredProvider[]) {
  return normalizeModelForProvider(model, providers.find((provider) => provider.id === model.providerId));
}

type ExplicitModelSelection = {
  candidate?: RegistryModel;
  sourceId?: string;
  isSourceSelection: boolean;
};

function resolveExplicitModelSelection(
  allModels: readonly RegistryModel[],
  compatibleModels: readonly RegistryModel[],
  providers: readonly StoredProvider[],
  id: string | null | undefined,
  preferredProviderId: string | null | undefined,
  allowCangyuanSourceSelection: boolean,
): ExplicitModelSelection {
  const value = typeof id === 'string' ? id.trim() : '';
  if (!value || value === 'auto') return { isSourceSelection: false };
  const routed = parseCangyuanRoutedModelName(value);
  if (!routed.sourceId) {
    return { candidate: compatibleModels.find((model) => model.id === value), isSourceSelection: false };
  }
  if (!allowCangyuanSourceSelection) return { isSourceSelection: true };

  const storedById = allModels.find((model) => model.id === routed.publicModel);
  if (storedById) {
    const provider = providers.find((candidate) => candidate.id === storedById.providerId);
    if (!isCangyuanProvider(provider)) return { isSourceSelection: true };
    return {
      candidate: compatibleModels.find((model) => model.id === storedById.id),
      sourceId: routed.sourceId,
      isSourceSelection: true,
    };
  }

  const publicNameMatches = compatibleModels.filter((model) => {
    const provider = providers.find((candidate) => candidate.id === model.providerId);
    return isCangyuanProvider(provider)
      && parseCangyuanRoutedModelName(model.rawId).publicModel === routed.publicModel;
  });
  const candidate = publicNameMatches.find((model) => model.providerId === preferredProviderId) || publicNameMatches[0];
  return { candidate, sourceId: routed.sourceId, isSourceSelection: true };
}

function withCangyuanSourceSelection(model: RegistryModel, provider: StoredProvider, sourceId?: string): RegistryModel {
  if (!sourceId || !isCangyuanProvider(provider)) return model;
  const publicModel = parseCangyuanRoutedModelName(model.rawId).publicModel;
  return { ...model, rawId: publicModel + '@ID' + sourceId };
}

export async function getPublicState(): Promise<PublicState> {
  const state = await readState();
  const mediaPaths = resolveMediaStoragePaths(state.settings);
  const normalizedModels = state.models.map((model) => normalizeModelForState(model, state.providers));
  if (normalizedModels.some((model, index) => JSON.stringify(model) !== JSON.stringify(state.models[index]))) {
    await mutateState((latest) => {
      latest.models = latest.models.map((model) => normalizeModelForState(model, latest.providers));
    });
  }
  state.models = normalizedModels;
  const providers: ProviderConnection[] = await Promise.all(state.providers.map(async (p) => {
    let key = '';
    try { key = await decryptSecret(p.encryptedApiKey); } catch {}
    const legacy65535 = /65535\.space/i.test(p.baseUrl || '') || /65535\.space/i.test(p.videoBaseUrl || '');
    return {
      id: p.id,
      name: p.name,
        type: p.type,
        platform: p.platform || (p.type === 'google-gemini' ? 'google-gemini' : 'custom'),
        modelLibraryEnabled: isProviderModelLibraryEnabled(p),
        baseUrl: p.baseUrl,
      modelsPath: p.modelsPath || '/models',
      chatPath: p.chatPath || '/chat/completions',
      imageGenerationPath: p.imageGenerationPath || '/images/generations',
      imageEditPath: p.imageEditPath || '/images/edits',
      imageUpscalePath: p.imageUpscalePath || p.imageEditPath || '/images/edits',
      imageUpscaleStatusPath: p.imageUpscaleStatusPath || '',
      responsesPath: normalizeResponsesPath(p.platform || 'custom', p.responsesPath || defaultResponsesPath(p.platform || 'custom')),
      textProtocol: p.textProtocol || 'chat-completions',
        creativeTaskProtocol: p.creativeTaskProtocol,
      videoTransport: usesCangyuanVideoProtocol(p) ? 'cangyuan-videos' : p.videoTransport || (legacy65535 ? 'native-task' : p.platform === 'agnes' ? 'agnes-videos' : 'auto'),
      videoBaseUrl: p.videoBaseUrl || (legacy65535 ? 'https://task-api-1-cn.65535.space' : ''),
      videoTaskPath: p.videoTaskPath || '/v1/tasks',
      videoTaskStatusPath: usesCangyuanVideoProtocol(p) && (!p.videoTaskStatusPath || /^\/v1\/tasks\/\{(?:id|taskId|task_id)\}\/?$/.test(p.videoTaskStatusPath.trim())) ? '/v1/videos/{id}' : p.videoTaskStatusPath || '/v1/tasks/{id}',
      videoGenerationPath: p.videoGenerationPath || '/v1/videos',
      videoQueryPath: p.videoQueryPath || '',
      videoModelsPath: p.videoModelsPath || '/v1/models',
      videoPricingPath: p.videoPricingPath || '/v1/pricing',
      jimengCliPath: p.jimengCliPath || '',
      jimengCliPollSeconds: p.jimengCliPollSeconds,
      authHeader: p.authHeader || 'Authorization',
       authPrefix: p.authPrefix ?? 'Bearer ',
       status: p.status,
      apiKeyConfigured: Boolean(key.trim()),
       credentialVerifiedAt: p.credentialVerifiedAt,
       lastSyncedAt: p.lastSyncedAt,
      createdAt: p.createdAt,
      enabledModelCount: state.models.filter((m) => m.providerId === p.id && m.enabled).length,
      maskedKey: key ? maskKey(key) : '••••••••',
      videoApiKeyMasked: p.encryptedVideoApiKey && key ? '已配置独立视频 Key' : key ? '复用主 Key' : '••••••••',
    };
  }));
  const readSearchKey = async (provider: WebSearchApiProvider) => {
    const encryptedApiKey = state.webSearchConfigs?.[provider]?.encryptedApiKey;
    if (!encryptedApiKey) return '';
    try { return await decryptSecret(encryptedApiKey); } catch { return ''; }
  };
  const [anySearchStoredKey, qianfanStoredKey] = await Promise.all([
    readSearchKey('anysearch'),
    readSearchKey('baidu-qianfan'),
  ]);
  const anySearchConfigured = Boolean(process.env.ANYSEARCH_API_KEY?.trim() || anySearchStoredKey);
  const qianfanConfigured = Boolean(process.env.QIANFAN_API_KEY?.trim() || qianfanStoredKey);
  const upscaleConnections: UpscaleConnection[] = await Promise.all(state.upscaleConnections.map(async (connection) => {
    const encryptedCredential = connection.provider === 'tencent-ci' ? connection.encryptedSecretId : connection.encryptedAccessKeyId;
    let credential = '';
    try { credential = encryptedCredential ? await decryptSecret(encryptedCredential) : ''; } catch {}
    return {
      provider: connection.provider,
      connected: connection.status === 'healthy' && Boolean(credential),
      maskedCredential: credential ? maskKey(credential) : '••••••••',
      status: connection.status,
      verifiedAt: connection.credentialVerifiedAt,
      bucket: connection.bucket,
      region: connection.region,
      errorCode: connection.errorCode,
    };
  }));
  const connectedProviders = new Set(upscaleConnections.filter((connection) => connection.connected).map((connection) => connection.provider));
  return {
    providers,
    models: state.models.map((model) => {
      const provider = providers.find((item) => item.id === model.providerId);
      const modelWithProviderPlatform = provider
        ? { ...model, providerPlatform: provider.platform || 'custom' }
        : model;
      const platformModel = provider && (provider.platform === '65535-claude-code' || is65535Provider(provider))
        ? { ...modelWithProviderPlatform, providerPlatform: '65535' as const }
        : modelWithProviderPlatform;
      const agentReasoningEfforts = model.kind === 'chat' && provider ? chatReasoningEfforts(provider, model.rawId) : [];
      return agentReasoningEfforts.length ? { ...platformModel, agentReasoningEfforts } : platformModel;
    }),
    upscaleConnections,
    upscaleModels: buildPublicUpscaleModels(connectedProviders),
    settings: {
      ...state.settings,
      ...(Object.prototype.hasOwnProperty.call(state.settings, 'mediaStoragePath') ? { mediaStoragePath: state.settings.mediaStoragePath } : {}),
      ...(Object.prototype.hasOwnProperty.call(state.settings, 'mediaStoragePath') ? {
        imageStoragePath: mediaPaths.image,
        videoStoragePath: mediaPaths.video,
        audioStoragePath: mediaPaths.audio,
      } : {}),
      mediaStorageUsesLegacyPaths: usesLegacyMediaStoragePaths(state.settings),
      webSearchProvider: anySearchConfigured ? 'anysearch' : qianfanConfigured ? 'baidu-qianfan' : 'anysearch',
      webSearchConfigured: anySearchConfigured || qianfanConfigured,
      webSearchKeyMasked: anySearchStoredKey ? maskKey(anySearchStoredKey) : qianfanStoredKey ? maskKey(qianfanStoredKey) : '',
      webSearchAnySearchConfigured: anySearchConfigured,
      webSearchQianfanConfigured: qianfanConfigured,
      webSearchStoredConfigured: Boolean(anySearchStoredKey || qianfanStoredKey),
      webSearchAnySearchStoredConfigured: Boolean(anySearchStoredKey),
      webSearchQianfanStoredConfigured: Boolean(qianfanStoredKey),
    },
  };
}

/** Backup / migration boundary. Secrets remain encrypted at rest and never
 * cross the public provider repository. */
export async function getStoredStateForBackup(): Promise<StoreData> {
  return readState();
}

export async function getWebSearchApiConfig(provider: WebSearchApiProvider) {
  const state = await readState();
  const encryptedApiKey = state.webSearchConfigs?.[provider]?.encryptedApiKey;
  if (!encryptedApiKey) return null;
  try {
    return { provider, apiKey: await decryptSecret(encryptedApiKey) };
  } catch {
    return null;
  }
}

export async function setWebSearchApiConfig(provider: WebSearchApiProvider, apiKey: string) {
  await mutateState(async (state) => {
    state.webSearchConfigs = {
      ...state.webSearchConfigs,
      [provider]: { encryptedApiKey: await encryptSecret(apiKey.trim()) },
    };
  });
}

export async function clearWebSearchApiConfig(provider: WebSearchApiProvider) {
  await mutateState((state) => {
    if (!state.webSearchConfigs) return;
    delete state.webSearchConfigs[provider];
    if (!Object.keys(state.webSearchConfigs).length) delete state.webSearchConfigs;
  });
}

export type UpscaleConnectionCredentials = {
  provider: UpscaleProviderId;
  secretId?: string;
  secretKey?: string;
  accessKeyId?: string;
  accessKeySecret?: string;
  bucket?: string;
  region?: string;
};

export async function getUpscaleConnection(provider: UpscaleProviderId) {
  const state = await readState();
  return state.upscaleConnections.find((connection) => connection.provider === provider) || null;
}

export async function getUpscaleConnectionWithCredentials(provider: UpscaleProviderId): Promise<(UpscaleConnectionCredentials & { status: UpscaleConnectionStatus; errorCode?: string; credentialVerifiedAt?: string }) | null> {
  const connection = await getUpscaleConnection(provider);
  if (!connection) return null;
  return {
    provider,
    secretId: connection.encryptedSecretId ? await decryptSecret(connection.encryptedSecretId) : undefined,
    secretKey: connection.encryptedSecretKey ? await decryptSecret(connection.encryptedSecretKey) : undefined,
    accessKeyId: connection.encryptedAccessKeyId ? await decryptSecret(connection.encryptedAccessKeyId) : undefined,
    accessKeySecret: connection.encryptedAccessKeySecret ? await decryptSecret(connection.encryptedAccessKeySecret) : undefined,
    bucket: connection.bucket,
    region: connection.region,
    status: connection.status,
    errorCode: connection.errorCode,
    credentialVerifiedAt: connection.credentialVerifiedAt,
  };
}

export async function saveUpscaleConnection(input: UpscaleConnectionCredentials, status: UpscaleConnectionStatus = 'healthy') {
  return mutateState(async (state) => {
    const current = state.upscaleConnections.find((connection) => connection.provider === input.provider);
    const now = new Date().toISOString();
    const next: StoredUpscaleConnection = {
      ...(current || {}),
      provider: input.provider,
      ...(input.secretId?.trim() ? { encryptedSecretId: await encryptSecret(input.secretId.trim()) } : {}),
      ...(input.secretKey?.trim() ? { encryptedSecretKey: await encryptSecret(input.secretKey.trim()) } : {}),
      ...(input.accessKeyId?.trim() ? { encryptedAccessKeyId: await encryptSecret(input.accessKeyId.trim()) } : {}),
      ...(input.accessKeySecret?.trim() ? { encryptedAccessKeySecret: await encryptSecret(input.accessKeySecret.trim()) } : {}),
      ...(input.bucket !== undefined ? { bucket: input.bucket.trim() || undefined } : {}),
      ...(input.region !== undefined ? { region: input.region.trim() || undefined } : {}),
      status,
      errorCode: undefined,
      credentialVerifiedAt: status === 'healthy' ? now : current?.credentialVerifiedAt,
      updatedAt: now,
    };
    const index = state.upscaleConnections.findIndex((connection) => connection.provider === input.provider);
    if (index >= 0) state.upscaleConnections[index] = next;
    else state.upscaleConnections.push(next);
    return next;
  });
}

export async function setUpscaleConnectionStatus(provider: UpscaleProviderId, status: UpscaleConnectionStatus, errorCode?: string) {
  await mutateState((state) => {
    const connection = state.upscaleConnections.find((item) => item.provider === provider);
    if (!connection) return;
    connection.status = status;
    connection.errorCode = errorCode;
    if (status === 'healthy') connection.credentialVerifiedAt = new Date().toISOString();
    connection.updatedAt = new Date().toISOString();
  });
}

export async function removeUpscaleConnection(provider: UpscaleProviderId) {
  await mutateState((state) => { state.upscaleConnections = state.upscaleConnections.filter((connection) => connection.provider !== provider); });
}

type ProviderInput = { name: string; type: ProviderType; platform?: ProviderPlatform; modelLibraryEnabled?: boolean; baseUrl: string; apiKey?: string; videoApiKey?: string; modelsPath?: string; chatPath?: string; imageGenerationPath?: string; imageEditPath?: string; imageUpscalePath?: string; imageUpscaleStatusPath?: string; responsesPath?: string; textProtocol?: ProviderTextProtocol; creativeTaskProtocol?: ProviderCreativeTaskProtocol; videoTransport?: ProviderConnection['videoTransport']; videoBaseUrl?: string; videoTaskPath?: string; videoTaskStatusPath?: string; videoGenerationPath?: string; videoQueryPath?: string; videoModelsPath?: string; videoPricingPath?: string; jimengCliPath?: string; jimengCliPollSeconds?: number; authHeader?: string; authPrefix?: string };

function normalizeCreativeTaskProtocol(value: unknown): ProviderCreativeTaskProtocol | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (isProviderCreativeTaskProtocol(value)) return value;
  throw new Error('音乐与三维任务接口协议无效');
}

function normalizeEndpointPath(value: string | undefined, fallback: string) {
  const clean = String(value || fallback).trim();
  if (/^https?:\/\//i.test(clean)) return clean.replace(/\/+$/, '');
  return `/${clean.replace(/^\/+|\/+$/g, '')}`;
}

function normalizeOptionalEndpointPath(value: string | undefined) {
  const clean = String(value || '').trim();
  if (!clean) return '';
  if (/^https?:\/\//i.test(clean)) return clean.replace(/\/+$/, '');
  return `/${clean.replace(/^\/+|\/+$/g, '')}`;
}

export async function addProvider(input: ProviderInput & { apiKey: string }) {
  return mutateState(async (state) => {
    const provider: StoredProvider = {
      id: randomUUID(),
      name: input.name.trim(),
      type: input.type,
      platform: input.platform || (input.type === 'google-gemini' ? 'google-gemini' : 'custom'),
      modelLibraryEnabled: input.modelLibraryEnabled !== false,
      baseUrl: input.baseUrl.replace(/\/+$/, ''),
      modelsPath: normalizeEndpointPath(input.modelsPath, '/models'),
      chatPath: normalizeEndpointPath(input.chatPath, '/chat/completions'),
      imageGenerationPath: normalizeEndpointPath(input.imageGenerationPath, '/images/generations'),
      imageEditPath: normalizeEndpointPath(input.imageEditPath, '/images/edits'),
      imageUpscalePath: normalizeEndpointPath(input.imageUpscalePath || input.imageEditPath, '/images/edits'),
      imageUpscaleStatusPath: normalizeOptionalEndpointPath(input.imageUpscaleStatusPath),
      responsesPath: normalizeEndpointPath(input.responsesPath, '/responses'),
      textProtocol: input.textProtocol === 'responses' || input.textProtocol === 'messages' ? input.textProtocol : 'chat-completions',
      creativeTaskProtocol: normalizeCreativeTaskProtocol(input.creativeTaskProtocol),
      videoTransport: normalizeVideoTransport(input.videoTransport),
      videoBaseUrl: String(input.videoBaseUrl || '').replace(/\/+$/, ''),
      videoTaskPath: normalizeEndpointPath(input.videoTaskPath, '/v1/tasks'),
      videoTaskStatusPath: normalizeEndpointPath(input.videoTaskStatusPath, '/v1/tasks/{id}'),
      videoGenerationPath: normalizeEndpointPath(input.videoGenerationPath, '/v1/videos'),
      videoQueryPath: normalizeOptionalEndpointPath(input.videoQueryPath),
      videoModelsPath: normalizeEndpointPath(input.videoModelsPath, '/v1/models'),
      videoPricingPath: normalizeEndpointPath(input.videoPricingPath, '/v1/pricing'),
      jimengCliPath: String(input.jimengCliPath || '').trim(),
      jimengCliPollSeconds: Number.isFinite(Number(input.jimengCliPollSeconds)) ? Math.max(1, Math.min(30, Number(input.jimengCliPollSeconds))) : undefined,
      authHeader: String(input.authHeader || 'Authorization').trim(),
      authPrefix: input.authPrefix ?? 'Bearer ',
      encryptedApiKey: await encryptSecret(input.apiKey.trim()),
      ...(input.videoApiKey?.trim() ? { encryptedVideoApiKey: await encryptSecret(input.videoApiKey.trim()) } : {}),
      status: 'idle',
      lastSyncedAt: '未同步',
      createdAt: new Date().toISOString(),
    };
    state.providers.push(provider);
    return provider.id;
  });
}

export async function updateProvider(id: string, input: ProviderInput) {
  await mutateState(async (state) => {
    const index = state.providers.findIndex((p) => p.id === id);
    if (index < 0) throw new Error('服务商不存在');
    const current = state.providers[index];
    state.providers[index] = {
      ...current,
      name: input.name.trim(),
      type: input.type,
      platform: input.platform || (input.type === 'google-gemini' ? 'google-gemini' : 'custom'),
      modelLibraryEnabled: input.modelLibraryEnabled ?? isProviderModelLibraryEnabled(current),
      baseUrl: input.baseUrl.replace(/\/+$/, ''),
      modelsPath: normalizeEndpointPath(input.modelsPath, '/models'),
      chatPath: normalizeEndpointPath(input.chatPath, '/chat/completions'),
      imageGenerationPath: normalizeEndpointPath(input.imageGenerationPath, '/images/generations'),
      imageEditPath: normalizeEndpointPath(input.imageEditPath, '/images/edits'),
      imageUpscalePath: normalizeEndpointPath(input.imageUpscalePath || input.imageEditPath, '/images/edits'),
      imageUpscaleStatusPath: normalizeOptionalEndpointPath(input.imageUpscaleStatusPath),
      responsesPath: normalizeEndpointPath(input.responsesPath, '/responses'),
      textProtocol: input.textProtocol === 'responses' || input.textProtocol === 'messages' ? input.textProtocol : (current.textProtocol || 'chat-completions'),
      creativeTaskProtocol: Object.prototype.hasOwnProperty.call(input, 'creativeTaskProtocol')
        ? normalizeCreativeTaskProtocol(input.creativeTaskProtocol)
        : current.creativeTaskProtocol,
      videoTransport: normalizeVideoTransport(input.videoTransport ?? current.videoTransport),
      videoBaseUrl: String(input.videoBaseUrl || current.videoBaseUrl || '').replace(/\/+$/, ''),
      videoTaskPath: normalizeEndpointPath(input.videoTaskPath, current.videoTaskPath || '/v1/tasks'),
      videoTaskStatusPath: normalizeEndpointPath(input.videoTaskStatusPath, current.videoTaskStatusPath || '/v1/tasks/{id}'),
      videoGenerationPath: normalizeEndpointPath(input.videoGenerationPath, current.videoGenerationPath || '/v1/videos'),
      videoQueryPath: normalizeOptionalEndpointPath(input.videoQueryPath || current.videoQueryPath),
      videoModelsPath: normalizeEndpointPath(input.videoModelsPath, current.videoModelsPath || '/v1/models'),
      videoPricingPath: normalizeEndpointPath(input.videoPricingPath, current.videoPricingPath || '/v1/pricing'),
      jimengCliPath: String(input.jimengCliPath || current.jimengCliPath || '').trim(),
      jimengCliPollSeconds: Number.isFinite(Number(input.jimengCliPollSeconds)) ? Math.max(1, Math.min(30, Number(input.jimengCliPollSeconds))) : current.jimengCliPollSeconds,
      authHeader: String(input.authHeader || 'Authorization').trim(),
      authPrefix: input.authPrefix ?? 'Bearer ',
       encryptedApiKey: input.apiKey?.trim() ? await encryptSecret(input.apiKey.trim()) : current.encryptedApiKey,
       ...(input.videoApiKey?.trim() ? { encryptedVideoApiKey: await encryptSecret(input.videoApiKey.trim()) } : {}),
       status: 'idle',
       credentialVerifiedAt: undefined,
       lastSyncedAt: '配置已更新，待同步',
    };
    state.models = state.models.map((m) => m.providerId === id ? { ...m, providerName: input.name.trim() } : m);
  });
}

export async function setProviderJimengCliPath(id: string, cliPath: string) {
  const normalized = String(cliPath || '').trim();
  if (!normalized) return;
  await mutateState(async (state) => {
    const provider = state.providers.find((item) => item.id === id);
    if (!provider) throw new Error('Provider not found');
    provider.jimengCliPath = normalized;
  });
}

export async function removeProvider(id: string) {
  await mutateState((state) => {
    state.providers = state.providers.filter((p) => p.id !== id);
    state.models = state.models.filter((m) => m.providerId !== id);
    if (state.settings.agentModelId && !state.models.some((m) => m.id === state.settings.agentModelId)) state.settings.agentModelId = null;
    if (state.settings.intentClassifierModelId && !state.models.some((m) => m.id === state.settings.intentClassifierModelId)) state.settings.intentClassifierModelId = null;
    if (state.settings.defaultImageModelId && !state.models.some((m) => m.id === state.settings.defaultImageModelId)) state.settings.defaultImageModelId = null;
    if (state.settings.defaultVideoModelId && !state.models.some((m) => m.id === state.settings.defaultVideoModelId)) state.settings.defaultVideoModelId = null;
    if (state.settings.defaultProviderId && !state.providers.some((provider) => provider.id === state.settings.defaultProviderId)) state.settings.defaultProviderId = null;
  });
}

export async function getProviderWithKey(id: string) {
  const state = await readState();
  const provider = state.providers.find((p) => p.id === id);
  if (!provider) return null;
  return { ...provider, apiKey: await decryptSecret(provider.encryptedApiKey), videoApiKey: provider.encryptedVideoApiKey ? await decryptSecret(provider.encryptedVideoApiKey) : undefined };
}

/** Return the configured Moark provider for audio recognition without exposing its credential publicly. */
export async function getRuntimeMoarkAudioProvider() {
  const state = await readState();
  const candidates = state.providers
    .filter((provider) => {
      let hostname = '';
      try { hostname = new URL(provider.baseUrl).hostname.toLowerCase(); } catch {}
      return isProviderModelLibraryEnabled(provider)
        && (provider.platform === 'gitee' || hostname === 'moark.com' || hostname.endsWith('.moark.com'));
    })
    .sort((left, right) => {
      const moarkHost = (provider: StoredProvider) => {
        try { return new URL(provider.baseUrl).hostname.toLowerCase().endsWith('.moark.com'); } catch { return false; }
      };
      return Number(moarkHost(right)) - Number(moarkHost(left));
    });

  for (const provider of candidates) {
    const apiKey = await decryptSecret(provider.encryptedApiKey).catch(() => '');
    if (apiKey.trim()) return { ...provider, apiKey, videoApiKey: provider.encryptedVideoApiKey ? await decryptSecret(provider.encryptedVideoApiKey) : undefined };
  }
  return null;
}

export async function mergeProviderTransferConfiguration(bundle: Pick<ProviderTransferBundle, 'providers' | 'models'>) {
  return mutateState(async (state) => {
    const existingById = new Map(state.providers.map((provider) => [provider.id, provider]));
    const providerById = new Map<string, StoredProvider>();
    let addedProviders = 0;
    let updatedProviders = 0;
    for (const provider of bundle.providers) {
      const existing = existingById.get(provider.id);
      const stored: StoredProvider = {
        id: provider.id,
        name: provider.name.trim(),
        type: provider.type as ProviderType,
        platform: provider.platform as ProviderPlatform,
        modelLibraryEnabled: provider.modelLibraryEnabled,
        baseUrl: provider.baseUrl.replace(/\/+$/, ''),
        modelsPath: provider.modelsPath,
        chatPath: provider.chatPath,
        imageGenerationPath: provider.imageGenerationPath,
        imageEditPath: provider.imageEditPath,
        imageUpscalePath: provider.imageUpscalePath,
        imageUpscaleStatusPath: provider.imageUpscaleStatusPath,
        responsesPath: provider.responsesPath,
        textProtocol: provider.textProtocol as ProviderTextProtocol,
        creativeTaskProtocol: normalizeCreativeTaskProtocol(provider.creativeTaskProtocol ?? (isCangyuanProvider(provider) ? 'cangyuan-creative-v1' : undefined)),
        videoTransport: provider.videoTransport as ProviderConnection['videoTransport'],
        videoBaseUrl: provider.videoBaseUrl.replace(/\/+$/, ''),
        videoTaskPath: provider.videoTaskPath,
        videoTaskStatusPath: provider.videoTaskStatusPath,
        videoGenerationPath: provider.videoGenerationPath,
        videoQueryPath: provider.videoQueryPath,
        videoModelsPath: provider.videoModelsPath,
        videoPricingPath: provider.videoPricingPath,
        jimengCliPath: provider.jimengCliPath,
        jimengCliPollSeconds: provider.jimengCliPollSeconds,
        authHeader: provider.authHeader,
        authPrefix: provider.authPrefix,
        encryptedApiKey: await encryptSecret(provider.apiKey),
        ...(provider.videoApiKey ? { encryptedVideoApiKey: await encryptSecret(provider.videoApiKey) } : {}),
        status: 'idle',
        lastSyncedAt: '已导入，待测试连接',
        createdAt: existing?.createdAt || new Date().toISOString(),
      };
      providerById.set(provider.id, stored);
      if (existing) updatedProviders += 1;
      else addedProviders += 1;
    }

    const importedModelKeys = new Set(bundle.models.map((model) => `${model.providerId}\u0000${model.rawId}`));
    const existingModelsByKey = new Map(state.models.map((model) => [`${model.providerId}\u0000${model.rawId}`, model]));
    const usedModelIds = new Set(state.models.filter((model) => !importedModelKeys.has(`${model.providerId}\u0000${model.rawId}`)).map((model) => model.id));
    const importedModels: RegistryModel[] = bundle.models.map((model) => {
      const key = `${model.providerId}\u0000${model.rawId}`;
      const existing = existingModelsByKey.get(key);
      const id = existing?.id || (usedModelIds.has(model.id) ? randomUUID() : model.id);
      usedModelIds.add(id);
      const provider = providerById.get(model.providerId)!;
      const next: RegistryModel = {
        id,
        providerId: model.providerId,
        providerName: provider.name,
        rawId: model.rawId,
        ...(model.source ? { source: model.source as RegistryModel['source'] } : {}),
        displayName: model.displayName,
        kind: model.kind as ModelKind,
        capabilities: [...model.capabilities] as ModelCapability[],
        enabled: model.enabled,
        published: model.published,
        ...(model.billing ? { billing: model.billing as ModelBilling } : {}),
        ...(model.enabledByDefault !== undefined ? { enabledByDefault: model.enabledByDefault } : {}),
        ...(model.contextWindow !== undefined ? { contextWindow: model.contextWindow } : {}),
        ...(model.maxInputTokens !== undefined ? { maxInputTokens: model.maxInputTokens } : {}),
        ...(model.maxOutputTokens !== undefined ? { maxOutputTokens: model.maxOutputTokens } : {}),
        ...(model.nativeSearchProtocol ? { nativeSearchProtocol: model.nativeSearchProtocol as NativeSearchProtocol } : {}),
        ...(model.nativeSearchOverride ? { nativeSearchOverride: model.nativeSearchOverride as NativeSearchOverride } : {}),
        ...(model.nativeSearchDetection ? { nativeSearchDetection: model.nativeSearchDetection as NativeSearchDetection } : {}),
      };
      return normalizeModel(next, modelPlatformForProvider(provider), isCangyuanProvider(provider));
    });

    state.providers = [...state.providers.filter((provider) => !providerById.has(provider.id)), ...providerById.values()];
    state.models = [
      ...state.models.filter((model) => !importedModelKeys.has(`${model.providerId}\u0000${model.rawId}`)),
      ...importedModels,
    ];
    return { addedProviders, updatedProviders, importedModels: importedModels.length };
  });
}

export async function setProviderStatus(id: string, status: ProviderStatus, lastSyncedAt?: string) {
  await mutateState((state) => { state.providers = state.providers.map((p) => p.id === id ? {
    ...p,
    status,
    ...(p.platform === 'agnes' ? { credentialVerifiedAt: status === 'healthy' ? new Date().toISOString() : undefined } : {}),
    lastSyncedAt: lastSyncedAt ?? p.lastSyncedAt,
  } : p); });
}

/** Mark a credential failure observed during a real generation request. */
export async function markProviderCredentialFailure(id: string) {
  await mutateState((state) => { state.providers = state.providers.map((p) => p.id === id ? {
    ...p,
    status: 'error',
    ...(p.platform === 'agnes' ? { credentialVerifiedAt: undefined } : {}),
    lastSyncedAt: '鉴权失败，待更新 Key',
  } : p); });
}

function normalizeVideoTransport(value: ProviderConnection['videoTransport']) {
  return value === 'auto' || value === 'native-task' || value === 'openai-videos' || value === 'jimeng-cli' || value === 'agnes-videos' || value === 'cangyuan-videos' ? value : 'auto';
}

export async function setProviderModelLibraryEnabled(id: string, enabled: boolean) {
  return mutateState((state) => {
    const provider = state.providers.find((item) => item.id === id);
    if (!provider) throw new Error('服务商不存在');
    provider.modelLibraryEnabled = enabled;
    return enabled;
  });
}

export async function replaceProviderModels(providerId: string, providerName: string, rawModels: Array<{ id: string; name?: string; capabilities?: ReadonlyArray<ModelCapability>; classification?: AudioModelClassification; nativeSearchProtocol?: NativeSearchProtocol; nativeSearchDetection?: NativeSearchDetection; billing?: ModelBilling; enabledByDefault?: boolean; contextWindow?: number; maxInputTokens?: number; maxOutputTokens?: number }>) {
  return mutateState((state) => {
    const provider = state.providers.find((candidate) => candidate.id === providerId);
    const platform = modelPlatformForProvider(provider);
    const isCangyuan = isCangyuanProvider(provider);
    const providerModels = state.models.filter((model) => model.providerId === providerId
      && !(isCangyuan && isCangyuanDeprecatedPublicModel(model.rawId)));
    const existing = new Map(providerModels.map((m) => [m.rawId, m]));
    const seenRawIds = new Set<string>();
    const next = rawModels.filter((raw) => {
      if (!raw.id || seenRawIds.has(raw.id) || isCangyuan && isCangyuanDeprecatedPublicModel(raw.id)) return false;
      seenRawIds.add(raw.id);
      return true;
    }).map((raw) => {
      const previous = existing.get(raw.id);
      if (previous) {
        const inferred = inferModel(raw.id, platform, raw.nativeSearchProtocol, { displayName: raw.name, capabilities: raw.capabilities ? [...raw.capabilities] : undefined, classification: raw.classification });
        const latestCapabilities = reconcileDiscoveredModelCapabilities(previous, [...(raw.capabilities || []), ...inferred.capabilities]);
        return normalizeModel({ ...previous, providerName, displayName: raw.name?.split('/').pop() || previous.displayName, classification: previous.source === 'manual' ? previous.classification : inferred.classification, ...(raw.billing ? { billing: raw.billing } : {}), ...(raw.enabledByDefault !== undefined ? { enabledByDefault: raw.enabledByDefault } : {}), ...(raw.contextWindow !== undefined ? { contextWindow: raw.contextWindow } : {}), ...(raw.maxInputTokens !== undefined ? { maxInputTokens: raw.maxInputTokens } : {}), ...(raw.maxOutputTokens !== undefined ? { maxOutputTokens: raw.maxOutputTokens } : {}), ...(raw.nativeSearchProtocol ? { nativeSearchProtocol: raw.nativeSearchProtocol } : {}), ...(raw.nativeSearchDetection ? { nativeSearchDetection: raw.nativeSearchDetection } : {}), capabilities: latestCapabilities }, platform, isCangyuan);
      }
      const inferred = inferModel(raw.id, platform, raw.nativeSearchProtocol, { displayName: raw.name, capabilities: raw.capabilities ? [...raw.capabilities] : undefined, classification: raw.classification });
      const enabledByDefault = isIntentClassifierEnabledByDefault(raw.id, raw.enabledByDefault);
      return normalizeModel({
        id: randomUUID(), providerId, providerName, rawId: raw.id, source: 'discovered',
        displayName: raw.name?.split('/').pop() || raw.id.split('/').pop() || raw.id,
        kind: inferred.kind, enabled: enabledByDefault, published: enabledByDefault, capabilities: Array.from(new Set([...(raw.capabilities || []), ...inferred.capabilities])),
        ...(inferred.classification ? { classification: inferred.classification } : {}),
        ...(raw.billing ? { billing: raw.billing } : {}),
        ...(raw.enabledByDefault !== undefined ? { enabledByDefault: raw.enabledByDefault } : {}),
        ...(raw.contextWindow !== undefined ? { contextWindow: raw.contextWindow } : {}),
        ...(raw.maxInputTokens !== undefined ? { maxInputTokens: raw.maxInputTokens } : {}),
        ...(raw.maxOutputTokens !== undefined ? { maxOutputTokens: raw.maxOutputTokens } : {}),
        ...(raw.nativeSearchProtocol ? { nativeSearchProtocol: raw.nativeSearchProtocol } : {}),
        ...(raw.nativeSearchDetection ? { nativeSearchDetection: raw.nativeSearchDetection } : {}),
      } satisfies RegistryModel, platform, isCangyuan);
    });
    const merged = mergeProviderModelRecords(providerModels, next);
    state.models = [...state.models.filter((m) => m.providerId !== providerId), ...merged];
    return next;
  });
}

export async function addManualProviderModel(providerId: string, input: ManualProviderModelInput) {
  return mutateState((state) => {
    const provider = state.providers.find((item) => item.id === providerId);
    if (!provider) throw new Error('服务商不存在');
    if (provider.type !== 'openai-compatible' && provider.type !== 'google-gemini') throw new Error('该服务商不支持手动登记模型');
    const rawId = typeof input.rawId === 'string' ? input.rawId.trim() : '';
    if (!rawId) throw new Error('请填写模型 ID');
    if (isCangyuanProvider(provider) && isCangyuanDeprecatedPublicModel(rawId)) throw new Error('该沧元公共模型名已下架，不能登记或启用。');
    if (state.models.some((model) => model.providerId === providerId && model.rawId === rawId)) throw new Error('该服务商已存在相同模型 ID');
    const displayName = typeof input.displayName === 'string' ? input.displayName.trim() || rawId : rawId;
    const selectedKind = input.kind === undefined || input.kind === 'auto' ? undefined : input.kind;
    if (selectedKind && !['chat', 'image', 'video', 'audio', '3d'].includes(selectedKind)) throw new Error('模型类型无效');
    if (input.audioTask && !['speech', 'music-generate', 'sound-effect', 'transcription', 'audio-conversation'].includes(input.audioTask)) throw new Error('音频用途无效');
    const platform = modelPlatformForProvider(provider);
    const inferred = inferModel(rawId, platform, undefined, { displayName });
    const selectedAudioCapabilities: ModelCapability[] = input.audioTask
      ? input.audioTask === 'sound-effect'
        ? ['sound-effect']
        : [input.audioTask]
      : inferred.capabilities.filter((capability) => ['speech', 'music-generate', 'sound-effect', 'transcription', 'audio-conversation'].includes(capability));
    const selectedPurpose: AudioModelPurpose | null = input.audioTask === 'speech' ? 'speech'
      : input.audioTask === 'transcription' ? 'transcription'
        : input.audioTask === 'music-generate' ? 'music'
          : input.audioTask === 'sound-effect' ? 'sound-effect'
            : input.audioTask === 'audio-conversation' ? 'conversation'
              : null;
    const selectedInference = selectedKind === 'audio'
      ? {
          ...inferred,
          kind: 'audio' as const,
          capabilities: [...inferred.capabilities.filter((capability) => !['speech', 'music-generate', 'sound-effect', 'transcription', 'audio-conversation'].includes(capability)), ...selectedAudioCapabilities],
          ...(selectedPurpose ? {
            classification: {
              purposes: [selectedPurpose],
              source: 'manual' as const,
              confidence: 'high' as const,
              evidence: [{ kind: 'manual' as const, value: '用户手动选择模型用途' }],
              requiresReview: false,
            },
          } : {}),
        }
      : inferred;
    const model = normalizeModel(buildManualModelRecord({
      id: randomUUID(),
      providerId,
      providerName: provider.name,
      rawId,
      displayName,
      kind: selectedKind || inferred.kind,
      inferred: selectedInference,
    }), platform, isCangyuanProvider(provider));
    state.models.push(model);
    return model;
  });
}

export async function removeManualModel(id: string) {
  return mutateState((state) => {
    const model = state.models.find((item) => item.id === id);
    if (!model) throw new Error('模型不存在');
    if (model.source !== 'manual') throw new Error('只能删除手动登记的模型');
    state.models = state.models.filter((item) => item.id !== id);
    if (state.settings.agentModelId === id) state.settings.agentModelId = null;
    if (state.settings.intentClassifierModelId === id) state.settings.intentClassifierModelId = null;
    if (state.settings.defaultImageModelId === id) state.settings.defaultImageModelId = null;
    if (state.settings.defaultVideoModelId === id) state.settings.defaultVideoModelId = null;
    return model;
  });
}

export async function patchModel(id: string, patch: Partial<Pick<RegistryModel, 'displayName' | 'kind' | 'enabled' | 'published' | 'capabilities' | 'nativeSearchOverride'>>) {
  return mutateState((state) => {
    const existing = state.models.find((model) => model.id === id);
    const provider = existing ? state.providers.find((candidate) => candidate.id === existing.providerId) : undefined;
    if (existing && isCangyuanProvider(provider) && isCangyuanDeprecatedPublicModel(existing.rawId)) {
      throw new Error('该沧元公共模型名已下架，不能启用或修改。');
    }
    state.models = state.models.map((model) => normalizeModelForState(model, state.providers));
    state.models = state.models.map((m) => {
      if (m.id !== id) return m;
      const next = { ...m, ...patch };
      if (patch.kind === 'video' && !next.capabilities.includes('video-generate')) next.capabilities = [...next.capabilities, 'video-generate'];
      if (patch.enabled === false) next.published = false;
      if (patch.published === true) next.enabled = true;
      return next;
    });
    const model = state.models.find((m) => m.id === id);
    if (!model) throw new Error('模型不存在');
    if (model.kind !== 'chat' && state.settings.agentModelId === id) state.settings.agentModelId = null;
    if ((!model.enabled || !model.published || model.kind !== 'chat') && state.settings.intentClassifierModelId === id) state.settings.intentClassifierModelId = null;
    if (model.kind !== 'image' && state.settings.defaultImageModelId === id) state.settings.defaultImageModelId = null;
    if (model.kind !== 'video' && state.settings.defaultVideoModelId === id) state.settings.defaultVideoModelId = null;
    return model;
  });
}

export async function setModelsEnabled(ids: string[], enabled: boolean) {
  return mutateState((state) => {
    const uniqueIds = Array.from(new Set(ids));
    const requestedIds = new Set(uniqueIds);
    const existingModels = state.models.filter((model) => requestedIds.has(model.id));
    if (existingModels.length !== uniqueIds.length) throw new Error('部分模型不存在或已被移除，请刷新后重试');
    if (enabled && existingModels.some((model) => {
      const provider = state.providers.find((candidate) => candidate.id === model.providerId);
      return isCangyuanProvider(provider) && isCangyuanDeprecatedPublicModel(model.rawId);
    })) throw new Error('该沧元公共模型名已下架，不能启用。');
    state.models = state.models.map((model) => requestedIds.has(model.id)
      ? { ...normalizeModelForState(model, state.providers), enabled, published: enabled }
      : model);
    if (!enabled && requestedIds.has(state.settings.intentClassifierModelId || '')) state.settings.intentClassifierModelId = null;
    return { updatedCount: uniqueIds.length };
  });
}

export async function patchSettings(patch: Partial<AppSettings>) {
  return mutateState(async (state) => {
    // 兼容旧配置：历史上部分带生图能力的模型可能仍保存为 chat/unknown，
    // 但前端和运行时已经按能力把它们展示为 image。设置默认模型时必须使用同一套归类。
    state.models = state.models.map((model) => normalizeModelForState(model, state.providers));
    if ('agentModelId' in patch) {
      const id = patch.agentModelId;
      if (id) {
        const model = state.models.find((m) => m.id === id && m.enabled && m.published && m.kind === 'chat' && !isInternalIntentModel(m));
        if (!model) throw new Error('请选择已启用、已发布的对话模型');
      }
      state.settings.agentModelId = id ?? null;
    }
    if ('intentClassifierModelId' in patch) {
      const id = patch.intentClassifierModelId;
      if (id) {
        const model = state.models.find((m) => m.id === id && m.enabled && m.published && isIntentClassifierModel(m));
        if (!model) throw new Error('intent classifier model must be enabled and published');
      }
      state.settings.intentClassifierModelId = id ?? null;
    }
    if ('defaultImageModelId' in patch) {
      const id = patch.defaultImageModelId;
      if (id) {
        const model = state.models.find((m) => m.id === id && m.enabled && m.published && m.kind === 'image');
        if (!model) throw new Error('请选择已启用、已发布的生图模型');
      }
      state.settings.defaultImageModelId = id ?? null;
    }
    if ('defaultVideoModelId' in patch) {
      const id = patch.defaultVideoModelId;
      if (id) {
        const model = state.models.find((m) => m.id === id && m.enabled && m.published && m.kind === 'video');
        if (!model) throw new Error('请选择已启用、已发布的视频模型');
      }
      state.settings.defaultVideoModelId = id ?? null;
    }
    if ('defaultProviderId' in patch) {
      const id = patch.defaultProviderId;
      if (id && !state.providers.some((provider) => provider.id === id)) throw new Error('请选择已存在的默认厂商');
      state.settings.defaultProviderId = id ?? null;
    }
    if ('mediaStoragePath' in patch) {
      state.settings.mediaStoragePath = await prepareMediaLibraryRoot(String(patch.mediaStoragePath || ''), state.settings);
      delete state.settings.imageStoragePath;
      delete state.settings.videoStoragePath;
      delete state.settings.audioStoragePath;
    } else if (Object.prototype.hasOwnProperty.call(state.settings, 'mediaStoragePath') && ('imageStoragePath' in patch || 'videoStoragePath' in patch)) {
      throw new Error('媒体库已使用统一根目录，请改用媒体库根目录设置。');
    } else {
      if ('imageStoragePath' in patch) state.settings.imageStoragePath = await prepareImageStoragePath(String(patch.imageStoragePath || ''), state.settings.imageStoragePath);
      if ('videoStoragePath' in patch) state.settings.videoStoragePath = String(patch.videoStoragePath || '').trim();
    }
    if (patch.agentConnectModels) state.settings.agentConnectModels = { ...patch.agentConnectModels };
    if ('skillsEnabled' in patch) state.settings.skillsEnabled = Boolean(patch.skillsEnabled);
    if ('skillsAutoApprove' in patch) state.settings.skillsAutoApprove = Boolean(patch.skillsAutoApprove);
    // 审批档位只认三个已知值：写进来一个拼错的字符串等于静默降级到默认档，不如在这里归一化。
    if ('mcpApprovalPolicy' in patch) state.settings.mcpApprovalPolicy = normalizeMcpApprovalPolicy(patch.mcpApprovalPolicy);
    return state.settings;
  });
}

export async function enableProviderModels(providerId: string) {
  return mutateState((state) => {
    state.models = state.models.map((model) => model.providerId === providerId ? { ...model, enabled: true, published: true } : model);
    return state.models.filter((model) => model.providerId === providerId);
  });
}

export async function getRuntimeModel(id: string | null | undefined, kind: ModelKind) {
  const candidates = await getRuntimeModelCandidates(id, kind);
  return candidates[0] || null;
}

/**
 * Return the configured model first, followed by every compatible runtime.
 * Automatic Agent routing uses this ordered list to fail over before the UI
 * gets stuck on a provider that is returning errors or timing out.
 */
export async function getRuntimeModelCandidates(id: string | null | undefined, kind: ModelKind) {
  const state = await readState();
  const models = state.models.map((model) => normalizeModelForState(model, state.providers));
  const compatible = models.filter((model) => {
    const provider = state.providers.find((item) => item.id === model.providerId);
    return isProviderModelLibraryEnabled(provider)
      && model.kind === kind
      && model.enabled
      && model.published
      && (kind !== 'chat' || !isInternalIntentModel(model));
  });
  const selection = resolveExplicitModelSelection(
    models,
    compatible,
    state.providers,
    id,
    state.settings.defaultProviderId,
    true,
  );
  if (selection.isSourceSelection && (!selection.candidate || isInternalIntentModel(selection.candidate))) return [];

  const explicitId = selection.candidate && !isInternalIntentModel(selection.candidate) ? selection.candidate.id : null;
  let model = explicitId ? compatible.find((candidate) => candidate.id === explicitId) : undefined;
  if (!explicitId) {
    const configuredDefaultId = kind === 'chat' ? state.settings.agentModelId : kind === 'video' ? state.settings.defaultVideoModelId : state.settings.defaultImageModelId;
    const providerModels = state.settings.defaultProviderId ? compatible.filter((candidate) => candidate.providerId === state.settings.defaultProviderId) : [];
    model = providerModels.find((candidate) => candidate.id === configuredDefaultId) || providerModels[0]
      || compatible.find((candidate) => candidate.id === configuredDefaultId)
      || compatible[0];
  }
  if (!model || !model.enabled || !model.published || model.kind !== kind) return [];
  const ordered = selection.isSourceSelection
    ? [model]
    : explicitId ? [model] : [model, ...compatible.filter((candidate) => candidate.id !== model!.id)];
  const runtimes = await Promise.all(ordered.map(async (candidate) => {
    const provider = state.providers.find((item) => item.id === candidate.providerId);
    if (!provider) return null;
    return {
      model: withCangyuanSourceSelection(candidate, provider, selection.isSourceSelection ? selection.sourceId : undefined),
      provider: { ...provider, responsesPath: normalizeResponsesPath(provider.platform || 'custom', provider.responsesPath || defaultResponsesPath(provider.platform || 'custom')), apiKey: await decryptSecret(provider.encryptedApiKey), videoApiKey: provider.encryptedVideoApiKey ? await decryptSecret(provider.encryptedVideoApiKey) : undefined },
    };
  }));
  return runtimes.filter((runtime): runtime is NonNullable<typeof runtime> => Boolean(runtime));
}
/** Resolve the optional internal intent classifier without changing the chat model order. */
export async function getRuntimeIntentClassifierModel() {
  const state = await readState();
  const models = state.models.map((model) => normalizeModelForState(model, state.providers));
  const compatible = models.filter((model) => {
    const provider = state.providers.find((candidate) => candidate.id === model.providerId);
    return isProviderModelLibraryEnabled(provider)
      && isIntentClassifierModel(model)
      && model.enabled
      && model.published;
  });
  const model = (state.settings.intentClassifierModelId
    ? compatible.find((candidate) => candidate.id === state.settings.intentClassifierModelId)
    : undefined)
    || compatible.find((candidate) => isIntentClassifierModel(candidate));
  if (!model) return null;
  const provider = state.providers.find((candidate) => candidate.id === model.providerId);
  if (!provider) return null;
  return {
    model,
    provider: {
      ...provider,
      responsesPath: normalizeResponsesPath(provider.platform || 'custom', provider.responsesPath || defaultResponsesPath(provider.platform || 'custom')),
      apiKey: await decryptSecret(provider.encryptedApiKey),
      videoApiKey: provider.encryptedVideoApiKey ? await decryptSecret(provider.encryptedVideoApiKey) : undefined,
    },
  };
}

export async function getRuntimeVideoModel(id: string | null | undefined) {
  const state = await readState();
  const models = state.models.map((model) => normalizeModelForState(model, state.providers));
  const compatible = models.filter((item) => {
    const provider = state.providers.find((candidate) => candidate.id === item.providerId);
    return isProviderModelLibraryEnabled(provider) && item.kind === 'video' && item.enabled && item.published && (item.capabilities.includes('video-generate') || item.capabilities.some((capability) => capability.startsWith('video-')));
  });
  const selection = resolveExplicitModelSelection(models, compatible, state.providers, id, state.settings.defaultProviderId, true);
  if (selection.isSourceSelection && !selection.candidate) return null;
  const model = selection.isSourceSelection
    ? selection.candidate
    : selection.candidate || selectAutomaticModel(compatible, state.settings.defaultProviderId, state.settings.defaultVideoModelId);
  if (!model) return null;
  const provider = state.providers.find((item) => item.id === model.providerId);
  if (!provider) return null;
  return {
    model: withCangyuanSourceSelection(model, provider, selection.isSourceSelection ? selection.sourceId : undefined),
    provider: { ...provider, apiKey: await decryptSecret(provider.encryptedApiKey), videoApiKey: provider.encryptedVideoApiKey ? await decryptSecret(provider.encryptedVideoApiKey) : undefined },
  };
}

/**
 * Clone-specific automatic video selection. An explicit model always wins.
 * Without one, use Seedance as the main clone family when it can participate
 * in a reference-based workflow, then fall back to the best compatible video
 * model. This policy is scoped to cloning and does not change the global
 * video-studio default.
 * This does not change the global video-studio default.
 */
export async function getRuntimeCloneVideoModel(id: string | null | undefined) {
  if (id && id !== 'auto') {
    const runtime = await getRuntimeVideoModel(id);
    return runtime?.model.capabilities.includes('video-generate') ? runtime : null;
  }
  const state = await readState();
  const models = state.models.map((model) => normalizeModelForState(model, state.providers));
  const compatible = models.filter((item) => {
    const provider = state.providers.find((candidate) => candidate.id === item.providerId);
    return isProviderModelLibraryEnabled(provider)
      && item.kind === 'video'
      && item.enabled
      && item.published
      && item.capabilities.includes('video-generate');
  });
  const configuredDefaultId = state.settings.defaultVideoModelId;
  const score = (item: typeof compatible[number]) => {
    const name = `${item.id} ${item.rawId} ${item.displayName}`;
    const isSeedance = /seedance/iu.test(name);
    const supportsReference = item.capabilities.includes('video-reference');
    // Reference support is the hard requirement for Hypit-style cloning.
    // Seedance remains the preferred family, but a reference-capable model
    // must beat a Seedance model that can only do text-to-video.
    return (supportsReference ? 600 : 0)
      + (isSeedance ? 400 : 0)
      + (item.capabilities.includes('video-first-frame') ? 10 : 0)
      + (item.id === configuredDefaultId ? 25 : 0)
      + (item.providerId === state.settings.defaultProviderId ? 5 : 0);
  };
  const model = [...compatible].sort((left, right) => score(right) - score(left))[0];
  if (!model) return null;
  const provider = state.providers.find((item) => item.id === model.providerId);
  if (!provider) return null;
  return { model, provider: { ...provider, apiKey: await decryptSecret(provider.encryptedApiKey), videoApiKey: provider.encryptedVideoApiKey ? await decryptSecret(provider.encryptedVideoApiKey) : undefined } };
}

/**
 * 「克隆出片」的拆解轨道专用：自动选择时优先挑带 vision 的对话模型。
 * getRuntimeModel(id, 'chat') 的自动顺序只看默认服务商 / 默认 Agent 模型，而默认 Agent 模型
 * 常常是纯文本模型，会让画面拆解白白降级成等间隔切分（用户库里明明有带视觉的模型）。
 * 显式选了模型就尊重用户选择（即使没有 vision），由调用方按能力给出降级提示。
 */
export async function getRuntimeVisionModel(id: string | null | undefined) {
  const state = await readState();
  const models = state.models.map((model) => normalizeModelForState(model, state.providers));
  const compatible = models.filter((item) => {
    const provider = state.providers.find((candidate) => candidate.id === item.providerId);
    return isProviderModelLibraryEnabled(provider)
      && item.kind === 'chat'
      && item.enabled
      && item.published
      && !isInternalIntentModel(item);
  });
  const explicit = id && id !== 'auto' ? compatible.find((item) => item.id === id) : undefined;
  const visionModels = compatible.filter((item) => item.capabilities.includes('vision'));
  const pool = visionModels.length ? visionModels : compatible;
  const model = explicit || selectAutomaticModel(pool, state.settings.defaultProviderId, state.settings.agentModelId);
  if (!model) return null;
  const provider = state.providers.find((item) => item.id === model.providerId);
  if (!provider) return null;
  return { model, provider: { ...provider, responsesPath: normalizeResponsesPath(provider.platform || 'custom', provider.responsesPath || defaultResponsesPath(provider.platform || 'custom')), apiKey: await decryptSecret(provider.encryptedApiKey), videoApiKey: provider.encryptedVideoApiKey ? await decryptSecret(provider.encryptedVideoApiKey) : undefined } };
}

export async function getRuntimeImageModelForCapabilities(id: string | null | undefined, capabilities: readonly ModelCapability[]) {
  const state = await readState();
  const models = state.models.map((model) => normalizeModelForState(model, state.providers));
  const compatible = models.filter((item) => {
    const provider = state.providers.find((candidate) => candidate.id === item.providerId);
    return isProviderModelLibraryEnabled(provider)
      && item.kind === 'image'
      && item.enabled
      && item.published
      && modelSupportsCapabilities(item, capabilities);
  });
  const selection = resolveExplicitModelSelection(models, compatible, state.providers, id, state.settings.defaultProviderId, true);
  if (selection.isSourceSelection && !selection.candidate) return null;
  const model = selection.isSourceSelection
    ? selection.candidate
    : selection.candidate || selectAutomaticModel(compatible, state.settings.defaultProviderId, state.settings.defaultImageModelId);
  if (!model || !model.enabled || !model.published || model.kind !== 'image' || !modelSupportsCapabilities(model, capabilities)) return null;
  const provider = state.providers.find((item) => item.id === model.providerId);
  if (!provider) return null;
  return {
    model: withCangyuanSourceSelection(model, provider, selection.isSourceSelection ? selection.sourceId : undefined),
    provider: { ...provider, imageStoragePath: resolveMediaStoragePaths(state.settings).image, apiKey: await decryptSecret(provider.encryptedApiKey) },
  };
}
export async function getRuntimeImageModelForCapability(id: string | null | undefined, capability: ModelCapability) {
  return getRuntimeImageModelForCapabilities(id, [capability]);
}

export async function getRuntimeImageGenerationModel(id: string | null | undefined) {
  const state = await readState();
  const models = state.models.map((model) => normalizeModelForState(model, state.providers));
  const compatible = models.filter((item) => {
    const provider = state.providers.find((candidate) => candidate.id === item.providerId);
    return isProviderModelLibraryEnabled(provider) && item.kind === 'image' && item.enabled && item.published && item.capabilities.includes('generate');
  });
  const selection = resolveExplicitModelSelection(models, compatible, state.providers, id, state.settings.defaultProviderId, true);
  if (selection.isSourceSelection && !selection.candidate) return null;
  const model = selection.isSourceSelection
    ? selection.candidate
    : selection.candidate || selectAutomaticModel(compatible, state.settings.defaultProviderId, state.settings.defaultImageModelId);
  if (!model || !model.enabled || !model.published || model.kind !== 'image' || !model.capabilities.includes('generate')) return null;
  const provider = state.providers.find((item) => item.id === model.providerId);
  if (!provider) return null;
  return {
    model: withCangyuanSourceSelection(model, provider, selection.isSourceSelection ? selection.sourceId : undefined),
    provider: { ...provider, imageStoragePath: resolveMediaStoragePaths(state.settings).image, apiKey: await decryptSecret(provider.encryptedApiKey) },
  };
}
/**
 * Return the automatic image-model order used by the runtime, with the
 * configured default first. Callers try remaining candidates only when the
 * current provider definitively rejected the request or confirmed task failure;
 * transport failures and ambiguous upstream failures must not trigger another
 * potentially billable generation request.
 */
export async function getRuntimeImageModelCandidates(
  id: string | null | undefined,
  capability?: ModelCapability | readonly ModelCapability[],
) {
  const state = await readState();
  const models = state.models.map((model) => normalizeModelForState(model, state.providers));
  const capabilities = capability === undefined ? [] : typeof capability === 'string' ? [capability] : capability;
  const compatible = models.filter((item) => {
    const provider = state.providers.find((candidate) => candidate.id === item.providerId);
    return isProviderModelLibraryEnabled(provider)
      && item.kind === 'image'
      && item.enabled
      && item.published
      && modelSupportsCapabilities(item, capabilities);
  });
  const selection = resolveExplicitModelSelection(models, compatible, state.providers, id, state.settings.defaultProviderId, true);
  if (selection.isSourceSelection && !selection.candidate) return [];
  const first = selection.isSourceSelection
    ? selection.candidate
    : selection.candidate || selectAutomaticModel(compatible, state.settings.defaultProviderId, state.settings.defaultImageModelId);
  if (!first) return [];
  const ordered = selection.isSourceSelection ? [first] : [first, ...compatible.filter((item) => item.id !== first.id)];
  const runtimes = await Promise.all(ordered.map(async (model) => {
    const provider = state.providers.find((item) => item.id === model.providerId);
    if (!provider) return null;
    return {
      model: withCangyuanSourceSelection(model, provider, selection.isSourceSelection ? selection.sourceId : undefined),
      provider: { ...provider, imageStoragePath: resolveMediaStoragePaths(state.settings).image, apiKey: await decryptSecret(provider.encryptedApiKey) },
    };
  }));
  return runtimes.filter((runtime): runtime is NonNullable<typeof runtime> => Boolean(runtime));
}
