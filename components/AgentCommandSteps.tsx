import type { AgentCommandStep } from '@/packages/contracts/local-command';
import type { AgentExecutionStep } from '@/packages/contracts/agent-execution-step';
import { isAgentCommandStep } from '@/packages/contracts/agent-execution-step';

const STATUS: Record<AgentCommandStep['state'], string> = {
  running: '运行中', succeeded: '成功', failed: '失败', timed_out: '超时', cancelled: '已取消', unknown: '待核对',
};

export default function AgentCommandSteps({ steps, expandAll = false }: { steps: readonly AgentExecutionStep[]; expandAll?: boolean }) {
  if (!steps.length) return null;
  const delegatedRunIds = new Set(steps.filter((step) => step.kind === 'delegation').map((step) => step.id));
  const visibleSteps = steps.filter((step) => !isAgentCommandStep(step) || !step.agentRunId || !delegatedRunIds.has(step.agentRunId));
  return (
    <div className="agent-command-steps" aria-label="执行步骤">
      {visibleSteps.map((step) => isAgentCommandStep(step) ? (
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
      ) : (
        <details key={step.id} className="agent-command-step" data-state={step.state} open={expandAll || undefined}>
          <summary title={step.kind === "tool" || step.kind === "image" ? step.toolName : step.label}>
            <span className="agent-command-caret" aria-hidden="true">›</span>
            <span className="agent-command-label"><strong>{step.label}</strong><code>{step.kind === "delegation" ? `模型 · ${step.modelId}` : step.kind === "tool" ? step.toolName : step.kind === "image" ? `${step.imageCount} 张图片` : "步骤记录"}</code></span>
            <span className="agent-command-status">{STATUS[step.state]}</span>
          </summary>
          <div className="agent-command-detail">
            {step.kind === "delegation" ? <><dl><dt>父任务</dt><dd><code>{step.parentRunId}</code></dd><dt>子任务</dt><dd>{step.index}</dd>{step.task ? <><dt>分工</dt><dd>{step.task}</dd></> : null}<dt>子任务运行 ID</dt><dd><code>{step.id}</code></dd>{step.modelCalls !== undefined ? <><dt>实际模型调用</dt><dd>{step.modelCalls}</dd></> : null}<dt>工具调用</dt><dd>{step.toolCalls}</dd>{step.totalTokens !== null ? <><dt>Token</dt><dd>{step.totalTokens}</dd></> : null}<dt>耗时</dt><dd>{(step.durationMs / 1_000).toFixed(2)} 秒</dd>{step.finding ? <><dt>报告</dt><dd>{step.finding}</dd></> : null}</dl>{(() => { const childCommands = steps.filter((item) => isAgentCommandStep(item) && item.agentRunId === step.id); return childCommands.length ? <section aria-label={`子智能体 ${step.index} 的 CLI 执行步骤`}><strong>CLI 执行步骤 · {childCommands.length}</strong><AgentCommandSteps steps={childCommands} expandAll={expandAll} /></section> : null; })()}</> : null}
            {step.kind === "tool" ? <dl><dt>工具</dt><dd><code>{step.toolName}</code></dd>{step.outcome ? <><dt>结果</dt><dd>{step.outcome === "approval" ? "等待审批；未执行" : step.outcome === "denied" ? "权限阻止；未执行" : "执行停滞"}</dd></> : null}<dt>耗时</dt><dd>{(step.durationMs / 1_000).toFixed(2)} 秒</dd></dl> : null}
            {step.kind === "image" ? <><dl><dt>图片</dt><dd>{step.imageCount}</dd><dt>模型输入</dt><dd>{step.modelInput === "received" ? "图像已随视觉模型请求发送；Provider 已返回响应" : step.modelInput === "pending" ? "图像准备加入下一次视觉模型请求" : "未确认发送给视觉模型"}</dd></dl>{step.previewUrls.length ? step.previewUrls.map((url, index) => <a key={`${step.id}-${index}`} href={url} target="_blank" rel="noreferrer"><img src={url} alt={`智能体查看的图像 ${index + 1}`} loading="lazy" style={{ display: "block", maxWidth: "100%", maxHeight: 300, objectFit: "contain", marginTop: 6 }} /></a>) : <small>没有可安全展示的本地预览图。</small>}</> : null}
            {step.kind === "omitted" ? <p>{step.count} 条步骤记录超过历史保留上限，未保留。</p> : null}
          </div>
        </details>
      ))}
    </div>
  );
}

export function AgentCommandRunning({ steps, onStop }: { steps: readonly AgentExecutionStep[]; onStop: () => void }) {
  return (
    <div className="agent-command-running">
      <div className="agent-approval-actions"><button type="button" onClick={onStop}>停止本次执行</button></div>
      <AgentCommandSteps steps={steps} />
    </div>
  );
}
