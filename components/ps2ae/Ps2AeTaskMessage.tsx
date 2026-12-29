import type { Ps2AeConversationTask } from '@/packages/contracts/ps2ae';
import Ps2AeResult from './Ps2AeResult';
import styles from './files.module.css';

const labels = {
  running: '正在处理',
  completed: '整理完成',
  partial: '部分完成',
  failed: '处理失败',
  cancelled: '已取消',
} as const;

export default function Ps2AeTaskMessage({ task }: { task: Ps2AeConversationTask }) {
  return (
    <section className={styles.chatTask} id={`ps2ae-result-${task.taskId}`} tabIndex={-1} aria-label="Photoshop 图层整理任务">
      <header className={styles.taskHeading}>
        <strong>{labels[task.reply?.status === 'cancelled' ? 'cancelled' : task.status]}</strong>
        <span>{task.inputFiles.length ? `输入 ${task.inputFiles.length} 份 PSD / PSB` : '使用当前 Photoshop 文档'}</span>
      </header>
      {task.inputFiles.length > 0 && <details className={styles.taskInputs}>
        <summary>查看本次输入</summary>
        <ul>{task.inputFiles.map((name, index) => <li key={`${name}-${index}`}><bdi>{name}</bdi></li>)}</ul>
      </details>}
      {task.status === 'running'
        ? <p className={styles.taskProgress} role="status" aria-live="polite">
          Photoshop 正在处理。你可以切换对话，完成结果会回到这条消息。
        </p>
        : task.reply
          ? <Ps2AeResult reply={task.reply} inline taskId={task.taskId} />
          : <p className={styles.taskProgress} role="status">任务已结束，但没有收到处理报告。</p>}
    </section>
  );
}
