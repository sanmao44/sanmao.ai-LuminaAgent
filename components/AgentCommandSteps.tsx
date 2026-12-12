import type { AgentCommandStep } from '@/packages/contracts/local-command';

const STATUS: Record<AgentCommandStep['state'], string> = {
  running: '运行中', succeeded: '成功', failed: '失败', timed_out: '超时', cancelled: '已取消', unknown: '待核对',
};

export default function AgentCommandSteps({ steps, expandAll = false }: { steps: readonly AgentCommandStep[]; expandAll?: boolean }) {
  if (!steps.length) return null;
  return (
    <div className="agent-command-steps" aria-label="命令执行步骤">
      {steps.map((step) => (
        <details key={step.id} className="agent-command-step" data-state={step.state} open={expandAll || undefined}>
          <summary title={[step.executable, ...step.args].join(' ')}>
            <span className="agent-command-caret" aria-hidden="true">›</span>
            <span className="agent-command-label">
              <strong>{step.label}</strong>
              <code>{[step.executable, ...step.args].join(' ')}</code>
            </span>
            <span className="agent-command-status">{STATUS[step.state]}</span>
          </summary>
          <div className="agent-command-detail">
            <dl>
              <dt>{step.kind === 'file' ? '文件操作' : '命令'}</dt><dd><code>{[step.executable, ...step.args].join(' ')}</code></dd>
              <dt>工作目录</dt><dd>{step.directory}</dd>
              {step.kind !== 'file' ? <><dt>退出码</dt><dd>{step.exitCode ?? '—'}</dd></> : null}
              <dt>耗时</dt><dd>{step.state === 'running' && !step.durationMs ? '—' : `${(step.durationMs / 1_000).toFixed(2)} 秒`}</dd>
            </dl>
            {step.error ? <p>{step.error}</p> : null}
            {step.stdout ? <div><small>标准输出</small><pre>{step.stdout}</pre></div> : null}
            {step.stderr ? <div><small>标准错误</small><pre>{step.stderr}</pre></div> : null}
            {step.outputTruncated ? <small>输出已限长或隐藏敏感内容。</small> : null}
            {!step.stdout && !step.stderr && !step.outputTruncated ? <small>{step.state === 'running' ? '等待进程输出…' : '没有可显示的输出。'}</small> : null}
          </div>
        </details>
      ))}
    </div>
  );
}

export function AgentCommandRunning({ steps, onStop }: { steps: readonly AgentCommandStep[]; onStop: () => void }) {
  return (
    <div className="agent-command-running">
      <div className="agent-approval-actions"><button type="button" onClick={onStop}>停止本次执行</button></div>
      <AgentCommandSteps steps={steps} />
    </div>
  );
}
