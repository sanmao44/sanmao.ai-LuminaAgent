import { createCangyuanToolsApplication, CangyuanToolsInputError } from './cangyuan-tools-application';
import { getProviderWithKey } from '@/lib/store';
import { isCangyuanProvider } from '@/lib/cangyuan-provider';
import { recognizeCangyuanDocument } from '@/lib/cangyuan-tools';

export const cangyuanToolsApplication = createCangyuanToolsApplication({
  async recognizeDocument(input, signal) {
    const provider = await getProviderWithKey(input.providerId);
    if (!provider || !isCangyuanProvider(provider) || provider.type !== 'openai-compatible') {
      throw new CangyuanToolsInputError('沧元算力连接不存在或当前连接不支持 DeepSeek Tools。');
    }
    return recognizeCangyuanDocument(provider, { file: input.file, purpose: input.purpose }, signal);
  },
});
