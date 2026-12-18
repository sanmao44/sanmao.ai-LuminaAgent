import { parseCangyuanRoutedModelName } from './cangyuan-model-routing';

/** Synchronous speech generation used by interactive audio creation surfaces. */
export const SPEECH_OUTPUT_FORMATS = Object.freeze([
  'mp3',
  'mp3_hq',
  'wav',
  'opus',
  'aac',
  'flac',
  'pcm',
] as const);

export type SpeechOutputFormat = typeof SPEECH_OUTPUT_FORMATS[number];

export type SeedAudioScenario = 'text-reading' | 'omni-dubbing';

export const SPEECH_PLATFORM_TEXT_LIMIT = 10000;

export const MINIMAX_SPEECH_LANGUAGE_OPTIONS = Object.freeze([
  'auto', 'Chinese', 'Chinese,Yue', 'English', 'Japanese', 'Korean', 'Spanish', 'French', 'German', 'Italian',
  'Portuguese', 'Russian', 'Arabic', 'Turkish', 'Dutch', 'Ukrainian', 'Vietnamese', 'Indonesian', 'Thai',
  'Polish', 'Romanian', 'Greek', 'Czech', 'Finnish', 'Hindi', 'Bulgarian', 'Danish', 'Hebrew', 'Malay',
  'Persian', 'Slovak', 'Swedish', 'Croatian', 'Filipino', 'Hungarian', 'Norwegian', 'Slovenian', 'Catalan',
  'Nynorsk', 'Tamil', 'Afrikaans',
] as const);
export const MINIMAX_SPEECH_BITRATE_OPTIONS = Object.freeze(['32000', '64000', '128000', '256000'] as const);
export const MINIMAX_SPEECH_CHANNEL_OPTIONS = Object.freeze(['1', '2'] as const);
export const MINIMAX_SPEECH_SAMPLE_RATE_OPTIONS = Object.freeze(['8000', '16000', '22050', '24000', '32000', '44100'] as const);
export const MINIMAX_SPEECH_EFFECT_OPTIONS = Object.freeze(['spacious_echo', 'auditorium_echo', 'lofi_telephone', 'robotic'] as const);
export const MINIMAX_SPEECH_NORMALIZATION_OPTIONS = Object.freeze(['basic', 'quality'] as const);

export type SpeechAdvancedOptionKey =
  | 'applyTextNormalization'
  | 'engine'
  | 'languageCode'
  | 'language'
  | 'seed'
  | 'similarityBoost'
  | 'stability'
  | 'voiceId'
  | 'emotion'
  | 'instruct'
  | 'dialogue'
  | 'aigcWatermark'
  | 'bitrate'
  | 'channel'
  | 'effectIntensity'
  | 'effectPitch'
  | 'effectTimbre'
  | 'effects'
  | 'timberWeights'
  | 'latexRead'
  | 'pitch'
  | 'pronunciationTone'
  | 'sampleRate'
  | 'soundEffects'
  | 'textNormalizationMode'
  | 'volume'
  | 'scenario'
  | 'imageUrls'
  | 'audioUrls'
  | 'videoUrls';

export const SPEECH_VOICE_PREVIEW_TEXT = '你好，这是一段音色试听。';

/** Officially documented as an object; nested fields are not specified here. */
export type MiniMaxSpeechEffects = Readonly<Record<string, unknown>>;

export function isMiniMaxSpeechEffects(value: unknown): value is MiniMaxSpeechEffects {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function isMiniMaxSpeechTimberWeights(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

export type SpeechModelProfile = {
  providerKey: 'cangyuan';
  publicModel: string;
  suggestedVoices: readonly string[];
  responseFormats: readonly SpeechOutputFormat[];
  /** This model page has no per-model fields; submit only the shared model/input contract. */
  parameterContract?: 'model-input-only';
  textMaxLength?: number;
  defaultVoice?: string;
  speedRange?: { min: number; max: number };
  supportsDialogue?: boolean;
  requiresVoiceId?: boolean;
  supportsVoiceId?: boolean;
  supportsAdvancedControls?: boolean;
  engineOptions?: readonly string[];
  defaultEngine?: string;
  languageCodes?: readonly string[];
  emotionOptions?: readonly string[];
  advancedOptionKeys?: readonly SpeechAdvancedOptionKey[];
};

const GEMINI_VOICES = Object.freeze(['Capella', 'Ursa', 'Vega', 'Eclipse', 'Lyra', 'Orbit', 'Dipper', 'Nova', 'Pegasus'] as const);
const MUSE_VOICES = Object.freeze(['alloy', 'aria', 'coral', 'nova', 'shimmer', 'sage', 'echo', 'helio', 'onyx', 'fable'] as const);
const ELEVENLABS_VOICES = Object.freeze(['Rachel', 'Aria', 'Roger', 'Sarah', 'Laura', 'Charlie', 'George', 'Callum', 'River', 'Liam', 'Charlotte', 'Alice', 'Matilda', 'Will', 'Jessica', 'Eric', 'Chris', 'Brian', 'Daniel', 'Lily', 'Bill'] as const);
const GEMINI_FORMATS = Object.freeze(['mp3', 'opus', 'aac', 'flac', 'wav', 'pcm'] as const);
const ELEVENLABS_FORMATS = Object.freeze(['mp3', 'mp3_hq', 'opus'] as const);

const GEMINI_VOICE_LABELS = Object.freeze({
  Capella: '五车二', Ursa: '乌尔萨', Vega: '织女星', Eclipse: '日食', Lyra: '天琴座',
  Orbit: '轨道', Dipper: '北斗七星', Nova: '新星', Pegasus: '飞马座',
});
const MUSE_VOICE_LABELS = Object.freeze({
  alloy: '艾洛伊（清亮女声）', aria: '阿丽娅（清亮女声）', coral: '科拉尔（清亮女声）',
  nova: '诺娃（温暖女声）', shimmer: '希默尔（温暖女声）', sage: '塞奇（温暖女声）',
  echo: '埃科（沉稳男声）', helio: '赫利奥（沉稳男声）', onyx: '奥尼克斯（沉稳男声）',
  fable: '费布尔（叙事男声）',
});
const ELEVENLABS_VOICE_LABELS = Object.freeze({
  Rachel: '瑞秋', Aria: '阿莉娅', Roger: '罗杰', Sarah: '莎拉', Laura: '劳拉', Charlie: '查理',
  George: '乔治', Callum: '卡勒姆', River: '里弗', Liam: '利亚姆', Charlotte: '夏洛特',
  Alice: '爱丽丝', Matilda: '玛蒂尔达', Will: '威尔', Jessica: '杰西卡', Eric: '埃里克',
  Chris: '克里斯', Brian: '布莱恩', Daniel: '丹尼尔', Lily: '莉莉', Bill: '比尔',
});

const SPEECH_VOICE_LABELS: Readonly<Record<string, Readonly<Record<string, string>>>> = Object.freeze({
  'gemini-tts': GEMINI_VOICE_LABELS,
  'gemini-3.8-flash-tts': GEMINI_VOICE_LABELS,
  'gemini-3.8-flash-lite-tts': GEMINI_VOICE_LABELS,
  'grok-voice-latest': GEMINI_VOICE_LABELS,
  'muse-tts': MUSE_VOICE_LABELS,
  'mu1-muse-tts': MUSE_VOICE_LABELS,
  'elevenlabs-v4': ELEVENLABS_VOICE_LABELS,
  'elevenlabs-v4-turbo': ELEVENLABS_VOICE_LABELS,
  'elevenlabs-v4-tts': ELEVENLABS_VOICE_LABELS,
});

export function speechVoiceLabel(voice: string, publicModel: string): string {
  const modelCandidates = [String(publicModel || '')]
    .concat(String(publicModel || '').split(':').slice(-1))
    .concat(String(publicModel || '').split('/').slice(-1));
  for (const candidate of modelCandidates) {
    const label = SPEECH_VOICE_LABELS[candidate]?.[voice];
    if (label) return label;
  }
  return '自定义音色';
}

const geminiSpeechProfile = (publicModel: string): SpeechModelProfile => Object.freeze({
  providerKey: 'cangyuan', publicModel, suggestedVoices: GEMINI_VOICES,
  responseFormats: GEMINI_FORMATS, speedRange: Object.freeze({ min: 0.25, max: 4 }),
});

const museSpeechProfile = (publicModel: string): SpeechModelProfile => Object.freeze({
  providerKey: 'cangyuan', publicModel, suggestedVoices: MUSE_VOICES,
  responseFormats: Object.freeze(['mp3', 'wav', 'opus', 'pcm'] as const),
});

const elevenLabsV4Profile = (publicModel: string, defaultEngine: 'v4' | 'turbo'): SpeechModelProfile => Object.freeze({
  providerKey: 'cangyuan', publicModel, suggestedVoices: ELEVENLABS_VOICES,
  responseFormats: ELEVENLABS_FORMATS, textMaxLength: 4000, defaultVoice: 'Rachel',
  supportsVoiceId: true, supportsAdvancedControls: true,
  engineOptions: Object.freeze(['v4', 'turbo'] as const), defaultEngine,
  languageCodes: Object.freeze(['auto', 'ru', 'en', 'de', 'fr', 'es', 'it', 'pt', 'pl', 'uk', 'tr', 'zh', 'ja', 'ko'] as const),
  advancedOptionKeys: Object.freeze(['applyTextNormalization', 'engine', 'languageCode', 'seed', 'similarityBoost', 'stability', 'voiceId'] as const),
});

const elevenLabsCloneProfile = (publicModel: string): SpeechModelProfile => Object.freeze({
  providerKey: 'cangyuan', publicModel, suggestedVoices: Object.freeze([] as const),
  responseFormats: Object.freeze(['mp3', 'wav', 'opus', 'pcm'] as const), textMaxLength: 4000,
  requiresVoiceId: true, supportsVoiceId: true, supportsAdvancedControls: true, defaultEngine: 'qwen3',
  languageCodes: Object.freeze(['auto', 'ru', 'en', 'de', 'fr', 'es', 'it', 'pt', 'zh', 'ja', 'ko'] as const),
  advancedOptionKeys: Object.freeze(['engine', 'language', 'seed', 'similarityBoost', 'stability', 'voiceId', 'instruct'] as const),
  engineOptions: Object.freeze(['qwen3', 'chatterbox', 'elevenlabs-v4', 'elevenlabs-v4-turbo'] as const),
});

const miniMaxSpeechProfile = (publicModel: string): SpeechModelProfile => Object.freeze({
  providerKey: 'cangyuan', publicModel, suggestedVoices: Object.freeze([] as const),
  responseFormats: Object.freeze(['mp3', 'wav', 'flac'] as const), textMaxLength: 10000,
  speedRange: Object.freeze({ min: 0.5, max: 2 }), requiresVoiceId: true, supportsVoiceId: true,
  supportsAdvancedControls: true, languageCodes: MINIMAX_SPEECH_LANGUAGE_OPTIONS,
  advancedOptionKeys: Object.freeze(['voiceId', 'language', 'bitrate', 'channel', 'pitch', 'sampleRate', 'volume'] as const),
});

const miniMaxAudioSpeechProfile = (publicModel: string): SpeechModelProfile => Object.freeze({
  ...miniMaxSpeechProfile(publicModel),
  advancedOptionKeys: Object.freeze([
    'voiceId', 'language', 'bitrate', 'channel', 'pitch', 'sampleRate', 'volume', 'effects', 'timberWeights',
  ] as const),
});

const miniMaxLegacySpeechProfile = (publicModel: string): SpeechModelProfile => Object.freeze({
  ...miniMaxSpeechProfile(publicModel),
  emotionOptions: Object.freeze(['happy', 'sad', 'angry', 'fearful', 'disgusted', 'surprised', 'calm', 'fluent', 'whisper'] as const),
  advancedOptionKeys: Object.freeze(['voiceId', 'emotion', 'language', 'aigcWatermark', 'bitrate', 'channel', 'effectIntensity', 'effectPitch', 'effectTimbre', 'latexRead', 'pitch', 'pronunciationTone', 'sampleRate', 'soundEffects', 'textNormalizationMode', 'volume'] as const),
});

const seedAudioProfile: SpeechModelProfile = Object.freeze({
  providerKey: 'cangyuan',
  publicModel: 'seed-audio-1.5',
  suggestedVoices: Object.freeze([] as const),
  responseFormats: Object.freeze([] as const),
  textMaxLength: 10_000,
  supportsAdvancedControls: true,
  advancedOptionKeys: Object.freeze(['scenario', 'voiceId', 'imageUrls', 'audioUrls', 'videoUrls'] as const),
});

const deepSeekToolsTtsProfile: SpeechModelProfile = Object.freeze({
  providerKey: 'cangyuan',
  publicModel: 'deepseek-tools-tts',
  suggestedVoices: Object.freeze(['stella', 'tide'] as const),
  responseFormats: Object.freeze(['wav', 'pcm'] as const),
  textMaxLength: 10_000,
  defaultVoice: 'stella',
  supportsAdvancedControls: false,
  advancedOptionKeys: Object.freeze([] as const),
});

const modelInputOnlySpeechProfile = (publicModel: string): SpeechModelProfile => Object.freeze({
  providerKey: 'cangyuan',
  publicModel,
  suggestedVoices: Object.freeze([] as const),
  responseFormats: Object.freeze([] as const),
  parameterContract: 'model-input-only',
  supportsAdvancedControls: false,
  advancedOptionKeys: Object.freeze([] as const),
});

const legacyVoiceCloneProfile: SpeechModelProfile = Object.freeze({
  ...elevenLabsCloneProfile('voice-clone-tts'),
  advancedOptionKeys: Object.freeze(['engine', 'language', 'seed', 'similarityBoost', 'stability', 'voiceId', 'emotion', 'instruct'] as const),
  emotionOptions: Object.freeze(['neutral', 'happy', 'sad', 'angry', 'fearful', 'disgusted', 'surprised'] as const),
});

const SPEECH_MODEL_PROFILES: Readonly<Record<string, SpeechModelProfile>> = Object.freeze({
  'gemini-tts': geminiSpeechProfile('gemini-tts'),
  'muse-tts': museSpeechProfile('muse-tts'),
  'mu1-muse-tts': museSpeechProfile('mu1-muse-tts'),
  'gemini-3.8-flash-tts': geminiSpeechProfile('gemini-3.8-flash-tts'),
  'gemini-3.8-flash-lite-tts': geminiSpeechProfile('gemini-3.8-flash-lite-tts'),
  'grok-voice-latest': geminiSpeechProfile('grok-voice-latest'),
  // The current public model pages expose only the common Speech contract.
  // Keep the picker usable without guessing voice, format, or speed fields.
  'seed-tts-3.0': modelInputOnlySpeechProfile('seed-tts-3.0'),
  'deepseek-tools-tts': deepSeekToolsTtsProfile,
  'qwen3-tts': modelInputOnlySpeechProfile('qwen3-tts'),
  'elevenlabs-v4': elevenLabsV4Profile('elevenlabs-v4', 'v4'),
  'elevenlabs-v4-turbo': elevenLabsV4Profile('elevenlabs-v4-turbo', 'turbo'),
  // Older public aliases remain accepted because the API documents them as compatible names.
  'elevenlabs-v4-tts': elevenLabsV4Profile('elevenlabs-v4-tts', 'v4'),
  'elevenlabs-dialogue': Object.freeze({
    providerKey: 'cangyuan', publicModel: 'elevenlabs-dialogue', suggestedVoices: Object.freeze([] as const),
    responseFormats: Object.freeze([] as const), textMaxLength: 4000, supportsDialogue: true,
    supportsAdvancedControls: true, advancedOptionKeys: Object.freeze(['dialogue', 'stability'] as const),
  }),
  'elevenlabs-voice-clone': elevenLabsCloneProfile('elevenlabs-voice-clone'),
  'voice-clone-tts': legacyVoiceCloneProfile,
  // The un-suffixed public names belong to MiniMax Audio. Speech 2.8 stays
  // available through its documented legacy -tts names and separate voice pool.
  'minimax-speech-2.8-hd': miniMaxAudioSpeechProfile('minimax-speech-2.8-hd'),
  'minimax-speech-2.8-turbo': miniMaxAudioSpeechProfile('minimax-speech-2.8-turbo'),
  'minimax-audio-speech-2.8-hd': miniMaxAudioSpeechProfile('minimax-audio-speech-2.8-hd'),
  'minimax-audio-speech-2.8-turbo': miniMaxAudioSpeechProfile('minimax-audio-speech-2.8-turbo'),
  'minimax-speech-2.8-hd-tts': miniMaxLegacySpeechProfile('minimax-speech-2.8-hd-tts'),
  'minimax-speech-2.8-turbo-tts': miniMaxLegacySpeechProfile('minimax-speech-2.8-turbo-tts'),
  'seed-audio-1.5': seedAudioProfile,
});

export const SPEECH_MODEL_PROFILE_LIST: readonly SpeechModelProfile[] = Object.freeze(Object.values(SPEECH_MODEL_PROFILES));

export function getSpeechModelProfile(publicModel: string, providerKey?: string): SpeechModelProfile | null {
  const normalizedModel = parseCangyuanRoutedModelName(speechPublicModelId(publicModel)).publicModel;
  const profile = SPEECH_MODEL_PROFILES[normalizedModel];
  return profile?.providerKey === providerKey ? profile : null;
}

export function speechPublicModelId(modelId: string): string {
  return String(modelId || '').split(':').at(-1)?.split('/').at(-1) || '';
}

export function isMiniMaxAudioSpeechModel(modelId: string): boolean {
  const publicModel = parseCangyuanRoutedModelName(speechPublicModelId(modelId)).publicModel.toLowerCase();
  return /^(?:minimax-speech|minimax-audio-speech)-2\.8-(?:hd|turbo)$/.test(publicModel);
}

export function isMiniMaxLegacySpeechTtsModel(modelId: string): boolean {
  const publicModel = parseCangyuanRoutedModelName(speechPublicModelId(modelId)).publicModel.toLowerCase();
  return /^minimax-speech-2\.8-(?:hd|turbo)-tts$/.test(publicModel);
}

export function isSeedAudioModel(modelId: string): boolean {
  return parseCangyuanRoutedModelName(speechPublicModelId(modelId)).publicModel.toLowerCase() === 'seed-audio-1.5';
}

function isVoiceCloneProfile(profile: SpeechModelProfile) {
  return profile.publicModel === 'voice-clone-tts' || profile.publicModel === 'elevenlabs-voice-clone';
}

export function getSpeechModelResponseFormats(publicModel: string, engine?: string, providerKey?: string): readonly SpeechOutputFormat[] {
  const profile = getSpeechModelProfile(publicModel, providerKey);
  if (!profile) return SPEECH_OUTPUT_FORMATS;
  if (!isVoiceCloneProfile(profile)) return profile.responseFormats;
  const selected = (engine || profile.defaultEngine || '').toLowerCase();
  if (selected === 'elevenlabs-v4' || selected === 'elevenlabs-v4-turbo') return ['mp3', 'wav', 'opus', 'pcm'];
  return ['mp3', 'wav'];
}

export function getSpeechModelSpeedRange(publicModel: string, engine?: string, providerKey?: string) {
  const profile = getSpeechModelProfile(publicModel, providerKey);
  if (!profile) return undefined;
  if (isVoiceCloneProfile(profile)) {
    // Live verification on 2026-11-24: Qwen3 and Chatterbox reject even speed=1
    // with HTTP 422, despite the public documentation advertising 0.5–2.
    return /^elevenlabs-v4(?:-turbo)?$/i.test(engine || '') ? { min: 0.7, max: 1.2 } : undefined;
  }
  return profile.speedRange;
}

export function getSpeechModelAdvancedOptions(publicModel: string, options: SpeechAdvancedOptions, providerKey?: string): SpeechAdvancedOptions {
  const profile = getSpeechModelProfile(publicModel, providerKey);
  if (!profile) return {};
  const allowed = profile.advancedOptionKeys || [];
  return Object.fromEntries(Object.entries(options).filter(([key, value]) =>
    value !== undefined && allowed.includes(key as SpeechAdvancedOptionKey),
  )) as SpeechAdvancedOptions;
}

export type AudioSynthesisRequest = {
  text: string;
  voice?: string;
  format?: SpeechOutputFormat;
  speed?: number;
  applyTextNormalization?: 'auto' | 'on' | 'off';
  engine?: string;
  languageCode?: string;
  language?: string;
  seed?: number;
  similarityBoost?: number;
  stability?: number;
  voiceId?: string;
  emotion?: string;
  instruct?: string;
  dialogue?: readonly SpeechDialogueLine[];
  aigcWatermark?: boolean;
  bitrate?: typeof MINIMAX_SPEECH_BITRATE_OPTIONS[number];
  channel?: typeof MINIMAX_SPEECH_CHANNEL_OPTIONS[number];
  effectIntensity?: number;
  effectPitch?: number;
  effectTimbre?: number;
  effects?: MiniMaxSpeechEffects;
  timberWeights?: readonly unknown[];
  scenario?: SeedAudioScenario;
  imageUrls?: readonly string[];
  audioUrls?: readonly string[];
  videoUrls?: readonly string[];
  latexRead?: boolean;
  pitch?: number;
  pronunciationTone?: string;
  sampleRate?: typeof MINIMAX_SPEECH_SAMPLE_RATE_OPTIONS[number];
  soundEffects?: typeof MINIMAX_SPEECH_EFFECT_OPTIONS[number];
  textNormalizationMode?: typeof MINIMAX_SPEECH_NORMALIZATION_OPTIONS[number];
  volume?: number;
  modelId?: string;
  source?: 'workspace' | 'agent' | 'canvas';
  projectId?: string;
  canvasId?: string;
  nodeId?: string;
};

export type SpeechDialogueLine = {
  text: string;
  voice: string;
};

export type SpeechAdvancedOptions = Pick<AudioSynthesisRequest, 'applyTextNormalization' | 'engine' | 'languageCode' | 'language' | 'seed' | 'similarityBoost' | 'stability' | 'voiceId' | 'emotion' | 'instruct' | 'dialogue' | 'aigcWatermark' | 'bitrate' | 'channel' | 'effectIntensity' | 'effectPitch' | 'effectTimbre' | 'effects' | 'timberWeights' | 'latexRead' | 'pitch' | 'pronunciationTone' | 'sampleRate' | 'soundEffects' | 'textNormalizationMode' | 'volume' | 'scenario' | 'imageUrls' | 'audioUrls' | 'videoUrls'>;

export type AudioSynthesisResult = {
  data: Uint8Array;
  contentType: string;
  extension: string;
  engine: 'provider' | 'offline';
  /** Stable media-library URL for playback and generation history. */
  storageUrl?: string;
  /** Persistence failures must not discard audio already generated by a provider. */
  storageError?: string;
  modelName?: string;
  modelId?: string;
};

export interface AudioArtifactPersistencePort {
  persist(data: Uint8Array, contentType: string): Promise<{ url: string }>;
}

export interface AudioSynthesisPort {
  synthesize(input: AudioSynthesisRequest, signal?: AbortSignal): Promise<AudioSynthesisResult>;
}
