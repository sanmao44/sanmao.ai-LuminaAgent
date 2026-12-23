'use client';

import { useState, type ComponentProps } from 'react';
import AgentModelKindSwitch, { type AgentModelKind } from '@/components/AgentModelKindSwitch';
import ModelPicker from '@/components/ModelPicker';

type PickerProps = ComponentProps<typeof ModelPicker>;
type ModelChoice = Pick<PickerProps, 'models' | 'value' | 'onChange' | 'defaultModelId' | 'automaticHint'>;
type Props = Pick<PickerProps, 'health' | 'defaultProviderId' | 'defaultProviderName'> & {
  chat: ModelChoice;
  image: ModelChoice & { capability: 'generate' | 'edit' };
};

/** Switches the model being configured, not the Agent's task mode. */
export default function AgentComposerModelPicker({ chat, image, ...defaults }: Props) {
  const [kind, setKind] = useState<AgentModelKind>('chat');
  const isChat = kind === 'chat';

  return (
    <div className="composer-main-model">
      <AgentModelKindSwitch value={kind} onChange={setKind} />
      <ModelPicker
        {...defaults}
        {...(isChat ? chat : image)}
        capability={isChat ? 'chat' : image.capability}
        placeholder={isChat ? '选择对话模型' : '选择图像模型'}
        className="model-dropdown compact"
      />
    </div>
  );
}
