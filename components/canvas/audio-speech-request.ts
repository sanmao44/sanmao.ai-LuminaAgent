import {
  getSpeechModelAdvancedOptions,
  getSpeechModelProfile,
  getSpeechModelResponseFormats,
  getSpeechModelSpeedRange,
  isSeedAudioModel,
  speechPublicModelId,
  type SpeechAdvancedOptions,
  type SpeechOutputFormat,
} from '@/packages/contracts/audio-synthesis';

export type CanvasSpeechRequestOptions = {
  text: string;
  voice: string;
  modelId: string;
  profileModelId?: string;
  providerKey?: string;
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
  dialogue?: readonly { text: string; voice: string }[];
  aigcWatermark?: boolean;
  bitrate?: '32000' | '64000' | '128000' | '256000';
  channel?: '1' | '2';
  effectIntensity?: number;
  effectPitch?: number;
  effectTimbre?: number;
  effects?: SpeechAdvancedOptions['effects'];
  timberWeights?: SpeechAdvancedOptions['timberWeights'];
  scenario?: SpeechAdvancedOptions['scenario'];
  imageUrls?: SpeechAdvancedOptions['imageUrls'];
  audioUrls?: SpeechAdvancedOptions['audioUrls'];
  videoUrls?: SpeechAdvancedOptions['videoUrls'];
  latexRead?: boolean;
  pitch?: number;
  pronunciationTone?: string;
  sampleRate?: '8000' | '16000' | '22050' | '24000' | '32000' | '44100';
  soundEffects?: 'spacious_echo' | 'auditorium_echo' | 'lofi_telephone' | 'robotic';
  textNormalizationMode?: 'basic' | 'quality';
  volume?: number;
  preview?: boolean;
  projectId?: string;
  canvasId?: string;
  nodeId: string;
};

export function buildCanvasSpeechRequest(input: CanvasSpeechRequestOptions) {
  const profile = getSpeechModelProfile(input.profileModelId || speechPublicModelId(input.modelId), input.providerKey);
  const formats = profile ? getSpeechModelResponseFormats(profile.publicModel, input.engine, input.providerKey) : undefined;
  const speedRange = profile ? getSpeechModelSpeedRange(profile.publicModel, input.engine, input.providerKey) : undefined;
  const advancedOptions = getSpeechModelAdvancedOptions(profile?.publicModel || '', input, input.providerKey);
  return {
    text: input.text,
    ...(input.voice.trim() && !input.voiceId?.trim() && !(profile?.supportsDialogue || profile?.requiresVoiceId) && !isSeedAudioModel(profile?.publicModel || '') ? { voice: input.voice.trim() } : {}),
    ...(input.modelId && input.modelId !== 'auto' ? { modelId: input.modelId } : {}),
    ...(input.format && (!formats || formats.includes(input.format)) ? { format: input.format } : {}),
    ...(input.speed !== undefined && (!profile || speedRange) ? { speed: input.speed } : {}),
    ...advancedOptions,
    ...(input.preview ? { preview: true } : {}),
    source: 'canvas' as const,
    ...(input.projectId ? { projectId: input.projectId } : {}),
    ...(input.canvasId ? { canvasId: input.canvasId } : {}),
    nodeId: input.nodeId,
  };
}
