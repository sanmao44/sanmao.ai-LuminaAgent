import { CANGYUAN_MINIMAX_AUDIO_ISOLATION_MODEL, type AudioIsolationPersistencePort, type AudioIsolationProviderPort } from '@/packages/contracts/audio-isolation';
import { isCangyuanProvider } from '@/lib/cangyuan-provider';
import { getRuntimeModelCandidates, getPublicState } from '@/lib/store';
import { parseCangyuanRoutedModelName } from '@/packages/contracts/cangyuan-model-routing';
import { isolateCangyuanAudio } from '@/lib/cangyuan-audio-isolation-provider';
import { persistAudioBuffer } from '@/lib/audio-storage';
import { finishGenerationLog, startGenerationLog } from '@/lib/generation-log';
import { AudioIsolationUnavailableError, isolateAudio } from './audio-isolation-application';

const provider: AudioIsolationProviderPort = {
  async isolate(input, signal) {
    const candidates = await getRuntimeModelCandidates(input.modelId, 'audio');
    const runtime = candidates.find((candidate) => candidate.model.id === input.modelId
      && candidate.model.capabilities.includes('audio-isolation'));
    if (!runtime || runtime.provider.type !== 'openai-compatible' || !isCangyuanProvider(runtime.provider)) {
      throw new AudioIsolationUnavailableError('所选型号当前不可用，或不支持沧元人声提取接口。');
    }
    const rawModel = parseCangyuanRoutedModelName(runtime.model.rawId.split(':').at(-1)?.split('/').at(-1) || '').publicModel.toLowerCase();
    if (rawModel !== CANGYUAN_MINIMAX_AUDIO_ISOLATION_MODEL) {
      throw new AudioIsolationUnavailableError('当前仅接入了 MiniMax Audio 人声提取。');
    }
    return isolateCangyuanAudio(runtime, input, signal);
  },
};

const persistence: AudioIsolationPersistencePort = {
  async persist(data, contentType) {
    const state = await getPublicState();
    const stored = await persistAudioBuffer(Buffer.from(data), contentType, state.settings.audioStoragePath);
    return { url: stored.url };
  },
};

export function isolateAudioWithSelectedModel(input: unknown, signal?: AbortSignal) {
  return isolateAudio(input, {
    provider,
    persistence,
    startLog: (log) => startGenerationLog(log),
    finishLog: (id, patch) => finishGenerationLog(id, patch),
  }, signal);
}
