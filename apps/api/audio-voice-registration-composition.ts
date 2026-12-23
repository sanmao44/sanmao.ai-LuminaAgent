import type { SpeechVoiceListInput, SpeechVoicePreviewInput, SpeechVoiceRegistryPort, SpeechVoiceRegistrationInput } from '@/packages/contracts/audio-voice-registration';
import { listSpeechVoices, previewSpeechVoice, registerSpeechVoice, SpeechVoiceProviderError, SpeechVoiceRegistrationUnavailableError } from './audio-voice-registration-application';
import { isCangyuanProvider } from '@/lib/cangyuan-provider';
import { parseCangyuanRoutedModelName } from '@/packages/contracts/cangyuan-model-routing';
import { getRuntimeModelCandidates } from '@/lib/store';
import { CangyuanSpeechVoiceError, listCangyuanSpeechVoices, previewCangyuanSpeechVoice, registerCangyuanSpeechVoice } from '@/lib/clone/voice-registration';

const REGISTRATION_TARGET_MODELS: Readonly<Record<SpeechVoiceRegistrationInput['registrationModel'], readonly string[]>> = Object.freeze({
  'voice-clone-tts': Object.freeze(['voice-clone-tts']),
  'elevenlabs-voice-clone': Object.freeze(['elevenlabs-voice-clone']),
  'elevenlabs-voice-changer': Object.freeze(['elevenlabs-voice-changer']),
  'minimax-voice-clone': Object.freeze(['minimax-speech-2.8-hd', 'minimax-speech-2.8-turbo']),
  'minimax-audio-voice-clone': Object.freeze(['minimax-audio-speech-2.8-hd', 'minimax-audio-speech-2.8-turbo']),
  'minimax-speech-2.8-hd-clone': Object.freeze(['minimax-speech-2.8-hd-tts']),
  'minimax-speech-2.8-turbo-clone': Object.freeze(['minimax-speech-2.8-turbo-tts']),
});

async function runtimeFor(input: SpeechVoiceRegistrationInput | SpeechVoiceListInput | SpeechVoicePreviewInput) {
  const candidates = await getRuntimeModelCandidates(input.modelId, 'audio');
  const runtime = candidates.find((candidate) => candidate.model.id === input.modelId) || null;
  const rawModelValue = runtime?.model.rawId.toLowerCase().split('/').at(-1)?.split(':').at(-1) || '';
  const rawModel = parseCangyuanRoutedModelName(rawModelValue).publicModel;
  const isVoiceChanger = input.registrationModel === 'elevenlabs-voice-changer';
  const supportsRegistration = isVoiceChanger
    ? runtime?.model.capabilities.some((capability) => capability === 'voice-conversion' || capability === 'music-generate')
    : runtime?.model.capabilities.includes('speech');
  if (!runtime || runtime.model.id !== input.modelId || !supportsRegistration
    || !isCangyuanProvider(runtime.provider) || !rawModel
    || !REGISTRATION_TARGET_MODELS[input.registrationModel].includes(rawModel)) {
    throw new SpeechVoiceRegistrationUnavailableError('所选配音模型与声音克隆型号不匹配，或该服务商未提供声音克隆登记。');
  }
  return runtime;
}

const speechVoiceRegistryPort: SpeechVoiceRegistryPort = {
  async register(input, signal) {
    const runtime = await runtimeFor(input);
    try {
      return await registerCangyuanSpeechVoice(runtime, input, signal);
    } catch (error) {
      if (error instanceof CangyuanSpeechVoiceError) throw new SpeechVoiceProviderError(error.message, error.resultUnconfirmed);
      throw error;
    }
  },
  async list(input, signal) {
    const runtime = await runtimeFor(input);
    try {
      return await listCangyuanSpeechVoices(runtime, input, signal);
    } catch (error) {
      if (error instanceof CangyuanSpeechVoiceError) throw new SpeechVoiceProviderError(error.message, error.resultUnconfirmed);
      throw error;
    }
  },
  async preview(input, signal) {
    const runtime = await runtimeFor(input);
    try {
      return await previewCangyuanSpeechVoice(runtime, input.previewUrl, signal);
    } catch (error) {
      if (error instanceof CangyuanSpeechVoiceError) throw new SpeechVoiceProviderError(error.message, error.resultUnconfirmed);
      throw error;
    }
  },
};

export function registerConfiguredSpeechVoice(input: unknown, signal?: AbortSignal) {
  return registerSpeechVoice(input, speechVoiceRegistryPort, signal);
}

export function listConfiguredSpeechVoices(input: unknown, signal?: AbortSignal) {
  return listSpeechVoices(input, speechVoiceRegistryPort, signal);
}

export function previewConfiguredSpeechVoice(input: unknown, signal?: AbortSignal) {
  return previewSpeechVoice(input, speechVoiceRegistryPort, signal);
}
