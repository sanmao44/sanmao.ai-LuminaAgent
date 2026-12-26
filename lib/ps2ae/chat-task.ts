import type { ChatHistoryMessage } from '@/lib/client-history';
import type { Ps2AeConversationTask } from '@/packages/contracts/ps2ae';

export function updatePs2AeTaskMessage(
  messages: (ChatHistoryMessage & { pending?: boolean })[],
  task: Ps2AeConversationTask,
  userMessage?: ChatHistoryMessage,
  assistantMessageId = `ps2ae-${task.taskId}`,
): ChatHistoryMessage[] {
  let found = false;
  const updated = messages.map(message => {
    if (message.role !== 'assistant' || message.ps2AeTask?.taskId !== task.taskId) return message;
    found = true;
    return {
      ...message,
      content: task.reply?.message || (task.status === 'running' ? '正在整理 Photoshop 图层…' : '整理任务已结束。'),
      ps2AeTask: task,
    };
  });
  if (found) return updated;
  return [
    ...messages,
    ...(userMessage ? [userMessage] : []),
    {
      id: assistantMessageId,
      role: 'assistant',
      content: task.reply?.message || '正在整理 Photoshop 图层…',
      ps2AeTask: task,
    },
  ];
}
