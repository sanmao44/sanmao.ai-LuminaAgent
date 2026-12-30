import { isInternalIntentModel } from '@/lib/intent-classifier';
import { activeProviderIds } from '@/lib/provider-availability';
import { providerConfigRepository } from '@/lib/repositories/provider-config-repository';
import { patchSettings } from '@/lib/store';
import { AGENT_CONNECT_MODEL_KINDS, type AgentConnectModelKind, type AgentConnectModelQuery, type AgentConnectModelSettings, type AgentConnectModels } from '@/packages/contracts/agent-connect';
import { connectSearch } from './agent-connect-search';

export async function readConnectModels(): Promise<AgentConnectModelSettings> {
  const { providers, models, settings } = await providerConfigRepository.getPublicState();
  const enabled = activeProviderIds(providers);
  const options = models.flatMap(({ id, displayName, providerName, providerId, kind, capabilities, rawId, enabled: active, published }) => {
    if (!active || !published || !enabled.has(providerId)) return [];
    if (kind === 'chat' && !isInternalIntentModel({ rawId })
      || kind === 'image' && (capabilities.includes('generate') || capabilities.includes('edit'))
      || kind === 'video' && capabilities.some(value => value.startsWith('video-'))
      || kind === 'audio' && capabilities.includes('speech')) {
      return [{ id, displayName, kind, providerName, capabilities }];
    }
    return [];
  });
  return { options, selection: settings.agentConnectModels ?? { chat: 'auto', image: 'auto', video: 'auto', audio: 'auto' } };
}

export async function saveConnectModels(selection: AgentConnectModels) {
  const { options } = await readConnectModels();
  for (const kind of AGENT_CONNECT_MODEL_KINDS) {
    const id = selection[kind];
    if (id !== 'off' && id !== 'auto' && !options.some(item => item.kind === kind && item.id === id)) return false;
  }
  await patchSettings({ agentConnectModels: selection });
  return true;
}

/** A pinned model is a constraint, never a preference. A missing pin must not become 'auto'. */
export async function resolveConnectModel(kind: AgentConnectModelKind, requested?: string): Promise<{ error: string } | { id: string; exact: boolean }> {
  const { options, selection } = await readConnectModels();
  const pin = selection[kind];
  if (pin === 'off') return { error: '用户已在「智能体接入」关闭此类模型。' } as const;
  const id = requested && requested !== 'auto' ? requested : pin;
  if (pin !== 'auto' && id !== pin) return { error: '用户已指定其他模型，请省略 modelId 使用用户的选择。' } as const;
  if (id !== 'auto' && !options.some(item => item.kind === kind && item.id === id)) {
    return { error: '指定模型不可用或类型不匹配，请在「智能体接入」重新选择。未改用其他模型。' } as const;
  }
  return { id, exact: id !== 'auto' } as const;
}

/** Report policy without exposing the model catalog or provider names before pairing. */
export async function connectModelPolicy() {
  const { options, selection } = await readConnectModels();
  return Object.fromEntries(AGENT_CONNECT_MODEL_KINDS.map(kind => {
    const id = selection[kind];
    if (id === 'off') return [kind, 'off'];
    const available = options.some(item => item.kind === kind && (id === 'auto' || item.id === id));
    return [kind, available ? (id === 'auto' ? 'auto' : 'pinned') : 'unavailable'];
  }));
}

export async function visibleConnectModels(mediaModels: boolean, chat: boolean, filter: AgentConnectModelQuery = {}) {
  const { options, selection } = await readConnectModels();
  const rank = connectSearch(filter.query);
  const capability = filter.capability?.toLowerCase();
  const matches = options.flatMap(({ kind, id, displayName, capabilities }) => {
    if (!(kind === 'chat' ? chat : mediaModels) || (filter.kind && filter.kind !== kind)) return [];
    const pin = selection[kind];
    if (pin === 'off' || (pin !== 'auto' && pin !== id) || (capability && !capabilities.includes(capability))) return [];
    const score = rank(id, displayName, capabilities.join(' '));
    return score < 0 ? [] : [{ score, model: { id, kind, displayName, capabilities, pinned: pin === id } }];
  }).sort((a, b) => b.score - a.score);
  const offset = filter.offset ?? 0;
  // Keep the original unfiltered call complete. Only targeted searches default to a page.
  const limit = filter.limit ?? (filter.kind || filter.query || capability || offset ? 20 : matches.length);
  const models = matches.slice(offset, offset + limit).map(item => item.model);
  const next = offset + models.length;
  return { models, total: matches.length, nextOffset: next < matches.length ? next : null };
}
