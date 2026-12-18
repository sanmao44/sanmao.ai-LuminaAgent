export const CANGYUAN_MINIMAX_AUDIO_ISOLATION_MODEL = 'minimax-audio-voice-isolator';

export type AudioIsolationRequest = {
  modelId: string;
  audioUrl: string;
  source?: 'workspace' | 'agent' | 'canvas';
};

export type AudioIsolationProviderResult = {
  data: Uint8Array;
  contentType: string;
  modelId: string;
  modelName: string;
  durationSeconds?: number;
  billingMinutes?: number;
};

export type AudioIsolationResult = AudioIsolationProviderResult & {
  storageUrl?: string;
  storageError?: string;
  historyError?: string;
};

export type AudioIsolationProviderPort = {
  isolate(input: AudioIsolationRequest, signal?: AbortSignal): Promise<AudioIsolationProviderResult>;
};

export type AudioIsolationPersistencePort = {
  persist(data: Uint8Array, contentType: string): Promise<{ url: string }>;
};
