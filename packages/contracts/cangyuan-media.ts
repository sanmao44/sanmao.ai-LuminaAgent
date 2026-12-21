import type { TaskState } from './task';
import { parseCangyuanRoutedModelName } from './cangyuan-model-routing';

export type CangyuanMediaKind = 'music' | '3d';
export type CangyuanMediaTaskStatus = Extract<TaskState, 'pending' | 'queued' | 'running' | 'waiting' | 'succeeded' | 'failed' | 'cancelled'>;

export const CANGYUAN_MUSIC_OPTION_KEYS = Object.freeze([
  'uploadUrl',
  'uploadUrls',
  'continueAt',
  'infillStartS',
  'infillEndS',
  'audioUrl',
  'stemType',
  'sourceTaskId',
  'sourceAudioId',
  'sourceTrack',
  'instrumental',
  'n',
  'title',
  'lyrics',
  'style_text',
  'duration',
  'seed',
  'bpm',
  'audio_format',
  'audioWeight',
  'negativeTags',
  'personaId',
  'personaName',
  'personaDescription',
  'personaModel',
  'customMode',
  'tags',
  'stemName',
  'styleWeight',
  'version',
  'vocalGender',
  'weirdnessConstraint',
  'sound_key',
  'sound_loop',
  'sound_tempo',
  'force_instrumental',
  'output_format',
  'loop',
  'prompt_influence',
  'durationMinutes',
  'voiceId',
  'modelVersion',
  'similarityBoost',
  'stability',
  'removeBackgroundNoise',
  'responseFormat',
  'sampleRate',
  'taskType',
  'sunoPreview',
  'variety',
] as const);

export type CangyuanMusicOptionKey = typeof CANGYUAN_MUSIC_OPTION_KEYS[number];
export type CangyuanSunoV6TaskType = 'text_to_music' | 'lyrics_to_music' | 'upload_cover' | 'upload_extend' | 'reference_to_music';
export type CangyuanMusicParameterRange = readonly [minimum?: number, maximum?: number];
export type CangyuanMusicModelProfile = {
  modelId: string;
  family: 'su2' | 'suno-v6' | 'prompt-music' | 'minimax-music' | 'lyria' | 'suno-sfx' | 'suno-workflow' | 'elevenlabs-music' | 'elevenlabs-sfx' | 'elevenlabs-audio-processing';
  creatable?: boolean;
  supportsReferences: false;
  promptRequired: boolean;
  promptMaxLength?: number;
  titleMaxLength?: number;
  styleTextMaxLength?: number;
  lyricsMaxLength?: number;
  negativeTagsMaxLength?: number;
  durationRange?: CangyuanMusicParameterRange;
  durationValues?: readonly number[];
  durationDefault?: number;
  durationInteger?: boolean;
  bpmRange?: CangyuanMusicParameterRange;
  seedRange?: CangyuanMusicParameterRange;
  weightRange?: CangyuanMusicParameterRange;
  soundTempoRange?: CangyuanMusicParameterRange;
  promptInfluenceRange?: CangyuanMusicParameterRange;
  durationMinutesRange?: CangyuanMusicParameterRange;
  requiredVoiceId?: boolean;
  sampleRateSuggestions?: readonly string[];
  responseFormatSuggestions?: readonly string[];
  outputFormatSuggestions?: readonly string[];
  allowedOptions: readonly CangyuanMusicOptionKey[];
};

const SU2_MUSIC_OPTIONS = Object.freeze(['instrumental', 'n'] as const);
const SUNO_V6_MUSIC_OPTIONS = Object.freeze([
  'instrumental', 'n', 'title', 'lyrics', 'style_text', 'duration', 'audioUrl', 'continueAt',
  'negativeTags', 'styleWeight', 'vocalGender', 'weirdnessConstraint', 'taskType', 'sunoPreview', 'variety',
] as const);
const PROMPT_MUSIC_OPTIONS = Object.freeze([
  'instrumental', 'n', 'title', 'style_text', 'duration', 'audioWeight', 'negativeTags',
  'personaId', 'personaModel', 'styleWeight', 'version', 'vocalGender', 'weirdnessConstraint',
] as const);
const MINIMAX_MUSIC_OPTIONS = Object.freeze(['title', 'lyrics', 'instrumental', 'n'] as const);
const LYRIA_MUSIC_OPTIONS = Object.freeze(['title', 'lyrics', 'instrumental', 'seed', 'duration', 'bpm', 'audio_format', 'n'] as const);
const SUNO_SFX_OPTIONS = Object.freeze(['n', 'sound_key', 'sound_loop', 'sound_tempo', 'version'] as const);
const SUNO_LYRICS_OPTIONS = Object.freeze([] as const);
const SUNO_STYLE_BOOST_OPTIONS = Object.freeze([] as const);
const SUNO_EXTEND_OPTIONS = Object.freeze([
  'uploadUrl', 'continueAt', 'title', 'style_text', 'instrumental', 'audioWeight', 'negativeTags', 'personaId',
  'styleWeight', 'version', 'vocalGender', 'weirdnessConstraint',
] as const);
const SUNO_ADD_INSTRUMENTAL_OPTIONS = Object.freeze([
  'uploadUrl', 'title', 'audioWeight', 'negativeTags', 'styleWeight', 'tags', 'version', 'vocalGender', 'weirdnessConstraint',
] as const);
const SUNO_ADD_VOCALS_OPTIONS = Object.freeze([
  'uploadUrl', 'title', 'style_text', 'audioWeight', 'negativeTags', 'styleWeight', 'version', 'vocalGender', 'weirdnessConstraint',
] as const);
const SUNO_COVER_AUDIO_OPTIONS = Object.freeze([
  'uploadUrl', 'sourceTaskId', 'sourceTrack', 'title', 'style_text', 'instrumental', 'audioWeight',
  'customMode', 'negativeTags', 'personaId', 'styleWeight', 'version', 'vocalGender', 'weirdnessConstraint',
] as const);
const SUNO_COVER_GENERATE_OPTIONS = Object.freeze(['sourceTaskId'] as const);
const SUNO_MASHUP_OPTIONS = Object.freeze([
  'uploadUrls', 'title', 'style_text', 'instrumental', 'audioWeight', 'customMode', 'styleWeight', 'version', 'vocalGender', 'weirdnessConstraint',
] as const);
const SUNO_REPLACE_SECTION_OPTIONS = Object.freeze([
  'sourceTaskId', 'sourceAudioId', 'sourceTrack', 'infillStartS', 'infillEndS', 'title', 'lyrics', 'negativeTags', 'tags',
] as const);
const SUNO_STEM_OPTIONS = Object.freeze(['audioUrl', 'stemType', 'stemName'] as const);
const SUNO_PERSONA_OPTIONS = Object.freeze(['sourceTaskId', 'sourceAudioId', 'sourceTrack', 'personaName', 'personaDescription'] as const);
const SUNO_MIDI_OPTIONS = Object.freeze(['sourceTaskId', 'sourceAudioId', 'sourceTrack'] as const);
const SUNO_WAV_OPTIONS = Object.freeze(['sourceTaskId', 'sourceAudioId', 'sourceTrack'] as const);
const SUNO_TIMESTAMPED_LYRICS_OPTIONS = Object.freeze(['sourceTaskId', 'sourceAudioId', 'sourceTrack'] as const);
const ELEVENLABS_MUSIC_OPTIONS = Object.freeze(['seed', 'duration', 'force_instrumental', 'output_format', 'n'] as const);
const ELEVENLABS_SFX_OPTIONS = Object.freeze(['duration', 'loop', 'output_format', 'prompt_influence', 'n'] as const);
const ELEVENLABS_VOICE_CHANGER_OPTIONS = Object.freeze([
  'audioUrl', 'durationMinutes', 'voiceId', 'modelVersion', 'similarityBoost', 'stability',
  'removeBackgroundNoise', 'responseFormat', 'sampleRate', 'seed', 'n',
] as const);
const ELEVENLABS_AUDIO_ISOLATION_OPTIONS = Object.freeze(['audioUrl', 'durationMinutes', 'n'] as const);
const SUNO_WEIGHT_RANGE = Object.freeze([0, 1] as const);
const SUNO_TITLE_MAX_LENGTH = 80;
const SUNO_V6_LYRICS_MAX_LENGTH = 3_000;
const SUNO_V6_STYLE_MAX_LENGTH = 200;
const SUNO_V6_NEGATIVE_TAGS_MAX_LENGTH = 80;
const ELEVENLABS_AUDIO_FORMAT_SUGGESTIONS = Object.freeze(['mp3', 'mp3_hq'] as const);
// The detailed sound-effect chapters explicitly allow 0.5 seconds in addition
// to whole seconds; the model JSON's generic integer type omits this exception.
const ELEVENLABS_SFX_V2_DURATIONS = Object.freeze([0.5, ...Array.from({ length: 22 }, (_, index) => index + 1)]);
const ELEVENLABS_SFX_V3_DURATIONS = Object.freeze([0.5, ...Array.from({ length: 30 }, (_, index) => index + 1)]);

const sunoV6Profile = (modelId: string): CangyuanMusicModelProfile => Object.freeze({
  modelId,
  family: 'suno-v6',
  supportsReferences: false,
  promptRequired: true,
  promptMaxLength: 3_000,
  titleMaxLength: SUNO_TITLE_MAX_LENGTH,
  styleTextMaxLength: SUNO_V6_STYLE_MAX_LENGTH,
  lyricsMaxLength: SUNO_V6_LYRICS_MAX_LENGTH,
  negativeTagsMaxLength: SUNO_V6_NEGATIVE_TAGS_MAX_LENGTH,
  durationRange: Object.freeze([10, 360] as const),
  durationInteger: true,
  weightRange: SUNO_WEIGHT_RANGE,
  allowedOptions: SUNO_V6_MUSIC_OPTIONS,
});

const promptMusicProfile = (modelId: string): CangyuanMusicModelProfile => Object.freeze({
  modelId,
  family: 'prompt-music',
  supportsReferences: false,
  promptRequired: true,
  titleMaxLength: SUNO_TITLE_MAX_LENGTH,
  styleTextMaxLength: 1_000,
  durationRange: Object.freeze([10, 360] as const),
  durationInteger: true,
  weightRange: SUNO_WEIGHT_RANGE,
  allowedOptions: PROMPT_MUSIC_OPTIONS,
});

const workflowProfile = (modelId: string, allowedOptions: readonly CangyuanMusicOptionKey[], promptRequired = false): CangyuanMusicModelProfile => {
  const supportsWeights = allowedOptions.some((key) => ['audioWeight', 'styleWeight', 'weirdnessConstraint'].includes(key));
  return Object.freeze({
    modelId,
    family: 'suno-workflow',
    supportsReferences: false,
    promptRequired,
    ...(allowedOptions.includes('title') ? { titleMaxLength: SUNO_TITLE_MAX_LENGTH } : {}),
    ...(supportsWeights ? { weightRange: SUNO_WEIGHT_RANGE } : {}),
    allowedOptions: Object.freeze([...allowedOptions, 'n'] as CangyuanMusicOptionKey[]),
  });
};

const CANGYUAN_MUSIC_MODEL_PROFILES: Readonly<Record<string, CangyuanMusicModelProfile>> = Object.freeze({
  'su2-suno-v6': Object.freeze({ modelId: 'su2-suno-v6', family: 'su2', supportsReferences: false, promptRequired: true, promptMaxLength: 3_000, allowedOptions: SU2_MUSIC_OPTIONS }),
  'su2-suno-v6-mini': Object.freeze({ modelId: 'su2-suno-v6-mini', family: 'su2', supportsReferences: false, promptRequired: true, promptMaxLength: 3_000, allowedOptions: SU2_MUSIC_OPTIONS }),
  'su2-suno-v6-wild': Object.freeze({ modelId: 'su2-suno-v6-wild', family: 'su2', supportsReferences: false, promptRequired: true, promptMaxLength: 3_000, allowedOptions: SU2_MUSIC_OPTIONS }),
  'suno-v6': sunoV6Profile('suno-v6'),
  'suno-v6-mini': sunoV6Profile('suno-v6-mini'),
  'suno-v6-wild': sunoV6Profile('suno-v6-wild'),
  'ace-step-v1.5': promptMusicProfile('ace-step-v1.5'),
  'mureka-v9.5': promptMusicProfile('mureka-v9.5'),
  'sonauto-v3': promptMusicProfile('sonauto-v3'),
  'minimax-music-3.0': Object.freeze({ modelId: 'minimax-music-3.0', family: 'minimax-music', supportsReferences: false, promptRequired: true, allowedOptions: MINIMAX_MUSIC_OPTIONS }),
  'minimax-audio-music-3.0': Object.freeze({ modelId: 'minimax-audio-music-3.0', family: 'minimax-music', supportsReferences: false, promptRequired: true, allowedOptions: MINIMAX_MUSIC_OPTIONS }),
  'lyria-3.5': Object.freeze({ modelId: 'lyria-3.5', family: 'lyria', supportsReferences: false, promptRequired: true, promptMaxLength: 10_000, titleMaxLength: 160, lyricsMaxLength: 20_000, durationRange: Object.freeze([5, 300] as const), durationInteger: true, seedRange: Object.freeze([0, 2_147_483_647] as const), bpmRange: Object.freeze([30, 300] as const), allowedOptions: LYRIA_MUSIC_OPTIONS }),
  'lyria-3-pro': Object.freeze({ modelId: 'lyria-3-pro', family: 'lyria', supportsReferences: false, promptRequired: true, promptMaxLength: 10_000, titleMaxLength: 160, lyricsMaxLength: 20_000, durationRange: Object.freeze([5, 300] as const), durationInteger: true, seedRange: Object.freeze([0, 2_147_483_647] as const), bpmRange: Object.freeze([30, 300] as const), allowedOptions: LYRIA_MUSIC_OPTIONS }),
  'suno-sfx': Object.freeze({ modelId: 'suno-sfx', family: 'suno-sfx', creatable: false, supportsReferences: false, promptRequired: true, soundTempoRange: Object.freeze([1, 300] as const), allowedOptions: SUNO_SFX_OPTIONS }),
  'elevenlabs-music': Object.freeze({
    modelId: 'elevenlabs-music', family: 'elevenlabs-music', supportsReferences: false, promptRequired: true,
    promptMaxLength: 4_000, durationValues: Object.freeze([10, 30, 60, 120, 180]), durationDefault: 30,
    durationInteger: true, seedRange: Object.freeze([0, undefined] as const),
    outputFormatSuggestions: ELEVENLABS_AUDIO_FORMAT_SUGGESTIONS, allowedOptions: ELEVENLABS_MUSIC_OPTIONS,
  }),
  'elevenlabs-sound-effects-v2': Object.freeze({
    modelId: 'elevenlabs-sound-effects-v2', family: 'elevenlabs-sfx', supportsReferences: false, promptRequired: true,
    promptMaxLength: 4_000, durationRange: Object.freeze([0.5, 22] as const), durationValues: ELEVENLABS_SFX_V2_DURATIONS, durationDefault: 5,
    durationInteger: false, promptInfluenceRange: Object.freeze([0, 1] as const),
    outputFormatSuggestions: ELEVENLABS_AUDIO_FORMAT_SUGGESTIONS, allowedOptions: ELEVENLABS_SFX_OPTIONS,
  }),
  'elevenlabs-sound-effects-v3': Object.freeze({
    modelId: 'elevenlabs-sound-effects-v3', family: 'elevenlabs-sfx', supportsReferences: false, promptRequired: true,
    promptMaxLength: 4_000, durationRange: Object.freeze([0.5, 30] as const), durationValues: ELEVENLABS_SFX_V3_DURATIONS, durationDefault: 5,
    durationInteger: false, promptInfluenceRange: Object.freeze([0, 1] as const),
    outputFormatSuggestions: ELEVENLABS_AUDIO_FORMAT_SUGGESTIONS, allowedOptions: ELEVENLABS_SFX_OPTIONS,
  }),
  'elevenlabs-voice-changer': Object.freeze({
    modelId: 'elevenlabs-voice-changer', family: 'elevenlabs-audio-processing', supportsReferences: false,
    promptRequired: false, durationInteger: false,
    durationMinutesRange: Object.freeze([0.01, 5] as const), requiredVoiceId: true,
    seedRange: Object.freeze([0, undefined] as const),
    responseFormatSuggestions: Object.freeze(['mp3', 'wav', 'opus', 'pcm'] as const),
    sampleRateSuggestions: Object.freeze(['8000', '16000', '22050', '24000', '32000', '44100', '48000'] as const),
    allowedOptions: ELEVENLABS_VOICE_CHANGER_OPTIONS,
  }),
  'elevenlabs-audio-isolation': Object.freeze({
    modelId: 'elevenlabs-audio-isolation', family: 'elevenlabs-audio-processing', supportsReferences: false,
    promptRequired: false, durationInteger: false, durationMinutesRange: Object.freeze([0.077, undefined] as const),
    allowedOptions: ELEVENLABS_AUDIO_ISOLATION_OPTIONS,
  }),
  'suno-lyrics': workflowProfile('suno-lyrics', SUNO_LYRICS_OPTIONS, true),
  'suno-style-boost': workflowProfile('suno-style-boost', SUNO_STYLE_BOOST_OPTIONS, true),
  'suno-extend-audio': Object.freeze({ ...workflowProfile('suno-extend-audio', SUNO_EXTEND_OPTIONS, true), creatable: false }),
  'suno-add-instrumental': workflowProfile('suno-add-instrumental', SUNO_ADD_INSTRUMENTAL_OPTIONS, true),
  'suno-add-vocals': workflowProfile('suno-add-vocals', SUNO_ADD_VOCALS_OPTIONS, true),
  'suno-cover-audio': workflowProfile('suno-cover-audio', SUNO_COVER_AUDIO_OPTIONS, true),
  'suno-cover-generate': workflowProfile('suno-cover-generate', SUNO_COVER_GENERATE_OPTIONS),
  'suno-mashup': workflowProfile('suno-mashup', SUNO_MASHUP_OPTIONS, true),
  'suno-replace-section': workflowProfile('suno-replace-section', SUNO_REPLACE_SECTION_OPTIONS, true),
  'suno-stem': workflowProfile('suno-stem', SUNO_STEM_OPTIONS),
  'suno-persona': workflowProfile('suno-persona', SUNO_PERSONA_OPTIONS),
  'suno-midi': workflowProfile('suno-midi', SUNO_MIDI_OPTIONS),
  'suno-wav': workflowProfile('suno-wav', SUNO_WAV_OPTIONS),
  'suno-timestamped-lyrics': workflowProfile('suno-timestamped-lyrics', SUNO_TIMESTAMPED_LYRICS_OPTIONS),
});

export const CANGYUAN_MUSIC_MODEL_PROFILE_LIST: readonly CangyuanMusicModelProfile[] = Object.freeze(Object.values(CANGYUAN_MUSIC_MODEL_PROFILES));

export function getCangyuanMusicModelProfile(modelId: string): CangyuanMusicModelProfile | null {
  const { publicModel } = parseCangyuanRoutedModelName(modelId);
  return CANGYUAN_MUSIC_MODEL_PROFILES[publicModel] || null;
}

export function parseCangyuanMusicOptions(value: unknown): CangyuanMusicOptions {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('音乐 options 必须是对象');
  const input = value as Record<string, unknown>;
  const unknownKeys = Object.keys(input).filter((key) => !(CANGYUAN_MUSIC_OPTION_KEYS as readonly string[]).includes(key));
  if (unknownKeys.length) throw new Error(`未支持的音乐参数：${unknownKeys.join(', ')}`);

  for (const key of ['uploadUrl', 'audioUrl', 'sourceTaskId', 'sourceAudioId', 'title', 'lyrics', 'style_text', 'negativeTags', 'personaId', 'personaName', 'personaDescription', 'personaModel', 'version', 'vocalGender', 'audio_format', 'output_format', 'sound_key', 'stemType', 'stemName', 'tags', 'continueAt', 'infillStartS', 'infillEndS', 'taskType', 'variety', 'voiceId', 'modelVersion', 'responseFormat', 'sampleRate']) {
    if (input[key] !== undefined && typeof input[key] !== 'string') throw new Error(`${key} 必须是字符串`);
  }
  if (input.uploadUrls !== undefined && (!Array.isArray(input.uploadUrls) || input.uploadUrls.some((item) => typeof item !== 'string'))) {
    throw new Error('uploadUrls 必须是字符串数组');
  }
  if (input.instrumental !== undefined && typeof input.instrumental !== 'boolean') throw new Error('instrumental 必须是布尔值');
  if (input.removeBackgroundNoise !== undefined && typeof input.removeBackgroundNoise !== 'boolean') throw new Error('removeBackgroundNoise 必须是布尔值');
  if (input.force_instrumental !== undefined && typeof input.force_instrumental !== 'boolean') throw new Error('force_instrumental 必须是布尔值');
  if (input.customMode !== undefined && typeof input.customMode !== 'boolean') throw new Error('customMode 必须是布尔值');
  if (input.sunoPreview !== undefined && typeof input.sunoPreview !== 'boolean') throw new Error('sunoPreview 必须是布尔值');
  if (input.sound_loop !== undefined && typeof input.sound_loop !== 'boolean') throw new Error('sound_loop 必须是布尔值');
  if (input.loop !== undefined && typeof input.loop !== 'boolean') throw new Error('loop 必须是布尔值');
  if (input.n !== undefined && input.n !== 1) throw new Error('n 目前只支持 1');
  if (input.duration !== undefined && (typeof input.duration !== 'number' || !Number.isFinite(input.duration))) throw new Error('duration 必须是有限数字');
  for (const key of ['seed', 'bpm'] as const) {
    if (input[key] !== undefined && (typeof input[key] !== 'number' || !Number.isSafeInteger(input[key]))) throw new Error(`${key} 必须是安全整数`);
  }
  if (input.sourceTrack !== undefined && (typeof input.sourceTrack !== 'number' || !Number.isInteger(input.sourceTrack))) throw new Error('sourceTrack 必须是整数');
  if (input.sound_tempo !== undefined && (typeof input.sound_tempo !== 'number' || !Number.isFinite(input.sound_tempo))) throw new Error('sound_tempo 必须是有限数字');
  for (const key of ['audioWeight', 'styleWeight', 'weirdnessConstraint', 'prompt_influence', 'durationMinutes', 'similarityBoost', 'stability']) {
    if (input[key] !== undefined && (typeof input[key] !== 'number' || !Number.isFinite(input[key]))) throw new Error(`${key} 必须是有限数字`);
  }

  return Object.fromEntries(Object.entries(input).filter(([, item]) => item !== undefined)) as CangyuanMusicOptions;
}

export function validateCangyuanMusicInput(modelId: string, input: { prompt?: string } & CangyuanMusicOptions) {
  const profile = getCangyuanMusicModelProfile(modelId);
  if (!profile) throw new Error(`音乐模型尚未接入：${modelId}`);
  if (profile.creatable === false) throw new Error(`${profile.modelId} 已停止新建任务，请改用当前支持的创作模式`);
  if (typeof input.prompt !== 'string' && input.prompt !== undefined) throw new Error('音乐描述必须是字符串');
  const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : '';
  if (profile.promptRequired && !prompt) throw new Error('请输入音乐生成描述');
  if (profile.promptMaxLength !== undefined && prompt.length > profile.promptMaxLength) throw new Error(`音乐描述最多 ${profile.promptMaxLength} 个字符`);

  const { prompt: _prompt, ...rawOptions } = input;
  const options = parseCangyuanMusicOptions(rawOptions);
  const unsupported = Object.keys(options).filter((key) => !profile.allowedOptions.includes(key as CangyuanMusicOptionKey));
  if (unsupported.length) throw new Error(`${profile.modelId} 不支持这些音乐参数：${unsupported.join(', ')}`);

  if (options.sourceTaskId !== undefined) {
    options.sourceTaskId = options.sourceTaskId.trim();
    if (!options.sourceTaskId || options.sourceTaskId.length > 200) throw new Error('sourceTaskId 长度必须为 1–200 个字符');
  }
  if (options.sourceAudioId !== undefined) {
    options.sourceAudioId = options.sourceAudioId.trim();
    if (!options.sourceAudioId || options.sourceAudioId.length > 200) throw new Error('sourceAudioId 长度必须为 1–200 个字符');
    if (!options.sourceTaskId) throw new Error('sourceAudioId 必须与 sourceTaskId 一起提供');
  }
  if (options.sourceTrack !== undefined) {
    if (options.sourceTrack < 0 || options.sourceTrack > 11) throw new Error('sourceTrack 必须是 0–11 之间的整数');
    if (!options.sourceTaskId) throw new Error('sourceTrack 必须与 sourceTaskId 一起提供');
    if (options.sourceAudioId) throw new Error('sourceTrack 与 sourceAudioId 只能选择一个曲目');
  }
  if (options.uploadUrl !== undefined) {
    options.uploadUrl = options.uploadUrl.trim();
    if (!isPublicHttpUrl(options.uploadUrl)) throw new Error('uploadUrl 必须是公网音频地址');
  }
  if (options.uploadUrls !== undefined) {
    options.uploadUrls = options.uploadUrls.map((url) => url.trim());
    if (options.uploadUrls.length !== 2 || options.uploadUrls.some((url) => !isPublicHttpUrl(url))) throw new Error('uploadUrls 必须正好包含 2 个公网音频地址');
  }
  for (const key of ['continueAt', 'infillStartS', 'infillEndS'] as const) {
    const value = options[key];
    if (value === undefined) continue;
    const trimmed = value.trim();
    if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(trimmed)) throw new Error(`${key} 必须是非负数字字符串`);
    options[key] = trimmed;
  }
  const continueAt = options.continueAt === undefined ? undefined : Number(options.continueAt);
  const infillStartS = options.infillStartS === undefined ? undefined : Number(options.infillStartS);
  const infillEndS = options.infillEndS === undefined ? undefined : Number(options.infillEndS);
  if (continueAt !== undefined && !Number.isFinite(continueAt)) throw new Error('continueAt 必须是大于等于 0 的秒数');
  if (infillStartS !== undefined && !Number.isFinite(infillStartS)) throw new Error('infillStartS 必须是大于等于 0 的秒数');
  if (infillEndS !== undefined && (!Number.isFinite(infillEndS) || infillEndS <= 0)) throw new Error('infillEndS 必须是大于 0 的秒数');
  if (infillStartS !== undefined && infillEndS !== undefined && infillEndS <= infillStartS) throw new Error('infillEndS 必须大于 infillStartS');
  if (options.audioUrl !== undefined) {
    options.audioUrl = options.audioUrl.trim();
    if (!isPublicHttpUrl(options.audioUrl)) throw new Error('audioUrl 必须是公网音频地址');
  }
  if (options.voiceId !== undefined) {
    options.voiceId = options.voiceId.trim();
    if (!options.voiceId || options.voiceId.length > 240) throw new Error('voiceId 必须是 1–240 个字符的音色编号');
  }
  if (options.stemType !== undefined) {
    options.stemType = options.stemType.trim();
    if (!options.stemType) throw new Error('请选择音轨分离方式');
  }
  if (options.stemName !== undefined && options.stemType !== 'split_stem_advanced') throw new Error('stemName 仅用于高级分轨');
  if (profile.modelId === 'suno-stem' && options.stemType === 'split_stem_advanced' && !options.stemName?.trim()) {
    throw new Error('高级分轨必须填写轨道名称');
  }
  if (profile.modelId === 'suno-cover-audio' && options.uploadUrl && options.sourceTaskId) {
    throw new Error('翻唱音源请在上传音频与源作品之间选择一种');
  }
  if (profile.modelId === 'suno-extend-audio' && !options.uploadUrl) throw new Error('suno-extend-audio 必须提供 uploadUrl');
  if ((profile.modelId === 'suno-add-instrumental' || profile.modelId === 'suno-add-vocals') && !options.uploadUrl) throw new Error(`${profile.modelId} 必须提供 uploadUrl`);
  if (profile.modelId === 'suno-cover-audio' && !options.uploadUrl && !options.sourceTaskId) throw new Error('suno-cover-audio 必须提供 uploadUrl 或 sourceTaskId');
  if (profile.modelId === 'suno-cover-generate' && !options.sourceTaskId) throw new Error('suno-cover-generate 必须提供 sourceTaskId');
  if (profile.modelId === 'suno-mashup' && !options.uploadUrls) throw new Error('suno-mashup 必须提供正好 2 个 uploadUrls');
  if (profile.modelId === 'suno-replace-section' && (!options.sourceTaskId || options.infillStartS === undefined || options.infillEndS === undefined)) throw new Error('suno-replace-section 必须提供 sourceTaskId、infillStartS 和 infillEndS');
  if (profile.modelId === 'suno-stem' && !options.audioUrl) throw new Error('suno-stem 必须提供 audioUrl');
  if (profile.modelId === 'suno-stem' && options.stemType === 'split_stem_advanced') {
    options.stemName = options.stemName?.trim();
    if (!options.stemName) throw new Error('高级分轨必须填写轨道名称');
  }
  if (['suno-persona', 'suno-midi', 'suno-wav', 'suno-timestamped-lyrics'].includes(profile.modelId) && !options.sourceTaskId) throw new Error(`${profile.modelId} 必须提供 sourceTaskId`);
  if (profile.modelId === 'suno-persona') {
    options.personaName = options.personaName?.trim();
    options.personaDescription = options.personaDescription?.trim();
    if (!options.personaName || !options.personaDescription) throw new Error('suno-persona 必须提供 personaName 和 personaDescription');
  }
  if (options.title !== undefined && profile.titleMaxLength !== undefined && options.title.length > profile.titleMaxLength) {
    throw new Error(`曲名最多 ${profile.titleMaxLength} 个字符`);
  }
  if (options.style_text !== undefined && profile.styleTextMaxLength !== undefined && options.style_text.length > profile.styleTextMaxLength) {
    throw new Error(`音乐风格描述最多 ${profile.styleTextMaxLength} 个字符`);
  }
  if (options.lyrics !== undefined && profile.lyricsMaxLength !== undefined && options.lyrics.length > profile.lyricsMaxLength) {
    throw new Error(`歌词最多 ${profile.lyricsMaxLength} 个字符`);
  }
  if (options.negativeTags !== undefined && profile.negativeTagsMaxLength !== undefined && options.negativeTags.length > profile.negativeTagsMaxLength) {
    throw new Error(`排除风格最多 ${profile.negativeTagsMaxLength} 个字符`);
  }
  if (options.duration !== undefined && options.duration <= 0) throw new Error('时长必须大于 0 秒');
  if (options.duration !== undefined && profile.durationInteger !== false && !Number.isInteger(options.duration)) {
    throw new Error('时长必须是整数秒');
  }
  validateMusicRange(profile.modelId, '目标时长', options.duration, profile.durationRange, '秒');
  if (options.duration !== undefined && profile.durationValues && !profile.durationValues.includes(options.duration)) {
    if (profile.family === 'elevenlabs-sfx') {
      throw new Error(`音效时长仅支持 0.5 秒或 1–${profile.durationRange?.[1]} 的整数秒`);
    }
    throw new Error(`elevenlabs-music 时长仅支持 ${profile.durationValues.join('、')} 秒`);
  }
  validateMusicRange(profile.modelId, '固定生成编号', options.seed, profile.seedRange);
  validateMusicRange(profile.modelId, '节奏速度', options.bpm, profile.bpmRange);
  if (options.audio_format !== undefined && !['mp3', 'wav', 'm4a'].includes(options.audio_format)) throw new Error('audio_format 必须是 mp3、wav 或 m4a');
  for (const [key, label] of [['audioWeight', '参考音频影响'], ['styleWeight', '风格贴合度'], ['weirdnessConstraint', '创作变化程度']] as const) {
    validateMusicRange(profile.modelId, label, options[key], profile.weightRange);
  }
  validateMusicRange(profile.modelId, '描述影响度', options.prompt_influence, profile.promptInfluenceRange);
  validateMusicRange(profile.modelId, '音频时长', options.durationMinutes, profile.durationMinutesRange, ' 分钟');
  if (profile.family === 'elevenlabs-audio-processing') {
    if (!options.audioUrl) throw new Error(`${profile.modelId} 必须提供 audio_url`);
    if (options.durationMinutes === undefined) throw new Error(`${profile.modelId} 必须提供 duration_minutes`);
    if (profile.requiredVoiceId && !options.voiceId) throw new Error(`${profile.modelId} 必须提供已登记的 voice_id`);
    for (const [key, label] of [['modelVersion', 'model_version'], ['responseFormat', 'response_format'], ['sampleRate', 'sample_rate']] as const) {
      if (options[key] !== undefined) {
        options[key] = options[key].trim();
        if (!options[key]) throw new Error(`${label} 不能为空`);
      }
    }
    for (const [key, label] of [['similarityBoost', '音色相似度'], ['stability', '稳定度']] as const) {
      validateMusicRange(profile.modelId, label, options[key], Object.freeze([0, 1] as const));
    }
  }
  if (options.version !== undefined) {
    options.version = options.version.trim();
    if (!options.version) throw new Error('生成版本不能为空');
  }
  if (options.vocalGender !== undefined) {
    options.vocalGender = options.vocalGender.trim();
    if (!options.vocalGender) throw new Error('人声类型不能为空');
  }
  if (options.output_format !== undefined) {
    options.output_format = options.output_format.trim();
    if (!options.output_format) throw new Error('输出格式不能为空');
  }
  validateMusicRange(profile.modelId, '音效节奏速度', options.sound_tempo, profile.soundTempoRange);
  if (profile.family === 'suno-v6') validateSunoV6Options(profile, options);

  return { ...options, prompt };
}

function validateSunoV6Options(
  profile: CangyuanMusicModelProfile,
  options: CangyuanMusicOptions,
) {
  const taskTypes: readonly CangyuanSunoV6TaskType[] = ['text_to_music', 'lyrics_to_music', 'upload_cover', 'upload_extend', 'reference_to_music'];
  const taskType = options.taskType || 'text_to_music';
  if (!taskTypes.includes(taskType)) throw new Error('taskType 不受支持');
  const audioTaskTypes = ['upload_cover', 'upload_extend', 'reference_to_music'];

  if (taskType === 'lyrics_to_music') {
    if (!options.lyrics?.trim()) throw new Error('task_type=lyrics_to_music 必须提供 lyrics');
    if (options.instrumental === true) throw new Error('task_type=lyrics_to_music 必须设置 instrumental=false');
    options.instrumental = false;
  }
  if (audioTaskTypes.includes(taskType) && !options.audioUrl) {
    throw new Error(`${taskType} 必须提供 audio_url`);
  }
  if (!audioTaskTypes.includes(taskType) && options.audioUrl !== undefined) {
    throw new Error('audio_url 仅适用于 upload_cover、upload_extend 或 reference_to_music');
  }
  if (taskType === 'upload_extend') {
    if (options.continueAt === undefined) throw new Error('task_type=upload_extend 必须提供 continue_at');
    const continueAt = Number(options.continueAt);
    if (!Number.isInteger(continueAt) || continueAt < 0 || continueAt > 3_600) {
      throw new Error('continue_at 必须是 0–3600 之间的整数秒');
  }
  } else if (options.continueAt !== undefined) {
    throw new Error('continue_at 仅适用于 upload_extend');
  }
  if (profile.modelId === 'suno-v6-wild' && taskType === 'upload_extend' && options.sunoPreview !== true) {
    throw new Error('suno-v6-wild 续写必须开启 suno_preview=true');
  }

  const hasLyricsOrInstrumental = Boolean(options.lyrics?.trim()) || options.instrumental === true;
  const previewControls = [options.duration, options.styleWeight, options.weirdnessConstraint, options.variety];
  if (previewControls.some((value) => value !== undefined) && options.sunoPreview !== true) {
    throw new Error('duration、style_weight、weirdness_constraint、variety 需要开启 suno_preview=true');
  }
  if (previewControls.some((value) => value !== undefined) && !hasLyricsOrInstrumental) {
    throw new Error('Suno Preview 参数需要提供歌词或开启纯音乐');
  }
  if (options.sunoPreview === true && !hasLyricsOrInstrumental) {
    throw new Error('suno_preview=true 时必须提供歌词或开启纯音乐');
  }
  if (options.negativeTags !== undefined
    && (taskType !== 'lyrics_to_music' || !options.lyrics?.trim() || options.instrumental === true)) {
    throw new Error('negative_tags 仅适用于带自定义歌词的人声歌曲');
  }
  if (options.vocalGender !== undefined
    && (taskType !== 'lyrics_to_music' || !options.lyrics?.trim())) {
    throw new Error('vocal_gender 需要提供自定义歌词');
  }
  if (options.vocalGender !== undefined && options.sunoPreview !== true) {
    throw new Error('vocal_gender 需要开启 suno_preview=true');
  }
}

function validateMusicRange(modelId: string, label: string, value: number | undefined, range: CangyuanMusicParameterRange | undefined, unit = '') {
  if (value === undefined || !range) return;
  const [minimum, maximum] = range;
  if (minimum !== undefined && maximum !== undefined) {
    const range = `${minimum}–${maximum}${unit.trim() ? ` ${unit.trim()}` : ' '}`;
    if (value < minimum || value > maximum) throw new Error(`${modelId} 的${label}必须在 ${range}之间`);
    return;
  }
  if (minimum !== undefined && value < minimum) throw new Error(`${modelId} 的${label}不能小于 ${minimum}${unit}`);
  if (maximum !== undefined && value > maximum) throw new Error(`${modelId} 的${label}不能大于 ${maximum}${unit}`);
}

export type CangyuanMusicOptions = {
  uploadUrl?: string;
  uploadUrls?: string[];
  continueAt?: string;
  infillStartS?: string;
  infillEndS?: string;
  audioUrl?: string;
  stemType?: string;
  sourceTaskId?: string;
  sourceAudioId?: string;
  sourceTrack?: number;
  instrumental?: boolean;
  n?: 1;
  title?: string;
  lyrics?: string;
  style_text?: string;
  duration?: number;
  seed?: number;
  bpm?: number;
  audio_format?: 'mp3' | 'wav' | 'm4a';
  audioWeight?: number;
  negativeTags?: string;
  personaId?: string;
  personaName?: string;
  personaDescription?: string;
  personaModel?: string;
  customMode?: boolean;
  tags?: string;
  stemName?: string;
  styleWeight?: number;
  version?: string;
  vocalGender?: string;
  weirdnessConstraint?: number;
  sound_key?: string;
  sound_loop?: boolean;
  sound_tempo?: number;
  force_instrumental?: boolean;
  output_format?: string;
  loop?: boolean;
  prompt_influence?: number;
  durationMinutes?: number;
  voiceId?: string;
  modelVersion?: string;
  similarityBoost?: number;
  stability?: number;
  removeBackgroundNoise?: boolean;
  responseFormat?: string;
  sampleRate?: string;
  taskType?: CangyuanSunoV6TaskType;
  sunoPreview?: boolean;
  variety?: string;
};

export type Cangyuan3DMode = 'text-to-3d' | 'image-to-3d' | 'multiview-to-3d';
export type Cangyuan3DView = 'front' | 'back' | 'left' | 'right';
export type Cangyuan3DTextureVersion = 'v3.5-20260815' | 'v3.0-20250812';

export type Cangyuan3DOptions = {
  mode?: Cangyuan3DMode;
  imageUrl?: string;
  multiviewImages?: Partial<Record<Cangyuan3DView, string>>;
  texture?: 'no' | 'standard' | 'HD' | boolean;
  pbr?: boolean;
  textureSize?: string;
  seed?: string;
  meshSimplify?: number;
  ssGuidanceStrength?: number;
  ssSamplingSteps?: number;
  slatGuidanceStrength?: number;
  slatSamplingSteps?: number;
  faceLimit?: number;
  generateParts?: boolean;
  geometryQuality?: string;
  textureQuality?: string;
  textureVersion?: string;
  quad?: boolean;
  negativePrompt?: string;
  delight?: boolean;
  compress?: 'geometry';
  modelSeed?: number;
  textureSeed?: number;
  imageSeed?: number;
  autoSize?: boolean;
  exportUv?: boolean;
  exportOrientation?: '+x' | '-x' | '+y' | '-y';
  enableImageAutofix?: boolean;
  textureAlignment?: 'original_image' | 'geometry';
  orientation?: 'default' | 'align_image';
  symmetry?: boolean;
};

export type Cangyuan3DModelProfile =
  | {
    modelId: 'tripo3d';
    creatable?: boolean;
    defaultMode: 'image-to-3d';
    defaultTexture: 'standard';
    defaultPbr: false;
    supportedModes: readonly ('text-to-3d' | 'image-to-3d')[];
    supportedTextures: readonly ('no' | 'standard' | 'HD')[];
    family: 'tripo-legacy';
  }
  | {
    modelId: 'trellis';
    defaultMode: 'image-to-3d';
    supportedModes: readonly ['image-to-3d'];
    family: 'trellis';
  }
  | {
    modelId: 'tripo3d-v3.1' | 'tripo3d-p1' | 'tripo3d-p2' | 'tp1-tripo3d-v3.1' | 'tp1-tripo3d-p1' | 'tp1-tripo3d-p2';
    defaultMode: 'image-to-3d';
    supportedModes: readonly Cangyuan3DMode[];
    family: 'tripo';
    faceLimitRange: readonly [number, number];
    supportsGenerateParts: boolean;
    supportsQuad: boolean;
    quadOutputFormat?: 'glb' | 'fbx';
  };

export const CANGYUAN_TRIPO3D_PUBLIC_MODEL = 'tripo3d';
export const CANGYUAN_TRIPO3D_V31_PUBLIC_MODEL = 'tripo3d-v3.1';
export const CANGYUAN_TRIPO3D_P1_PUBLIC_MODEL = 'tripo3d-p1';
export const CANGYUAN_TRIPO3D_P2_PUBLIC_MODEL = 'tripo3d-p2';

const TRIPO3D_PROFILE: Cangyuan3DModelProfile = Object.freeze({
  modelId: CANGYUAN_TRIPO3D_PUBLIC_MODEL,
  creatable: false,
  defaultMode: 'image-to-3d',
  defaultTexture: 'standard',
  defaultPbr: false,
  supportedModes: Object.freeze(['image-to-3d', 'text-to-3d'] as const),
  supportedTextures: Object.freeze(['no', 'standard', 'HD'] as const),
  family: 'tripo-legacy',
});
const TRELLIS_PROFILE: Cangyuan3DModelProfile = Object.freeze({
  modelId: 'trellis',
  defaultMode: 'image-to-3d',
  supportedModes: Object.freeze(['image-to-3d'] as const),
  family: 'trellis',
});
const TRIPO_MODES = Object.freeze(['text-to-3d', 'image-to-3d', 'multiview-to-3d'] as const);
const TRIPO_V31_PROFILE: Cangyuan3DModelProfile = Object.freeze({
  modelId: CANGYUAN_TRIPO3D_V31_PUBLIC_MODEL,
  defaultMode: 'image-to-3d',
  supportedModes: TRIPO_MODES,
  family: 'tripo',
  faceLimitRange: Object.freeze([1, 2_000_000] as const),
  supportsGenerateParts: true,
  supportsQuad: true,
  quadOutputFormat: 'fbx',
});
const TRIPO_P1_PROFILE: Cangyuan3DModelProfile = Object.freeze({
  modelId: CANGYUAN_TRIPO3D_P1_PUBLIC_MODEL,
  defaultMode: 'image-to-3d',
  supportedModes: TRIPO_MODES,
  family: 'tripo',
  faceLimitRange: Object.freeze([50, 20_000] as const),
  supportsGenerateParts: false,
  supportsQuad: false,
  quadOutputFormat: 'glb',
});
const TRIPO_P2_PROFILE: Cangyuan3DModelProfile = Object.freeze({
  modelId: CANGYUAN_TRIPO3D_P2_PUBLIC_MODEL,
  defaultMode: 'image-to-3d',
  supportedModes: TRIPO_MODES,
  family: 'tripo',
  faceLimitRange: Object.freeze([48, 50_000] as const),
  supportsGenerateParts: false,
  supportsQuad: true,
  quadOutputFormat: 'fbx',
});
const TP1_TRIPO_V31_PROFILE: Cangyuan3DModelProfile = Object.freeze({
  modelId: 'tp1-tripo3d-v3.1', defaultMode: 'image-to-3d', supportedModes: TRIPO_MODES,
  family: 'tripo', faceLimitRange: Object.freeze([500, 2_000_000] as const),
  supportsGenerateParts: false, supportsQuad: true, quadOutputFormat: 'glb',
});
const TP1_TRIPO_P1_PROFILE: Cangyuan3DModelProfile = Object.freeze({
  modelId: 'tp1-tripo3d-p1', defaultMode: 'image-to-3d', supportedModes: TRIPO_MODES,
  family: 'tripo', faceLimitRange: Object.freeze([500, 20_000] as const),
  supportsGenerateParts: false, supportsQuad: false, quadOutputFormat: 'glb',
});
const TP1_TRIPO_P2_PROFILE: Cangyuan3DModelProfile = Object.freeze({
  modelId: 'tp1-tripo3d-p2', defaultMode: 'image-to-3d', supportedModes: TRIPO_MODES,
  family: 'tripo', faceLimitRange: Object.freeze([500, 50_000] as const),
  supportsGenerateParts: false, supportsQuad: true, quadOutputFormat: 'glb',
});

export function getCangyuan3DModelProfile(modelId: string): Cangyuan3DModelProfile | null {
  const { publicModel } = parseCangyuanRoutedModelName(modelId);
  if (publicModel === CANGYUAN_TRIPO3D_PUBLIC_MODEL) return TRIPO3D_PROFILE;
  if (publicModel === 'trellis') return TRELLIS_PROFILE;
  if (publicModel === CANGYUAN_TRIPO3D_V31_PUBLIC_MODEL) return TRIPO_V31_PROFILE;
  if (publicModel === CANGYUAN_TRIPO3D_P1_PUBLIC_MODEL) return TRIPO_P1_PROFILE;
  if (publicModel === CANGYUAN_TRIPO3D_P2_PUBLIC_MODEL) return TRIPO_P2_PROFILE;
  if (publicModel === 'tp1-tripo3d-v3.1') return TP1_TRIPO_V31_PROFILE;
  if (publicModel === 'tp1-tripo3d-p1') return TP1_TRIPO_P1_PROFILE;
  if (publicModel === 'tp1-tripo3d-p2') return TP1_TRIPO_P2_PROFILE;
  return null;
}

export function reconcileCangyuan3DMode(modelId: string, mode: Cangyuan3DMode): Cangyuan3DMode {
  const profile = getCangyuan3DModelProfile(modelId);
  if (!profile || (profile.supportedModes as readonly Cangyuan3DMode[]).includes(mode)) return mode;
  return profile.defaultMode;
}

export function parseCangyuan3DOptions(value: unknown): Cangyuan3DOptions {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('三维 options 必须是对象');
  const input = value as Record<string, unknown>;
  const allowed = ['mode', 'imageUrl', 'multiviewImages', 'texture', 'pbr', 'textureSize', 'seed', 'meshSimplify', 'ssGuidanceStrength', 'ssSamplingSteps', 'slatGuidanceStrength', 'slatSamplingSteps', 'faceLimit', 'generateParts', 'geometryQuality', 'textureQuality', 'textureVersion', 'quad', 'negativePrompt', 'delight', 'compress', 'modelSeed', 'textureSeed', 'imageSeed', 'autoSize', 'exportUv', 'exportOrientation', 'enableImageAutofix', 'textureAlignment', 'orientation', 'symmetry'];
  const unknown = Object.keys(input).filter((key) => !allowed.includes(key));
  if (unknown.length) throw new Error(`未支持的三维参数：${unknown.join(', ')}`);
  if (input.mode !== undefined && input.mode !== 'text-to-3d' && input.mode !== 'image-to-3d' && input.mode !== 'multiview-to-3d') throw new Error('mode 必须是 text-to-3d、image-to-3d 或 multiview-to-3d');
  if (input.imageUrl !== undefined && (typeof input.imageUrl !== 'string' || !input.imageUrl.trim())) throw new Error('imageUrl 必须是非空公网图片地址');
  if (input.multiviewImages !== undefined) {
    if (typeof input.multiviewImages !== 'object' || input.multiviewImages === null || Array.isArray(input.multiviewImages)) throw new Error('multiviewImages 必须是视图对象');
    const views = input.multiviewImages as Record<string, unknown>;
    const unknownViews = Object.keys(views).filter((key) => !['front', 'back', 'left', 'right'].includes(key));
    if (unknownViews.length) throw new Error(`不支持的多视图方向：${unknownViews.join(', ')}`);
    if (Object.values(views).some((url) => typeof url !== 'string' || !url.trim())) throw new Error('每个多视图图片都必须是非空公网图片地址');
  }
  if (input.texture !== undefined && input.texture !== 'no' && input.texture !== 'standard' && input.texture !== 'HD' && typeof input.texture !== 'boolean') throw new Error('texture 必须是布尔值或 no、standard、HD');
  if (input.pbr !== undefined && typeof input.pbr !== 'boolean') throw new Error('pbr 必须是布尔值');
  if (input.generateParts !== undefined && typeof input.generateParts !== 'boolean') throw new Error('generateParts 必须是布尔值');
  if (input.quad !== undefined && typeof input.quad !== 'boolean') throw new Error('quad 必须是布尔值');
  if (input.faceLimit !== undefined && (typeof input.faceLimit !== 'number' || !Number.isInteger(input.faceLimit))) throw new Error('faceLimit 必须是整数');
  for (const key of ['geometryQuality', 'textureQuality', 'textureVersion', 'negativePrompt'] as const) {
    if (input[key] !== undefined && (typeof input[key] !== 'string' || !input[key].trim())) throw new Error(`${key} 必须是非空字符串`);
  }
  for (const key of ['delight', 'autoSize', 'exportUv', 'enableImageAutofix', 'symmetry'] as const) {
    if (input[key] !== undefined && typeof input[key] !== 'boolean') throw new Error(`${key} 必须是布尔值`);
  }
  if (input.compress !== undefined && input.compress !== 'geometry') throw new Error('compress 仅支持 geometry');
  for (const key of ['modelSeed', 'textureSeed', 'imageSeed'] as const) {
    if (input[key] !== undefined && (typeof input[key] !== 'number' || !Number.isSafeInteger(input[key]))) throw new Error(`${key} 必须是安全整数`);
  }
  if (input.exportOrientation !== undefined && !['+x', '-x', '+y', '-y'].includes(String(input.exportOrientation))) throw new Error('exportOrientation 不受支持');
  if (input.textureAlignment !== undefined && !['original_image', 'geometry'].includes(String(input.textureAlignment))) throw new Error('textureAlignment 不受支持');
  if (input.orientation !== undefined && !['default', 'align_image'].includes(String(input.orientation))) throw new Error('orientation 不受支持');
  if (input.textureSize !== undefined && (typeof input.textureSize !== 'string' || !input.textureSize.trim())) throw new Error('textureSize 必须是非空字符串');
  if (input.seed !== undefined && (typeof input.seed !== 'string' || !input.seed.trim())) throw new Error('seed 必须是非空字符串');
  if (input.meshSimplify !== undefined && (typeof input.meshSimplify !== 'number' || !Number.isFinite(input.meshSimplify) || input.meshSimplify < 0.9 || input.meshSimplify > 0.98)) throw new Error('meshSimplify 必须在 0.9–0.98 之间');
  for (const key of ['ssGuidanceStrength', 'slatGuidanceStrength'] as const) {
    if (input[key] !== undefined && (typeof input[key] !== 'number' || !Number.isFinite(input[key]) || input[key] < 0 || input[key] > 10)) throw new Error(`${key} 必须在 0–10 之间`);
  }
  for (const key of ['ssSamplingSteps', 'slatSamplingSteps'] as const) {
    if (input[key] !== undefined && (typeof input[key] !== 'number' || !Number.isInteger(input[key]) || input[key] < 1 || input[key] > 50)) throw new Error(`${key} 必须是 1–50 之间的整数`);
  }
  return Object.fromEntries(Object.entries(input).filter(([, item]) => item !== undefined)) as Cangyuan3DOptions;
}

export function validateCangyuan3DInput(modelId: string, value: { prompt?: string } & Cangyuan3DOptions) {
  const profile = getCangyuan3DModelProfile(modelId);
  if (!profile) throw new Error(`三维模型尚未接入：${modelId}`);
  if ('creatable' in profile && profile.creatable === false) throw new Error(`${profile.modelId} 已停止新建任务`);
  if (value.prompt !== undefined && typeof value.prompt !== 'string') throw new Error('物体描述必须是字符串');
  const prompt = (value.prompt || '').trim();
  const { prompt: _prompt, ...rawOptions } = value;
  const options = parseCangyuan3DOptions(rawOptions);
  const mode = options.mode || profile.defaultMode;
  if (!(profile.supportedModes as readonly Cangyuan3DMode[]).includes(mode)) throw new Error(`${profile.modelId} 不支持 ${mode}`);
  if (mode === 'text-to-3d' && !prompt) throw new Error(`${profile.modelId} 文生模式必须提供物体描述`);

  if (mode === 'image-to-3d') {
    if (!options.imageUrl) throw new Error(`${profile.modelId} 图生模式必须提供公网图片地址`);
    if (options.multiviewImages !== undefined) throw new Error('单图模式不能同时提供多视图图片');
    options.imageUrl = validatePublicCangyuanImageUrl(options.imageUrl);
  } else if (mode === 'multiview-to-3d') {
    if (options.imageUrl !== undefined) throw new Error('多视图模式不能同时提供单张 imageUrl');
    const views = options.multiviewImages || {};
    const entries = Object.entries(views);
    if (!views.front || entries.length < 2) throw new Error('多视图模式至少需要 2 张图片，并且必须包含正面 front');
    options.multiviewImages = Object.fromEntries(entries.map(([view, url]) => [view, validatePublicCangyuanImageUrl(url || '')])) as Cangyuan3DOptions['multiviewImages'];
  } else if (options.imageUrl !== undefined || options.multiviewImages !== undefined) {
    throw new Error('文生模式不能同时提交参考图片');
  }
  if (mode !== 'text-to-3d' && options.negativePrompt !== undefined) throw new Error('negativePrompt 仅适用于文生模式');
  if (options.negativePrompt && options.negativePrompt.length > (modelId.startsWith('tp1-') ? 2_000 : 255)) {
    throw new Error(`negativePrompt 最多 ${modelId.startsWith('tp1-') ? 2_000 : 255} 个字符`);
  }
  if (mode === 'text-to-3d' && prompt.length > (modelId.startsWith('tp1-') ? 2_000 : 1_024)) {
    throw new Error(`prompt 最多 ${modelId.startsWith('tp1-') ? 2_000 : 1_024} 个字符`);
  }

  if (profile.modelId === 'tripo3d') {
    if (!prompt) throw new Error('Tripo3D 必须提供物体描述');
    if (options.textureSize !== undefined || options.seed !== undefined || options.meshSimplify !== undefined
      || options.ssGuidanceStrength !== undefined || options.ssSamplingSteps !== undefined
      || options.slatGuidanceStrength !== undefined || options.slatSamplingSteps !== undefined
      || options.faceLimit !== undefined || options.generateParts !== undefined || options.geometryQuality !== undefined
      || options.textureQuality !== undefined || options.textureVersion !== undefined || options.quad !== undefined) {
      throw new Error('Tripo3D 不支持所提供的专属参数');
    }
    if (typeof options.texture === 'boolean') throw new Error('Tripo3D texture 必须是 no、standard 或 HD');
  } else if (profile.family === 'trellis') {
    if (options.seed !== undefined) options.seed = options.seed.trim();
    if (options.texture !== undefined || options.pbr !== undefined || options.faceLimit !== undefined || options.generateParts !== undefined
      || options.geometryQuality !== undefined || options.textureQuality !== undefined || options.textureVersion !== undefined || options.quad !== undefined) {
      throw new Error('Trellis 不支持所提供的 Tripo 专属参数');
    }
  } else {
    const modelId = profile.modelId;
    const tp1 = modelId.startsWith('tp1-');
    const isV31 = modelId === CANGYUAN_TRIPO3D_V31_PUBLIC_MODEL || modelId === 'tp1-tripo3d-v3.1';
    const isP2 = modelId === CANGYUAN_TRIPO3D_P2_PUBLIC_MODEL || modelId === 'tp1-tripo3d-p2';
    if (options.textureSize !== undefined || options.seed !== undefined || options.meshSimplify !== undefined
      || options.ssGuidanceStrength !== undefined || options.ssSamplingSteps !== undefined
      || options.slatGuidanceStrength !== undefined || options.slatSamplingSteps !== undefined) {
      throw new Error(`${profile.modelId} 不支持 Trellis 专属参数`);
    }
    if (options.geometryQuality !== undefined && !isV31) {
      throw new Error(`${profile.modelId} 不支持 geometryQuality`);
    }
    if (options.texture !== undefined && typeof options.texture !== 'boolean') throw new Error(`${profile.modelId} 的 texture 必须是布尔值`);
    if (tp1 && options.texture === undefined) throw new Error(`${modelId} 必须显式设置 texture`);
    if (tp1 && options.texture === false && (options.pbr !== undefined || options.textureQuality !== undefined || options.delight !== undefined)) {
      throw new Error(`${modelId} texture=false 时不支持 pbr、textureQuality 或 delight`);
    }
    if (options.generateParts !== undefined && !profile.supportsGenerateParts) throw new Error(`${profile.modelId} 不支持 generateParts`);
    if (options.quad !== undefined && !profile.supportsQuad) throw new Error(`${profile.modelId} 不支持 quad`);
    if (tp1 && options.symmetry !== undefined && modelId !== 'tp1-tripo3d-p2') throw new Error(`${modelId} 不支持 symmetry`);
    if (!tp1 && options.symmetry !== undefined) throw new Error(`${modelId} 不支持 symmetry`);
    if (tp1 && !isV31 && options.negativePrompt !== undefined) throw new Error(`${modelId} 不支持 negativePrompt`);
    if (tp1 && (options.textureVersion !== undefined || options.modelSeed !== undefined || options.textureSeed !== undefined
      || options.imageSeed !== undefined || options.autoSize !== undefined || options.exportUv !== undefined
      || options.exportOrientation !== undefined || options.enableImageAutofix !== undefined
      || options.textureAlignment !== undefined || options.orientation !== undefined || options.compress !== undefined
      || options.generateParts !== undefined)) throw new Error(`${modelId} 不支持所提供的生成参数`);
    if (!tp1 && options.symmetry !== undefined) throw new Error(`${modelId} 不支持 symmetry`);
    if (!isV31 && options.geometryQuality !== undefined) throw new Error(`${modelId} 不支持 geometryQuality`);
    if ((!isV31 || tp1) && options.compress !== undefined) throw new Error(`${modelId} 不支持 compress`);
    if (!tp1 && options.textureQuality === 'fast' && options.textureVersion !== 'v3.5-20260815') {
      throw new Error('textureQuality=fast 时必须设置 textureVersion=v3.5-20260815');
    }
    const faceLimitMinimum = tp1 ? 500 : profile.faceLimitRange[0];
    const faceLimitMaximum = profile.modelId === CANGYUAN_TRIPO3D_V31_PUBLIC_MODEL
      ? options.quad === true ? 150_000 : options.geometryQuality === 'detailed' ? 2_000_000 : 1_500_000
      : modelId === 'tp1-tripo3d-v3.1'
        ? options.quad === true ? 50_000 : options.geometryQuality === 'detailed' ? 2_000_000 : 1_000_000
        : isP2 && options.quad === true ? 25_000 : profile.faceLimitRange[1];
    if (!tp1 && isP2 && options.quad === true && options.faceLimit !== undefined && options.faceLimit > faceLimitMaximum) throw new Error('P2 quad 模式下 faceLimit 不能超过 25000');
    if (options.faceLimit !== undefined && (options.faceLimit < faceLimitMinimum || options.faceLimit > faceLimitMaximum)) {
      throw new Error(`faceLimit 必须是 ${faceLimitMinimum}–${faceLimitMaximum} 之间的整数`);
    }
    if (options.imageSeed !== undefined && mode !== 'text-to-3d') throw new Error('imageSeed 仅适用于文生模式');
    if (options.enableImageAutofix !== undefined && mode !== 'image-to-3d') throw new Error('enableImageAutofix 仅适用于图生模式');
    if (options.textureAlignment !== undefined || options.orientation !== undefined) {
      if (mode === 'text-to-3d') throw new Error('textureAlignment 和 orientation 仅适用于图生或多视图模式');
      if (options.orientation !== undefined && options.texture === false) throw new Error('texture=false 时 orientation 不生效');
    }
    if (options.generateParts === true && (options.texture !== false || options.pbr !== false)) {
      throw new Error('generateParts=true 时 texture 和 pbr 都必须显式设为 false');
    }
  }

  return { prompt, ...options };
}

export type CangyuanMediaCreateInput =
  | { kind: 'music'; modelId: string; prompt?: string; options?: CangyuanMusicOptions }
  | { kind: '3d'; modelId: string; prompt?: string; options?: Cangyuan3DOptions };

export type CangyuanMediaTaskInput =
  | ({ prompt?: string } & CangyuanMusicOptions)
  | ({ prompt?: string } & Cangyuan3DOptions);

export type CangyuanMediaOutput = {
  url?: string;
  text?: string;
  artifactType?: 'audio' | 'midi' | 'wav' | 'stem' | 'text' | 'file' | 'glb' | 'fbx';
  name?: string;
  jobId?: string;
  audioId?: string;
  title?: string;
  duration?: number;
};

type CangyuanMediaTaskBase = {
  id: string;
  providerId: string;
  providerTaskId?: string;
  providerModel: string;
  modelId: string;
  modelName: string;
  status: CangyuanMediaTaskStatus;
  outputs: CangyuanMediaOutput[];
  providerStatus?: string;
  error?: string;
  submissionUncertain?: boolean;
  idempotencyKey: string;
  createdAt: string;
  startedAt?: string;
  completedAt?: string;
  pollCount: number;
  nextPollAt?: number;
};

export type CangyuanMediaTask =
  | (CangyuanMediaTaskBase & { kind: 'music'; input: { prompt?: string } & CangyuanMusicOptions })
  | (CangyuanMediaTaskBase & { kind: '3d'; input: { prompt?: string } & Cangyuan3DOptions });

function validatePublicCangyuanImageUrl(value: string) {
  const url = String(value || '').trim();
  if (!isPublicHttpUrl(url)) throw new Error('三维参考图必须是公网图片地址；本地文件、Base64 和站内文件编号不可用');
  return url;
}

function isPublicHttpUrl(value: string) {
  try {
    const parsed = new URL(value);
    if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname || parsed.username || parsed.password) return false;
    return !isLocalOrPrivateHost(parsed.hostname);
  } catch {
    return false;
  }
}

export { isPublicHttpUrl as isPublicCangyuanMediaUrl };

function isLocalOrPrivateHost(hostname: string) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return true;
  if (host.includes(':')) return host === '::' || host === '::1' || /^(?:fc|fd|fe[89ab])/.test(host) || /^::ffff:(?:0:)?(?:10\.|127\.|169\.254\.|192\.168\.)/.test(host);
  const octets = host.split('.').map(Number);
  if (octets.length !== 4 || octets.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false;
  const [first, second] = octets;
  return first === 0 || first === 10 || first === 127 || (first === 169 && second === 254)
    || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168)
    || (first === 100 && second >= 64 && second <= 127) || first >= 224;
}
