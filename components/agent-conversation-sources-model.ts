import type { ChatFile, ChatHistoryMessage } from '@/lib/client-history';
import { agentSearchSourceLinks, type AgentSearchSourceLink } from '@/packages/contracts/agent-search';

type Source = { id: string; messageId: string; title: string; detail?: string; file?: ChatFile; previewUrl?: string; links?: AgentSearchSourceLink[] };

function imagePreviewUrl(file: ChatFile | undefined) {
  if (!file || !String(file.mimeType || '').toLowerCase().startsWith('image/')) return undefined;
  if (file.downloadUrl) return file.downloadUrl;
  if (file.artifactId) return `/api/artifacts/${encodeURIComponent(file.artifactId)}`;
  return typeof file.content === 'string' && /^data:image\//i.test(file.content) ? file.content : undefined;
}

function referencePreviewUrl(reference: NonNullable<ChatHistoryMessage['references']>[number]) {
  const url = reference.dataUrl || reference.url || '';
  const isImage = reference.kind === 'image'
    || String(reference.mimeType || '').toLowerCase().startsWith('image/')
    || /^data:image\//i.test(url)
    || /\.(?:avif|bmp|gif|jpe?g|png|svg|webp)(?:[?#]|$)/i.test(url);
  return isImage && url ? url : undefined;
}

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
        id: `${message.id}:file:${file.id}`, messageId: message.id, title: file.name, file, previewUrl: imagePreviewUrl(file),
      });
    }
    for (const reference of message.references || []) {
      if (attachmentIds.has(reference.id)) continue;
      attachments.push({ id: `${message.id}:ref:${reference.id}`, messageId: message.id, title: reference.name, previewUrl: referencePreviewUrl(reference) });
    }
    const search = message.webSearch;
    if (message.role === 'assistant' && search && search.resultCount > 0) {
      const links = agentSearchSourceLinks(search.sourceLinks);
      searches.push({
        id: `${message.id}:search`, messageId: message.id, title: search.query || '联网检索',
        detail: `${search.source === 'native' ? '模型原生联网' : '外部搜索'} · 返回 ${search.resultCount} 条结果${links.length ? '' : '，无网页链接记录'}`,
        links,
      });
    }
  }
  return { attachments, deliveries, searches };
}
