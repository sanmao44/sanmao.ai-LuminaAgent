import type { PublicState, RegistryModel } from '@/lib/types';
import { filterModelsByActiveProviders } from '@/lib/provider-availability';
import { isCangyuanProvider } from '@/lib/cangyuan-provider';
import { CANGYUAN_MINIMAX_AUDIO_ISOLATION_MODEL } from '@/packages/contracts/audio-isolation';
import { parseCangyuanRoutedModelName } from '@/packages/contracts/cangyuan-model-routing';

function openAiCompatibleModels(state: PublicState | null, capability: RegistryModel['capabilities'][number]) {
  if (!state) return [];
  const providers = state.providers.filter((provider) => provider.type === 'openai-compatible');
  return filterModelsByActiveProviders(state.models, providers, { capability });
}

function creativeTaskModels(state: PublicState | null, capability: 'music-generate' | '3d-generate') {
  if (!state) return [];
  const providers = state.providers.filter((provider) =>
    provider.type === 'openai-compatible' && provider.creativeTaskProtocol === 'cangyuan-creative-v1');
  return filterModelsByActiveProviders(state.models, providers, { capability });
}

export function supportedSpeechModels(state: PublicState | null) {
  return openAiCompatibleModels(state, 'speech');
}

export function supportedMiniMaxAudioIsolationModels(state: PublicState | null) {
  if (!state) return [];
  const providers = state.providers.filter((provider) =>
    provider.type === 'openai-compatible' && isCangyuanProvider(provider));
  return filterModelsByActiveProviders(state.models, providers, { capability: 'audio-isolation' }).filter((model) => {
    const rawId = String(model.rawId || '').split(':').at(-1)?.split('/').at(-1) || '';
    return parseCangyuanRoutedModelName(rawId).publicModel.toLowerCase() === CANGYUAN_MINIMAX_AUDIO_ISOLATION_MODEL;
  });
}

export function supportedTranscriptionModels(state: PublicState | null) {
  return openAiCompatibleModels(state, 'transcription').filter((model) => {
    const provider = state?.providers.find((item) => item.id === model.providerId);
    return provider?.apiKeyConfigured !== false;
  });
}

export function supportedMusicModels(state: PublicState | null) {
  return creativeTaskModels(state, 'music-generate');
}

export function supportedThreeDModels(state: PublicState | null) {
  return creativeTaskModels(state, '3d-generate');
}

