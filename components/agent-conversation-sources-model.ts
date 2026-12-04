import type { ChatFile, ChatHistoryMessage } from '@/lib/client-history';

type Source = { id: string; messageId: string; title: string; detail?: string; file?: ChatFile };

export function agentConversationSources(messages: readonly ChatHistoryMessage[]) {
  const attachments: Source[] = [];
  const deliveries: Source[] = [];
  const searches: Source[] = [];
  for (const message of [...messages].reverse()) {
    if (message.queued) continue;
    const attachmentIds = new Set<string>();
    for (const file of message.files || []) {
      attachmentIds.add(file.id);
      (message.role === 'user' ? attachments : deliveries).push({
        id: `${message.id}:file:${file.id}`, messageId: message.id, title: file.name, file,
      });
    }
    for (const reference of message.references || []) {
      if (attachmentIds.has(reference.id)) continue;
      attachments.push({ id: `${message.id}:ref:${reference.id}`, messageId: message.id, title: reference.name });
    }
    if (message.role === 'assistant' && message.webSearch) {
      searches.push({
        id: `${message.id}:search`, messageId: message.id, title: message.webSearch.query || '联网检索',
        detail: `${message.webSearch.source === 'native' ? '模型原生联网' : '外部搜索'} · ${message.webSearch.resultCount} 条结果`,
      });
    }
  }
  return { attachments, deliveries, searches };
}
