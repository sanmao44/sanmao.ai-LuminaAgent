"use client";

import { useId, useRef, useState, type ComponentType } from 'react';
import type { ChatFile, ChatHistoryMessage } from '@/lib/client-history';
import { isPreviewableChatFile, formatFileSize } from '@/lib/chat-file-preview';
import { agentConversationSources } from './agent-conversation-sources-model';

type Props = {
  messages: readonly ChatHistoryMessage[];
  Icon: ComponentType<{ name: string; size?: number }>;
  onJump: (messageId: string) => void;
  onPreview: (file: ChatFile) => void;
  onDownload: (file: ChatFile) => void;
};

export default function AgentConversationSources({ messages, Icon, onJump, onPreview, onDownload }: Props) {
  const drawer = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const id = useId();
  if (!messages.length) return null;
  const { attachments, deliveries, searches } = agentConversationSources(open ? messages : []);
  const groups = [
    { title: '附件与参考素材', items: attachments, icon: 'file', delivery: false },
    { title: '交付文件', items: deliveries, icon: 'folder', delivery: true },
    { title: '联网记录', items: searches, icon: 'logs', delivery: false },
  ];
  return (
    <>
      <button type="button" className="ui-control agent-sources-trigger" aria-haspopup="dialog" aria-controls={id}
        aria-label="查看会话来源" title="查看会话来源" onClick={() => { drawer.current?.showModal(); setOpen(true); }}>
        <Icon name="folder" size={16} /><span>来源</span>
      </button>
      <dialog ref={drawer} id={id} className="agent-sources-drawer" aria-labelledby={`${id}-title`}
        onClose={() => setOpen(false)} onClick={(event) => { if (event.target === event.currentTarget) drawer.current?.close(); }}>
        <div className="agent-sources-panel">
          <header>
            <h2 id={`${id}-title`}>会话来源</h2>
            <button type="button" className="ui-control ui-control--icon" aria-label="关闭会话来源" title="关闭会话来源"
              onClick={() => drawer.current?.close()}><Icon name="close" size={17} /></button>
          </header>
          <div className="agent-sources-body">
            {!groups.some(({ items }) => items.length) && <p>当前会话没有附件、交付文件或联网记录。</p>}
            {groups.map(({ title, items, icon, delivery }) => items.length ? (
              <section key={title} aria-label={title}>
                <h3>{title}<span>{items.length}</span></h3>
                <ul>
                  {items.map((item) => {
                    const file = item.file;
                    const detail = item.detail || (file?.size ? formatFileSize(file.size) : '');
                    return (
                      <li key={item.id}>
                        <button type="button" className="agent-source-row" title={`定位消息：${item.title}`}
                          onClick={() => { drawer.current?.close(); onJump(item.messageId); }}>
                          <Icon name={icon} size={16} />
                          <span><strong>{item.title}</strong>{detail && <small>{detail}</small>}</span>
                        </button>
                        {delivery && file && isPreviewableChatFile(file) && (
                          <button type="button" className="ui-control ui-control--icon" aria-label={`预览 ${file.name}`} title="预览"
                            onClick={() => { drawer.current?.close(); onPreview(file); }}><Icon name="preview" size={16} /></button>
                        )}
                        {delivery && file && (file.downloadUrl || file.artifactId || typeof file.content === 'string') && (
                          <button type="button" className="ui-control ui-control--icon" aria-label={`下载 ${file.name}`} title="下载"
                            onClick={() => onDownload(file)}><Icon name="download" size={16} /></button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ) : null)}
          </div>
        </div>
      </dialog>
    </>
  );
}
