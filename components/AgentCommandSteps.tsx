'use client';

import WorkspaceIcon from '@/components/WorkspaceIcon';
import { Fragment, useEffect, useRef } from 'react';
import type { AgentCommandStep } from '@/packages/contracts/local-command';
import type { AgentExecutionStep, AgentFileOperationReceipt, AgentFilesystemReadReceipt } from '@/packages/contracts/agent-execution-step';
import { isAgentCommandStep } from '@/packages/contracts/agent-execution-step';

const STATUS: Record<AgentCommandStep['state'], string> = {
  running: '运行中', succeeded: '成功', failed: '失败', timed_out: '超时', cancelled: '已取消', unknown: '待核对',
};
const FILE_OPERATION_LABEL: Record<AgentFileOperationReceipt['operation'], string> = {
  write_file: '写入文件', edit_file: '编辑文件', create_directory: '创建目录', move_file: '移动文件',
};
const FILE_VERIFICATION_LABEL: Record<AgentFileOperationReceipt['verification'], string> = {
  not_verified: '未做读回核验',
  tool_reported_success: '工具报告成功，未做读回核验',
  readback_verified: '写入后读回核验通过',
  move_verified: '移动后的源与目标已核对',
  preview_only: '仅生成差异预览，未写入文件',
};
const WORKSPACE_CHANGE_LABEL = { added: '新增', modified: '修改', deleted: '删除' } as const;
const TOOL_EXECUTOR_LABEL = { browser: '浏览器', web_search: '网页搜索', mcp: 'MCP', tool: '工具' } as const;

function displayFilePath(path: AgentFileOperationReceipt['paths'][number] | AgentFilesystemReadReceipt['path']) {
  return `${path.rootLabel}/${path.path}`;
}

function filesystemWriteSummary(receipt: AgentFileOperationReceipt) {
  if (receipt.mode === 'preview') return `差异预览 · ${displayFilePath(receipt.paths[0])}`;
  if (receipt.operation === 'move_file') return `移动 · ${displayFilePath(receipt.paths[0])} → ${displayFilePath(receipt.paths[1])}`;
  return `${FILE_OPERATION_LABEL[receipt.operation]} · ${displayFilePath(receipt.paths[0])}`;
}

function filesystemReadSummary(receipt: AgentFilesystemReadReceipt) {
  return `读取 · ${displayFilePath(receipt.path)}`;
}

function commandLine(step: AgentCommandStep) {
  return step.executable.includes('MXC 操作系统沙箱') ? step.args.join(' ') : [step.executable, ...step.args].join(' ');
}

/** Follow a live log, but leave the viewport alone while someone is reading earlier lines. */
function useLogTail<T extends HTMLElement>(live: boolean, update: unknown) {
  const ref = useRef<T>(null);
  const following = useRef(true);
  useEffect(() => {
    if (live && following.current && ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [live, update]);
  return { ref, onScroll: () => {
    const node = ref.current;
    if (node) following.current = node.scrollHeight - node.clientHeight - node.scrollTop < 24;
  } };
}

function CommandOutput({ text, live }: { text: string; live: boolean }) {
  return <pre {...useLogTail<HTMLPreElement>(live, text)}>{text}</pre>;
}

const DIFF_UNAVAILABLE_LABEL = {
  baseline_not_available: '任务恢复后，未保留修改前的文件正文',
  text_not_captured: '文件是二进制、超过预览上限或无法按文本解码',
  diff_budget_exceeded: '差异超过单次记录上限',
} as const;

function WorkspaceChangeFiles({ step }: { step: Extract<AgentExecutionStep, { kind: 'workspace' }> }) {
  if (!step.files.length) return <small>{step.coverage === 'complete' ? '没有观察到文件变化。' : '当前没有足够证据列出完整变更。'}</small>;
  return <>
    <ul>{step.files.map((file) => <li key={`${step.id}-${file.change}-${file.path}`}>
      <code>{WORKSPACE_CHANGE_LABEL[file.change]} · {file.path}</code>
      {file.diff ? <div><small>代码差异{file.diffTruncated ? '（已截短）' : ''}</small><CommandOutput text={file.diff} live={false} />{file.diffRedacted ? <small>敏感行已隐藏。</small> : null}</div>
        : file.diffUnavailable ? <small>未生成逐行差异：{DIFF_UNAVAILABLE_LABEL[file.diffUnavailable]}。</small> : null}
    </li>)}</ul>
    {step.diffsTruncated ? <small>差异记录达到上限，部分变更只显示文件路径。</small> : null}
  </>;
}

export default function AgentCommandSteps({ steps, expandAll = false, live = false }: {
  steps: readonly AgentExecutionStep[]; expandAll?: boolean; live?: boolean;
}) {
  const tail = useLogTail<HTMLDivElement>(live, steps);
  if (!steps.length) return null;
  const delegatedRunIds = new Set(steps.filter((step) => step.kind === 'delegation').map((step) => step.id));
  const activeParents = new Set(live ? steps.filter(isAgentCommandStep).filter(step => step.state === 'running' && step.kind !== 'file').map(step => step.agentRunId) : []);
  const visibleSteps = steps.filter((step) => !isAgentCommandStep(step) || !step.agentRunId || !delegatedRunIds.has(step.agentRunId));
  return (
    <div {...tail} className="agent-command-steps" aria-label="执行步骤">
      {visibleSteps.map((step) => isAgentCommandStep(step) ? (
        <details key={step.id} className="agent-command-step" data-state={step.state} open={expandAll || (live && step.state === 'running' && step.kind !== 'file') || undefined}>
          <summary title={commandLine(step)}>
            <span className="agent-command-caret" aria-hidden="true"><WorkspaceIcon name="right" size={13} /></span>
            <span className="agent-command-label">
              <strong>{step.label}</strong>
              <code>{commandLine(step)}{step.argumentsTruncated ? '…' : ''}</code>
            </span>
            <span className="agent-command-status">
              {step.started === false ? '未启动' : STATUS[step.state]}
              {step.kind !== 'file' && step.exitCode !== null ? ` · 退出码 ${step.exitCode}` : ''}
              {step.durationMs > 0 ? ` · ${(step.durationMs / 1000).toFixed(1)}s` : ''}
            </span>
          </summary>
          <div className="agent-command-detail">
            <dl>
              <dt>{step.kind === 'file' ? '文件操作' : '命令'}</dt><dd><code>{commandLine(step)}</code>{step.argumentsTruncated ? '（参数已截短）' : ''}</dd>
              {step.executable.includes('MXC 操作系统沙箱') ? <><dt>环境</dt><dd>{step.executable}</dd></> : null}
              <dt>工作目录</dt><dd>{step.directory}</dd>
              {step.kind !== 'file' ? <><dt>退出码</dt><dd>{step.exitCode ?? '—'}</dd></> : null}
              <dt>耗时</dt><dd>{step.state === 'running' && !step.durationMs ? '—' : `${(step.durationMs / 1_000).toFixed(2)} 秒`}</dd>
            </dl>
            {step.error ? <p>{step.error}</p> : null}
            {step.errorCode ? <dl><dt>错误代码</dt><dd><code>{step.errorCode}</code></dd></dl> : null}
            {step.stdout ? <div><small>标准输出</small><CommandOutput text={step.stdout} live={live && step.state === 'running'} /></div> : null}
            {step.stderr ? <div><small>标准错误</small><CommandOutput text={step.stderr} live={live && step.state === 'running'} /></div> : null}
            {step.outputTruncated ? <small>输出已限长或隐藏敏感内容。</small> : null}
            {!step.stdout && !step.stderr && !step.outputTruncated ? <small>{step.state === 'running' ? '等待进程输出…' : '没有可显示的输出。'}</small> : null}
          </div>
        </details>
      ) : (
        <details key={step.id} className="agent-command-step" data-state={step.state} open={expandAll || activeParents.has(step.id) || undefined}>
          <summary title={step.kind === "tool" || step.kind === "image" ? step.toolName : step.label}>
            <span className="agent-command-caret" aria-hidden="true"><WorkspaceIcon name="right" size={13} /></span>
            <span className="agent-command-label"><strong>{step.label}</strong><code>{step.kind === "delegation" ? `模型 · ${step.modelId}` : step.kind === "tool" ? step.filesystemWrite ? filesystemWriteSummary(step.filesystemWrite) : step.filesystemReadReceipt ? filesystemReadSummary(step.filesystemReadReceipt) : [step.service || (step.executor ? TOOL_EXECUTOR_LABEL[step.executor] : ''), step.actionLabel || step.toolName].filter(Boolean).join(' · ') : step.kind === "image" ? `${step.imageCount} 张图片` : step.kind === "workspace" ? `观察到 ${step.totalChanges} 个文件变化` : "步骤记录"}</code></span>
            <span className="agent-command-status">{step.kind === 'workspace' && step.coverage !== 'complete' ? '范围不完整' : STATUS[step.state]}</span>
          </summary>
          <div className="agent-command-detail">
            {step.kind === "delegation" ? <><dl><dt>父任务</dt><dd><code>{step.parentRunId}</code></dd><dt>子任务</dt><dd>{step.index}</dd>{step.task ? <><dt>分工</dt><dd>{step.task}</dd></> : null}<dt>子任务运行 ID</dt><dd><code>{step.id}</code></dd>{step.modelCalls !== undefined ? <><dt>实际模型调用</dt><dd>{step.modelCalls}</dd></> : null}<dt>工具调用</dt><dd>{step.toolCalls}</dd>{step.totalTokens !== null ? <><dt>Token</dt><dd>{step.totalTokens}</dd></> : null}<dt>耗时</dt><dd>{(step.durationMs / 1_000).toFixed(2)} 秒</dd>{step.finding ? <><dt>报告</dt><dd>{step.finding}</dd></> : null}</dl>{(() => { const childCommands = steps.filter((item) => isAgentCommandStep(item) && item.agentRunId === step.id); return childCommands.length ? <section aria-label={`子智能体 ${step.index} 的 CLI 执行步骤`}><strong>CLI 执行步骤 · {childCommands.length}</strong><AgentCommandSteps steps={childCommands} expandAll={expandAll} live={live} /></section> : null; })()}</> : null}
            {step.kind === "workspace" ? <><dl><dt>核对范围</dt><dd>{step.coverage === 'complete' ? '扫描范围内完成前后对比' : step.coverage === 'partial' ? '扫描受限，结果不完整' : '未能完成前后对比'}</dd><dt>扫描规则</dt><dd>排除依赖、缓存、.data、构建产物目录、常见凭据文件与私钥</dd><dt>观察结果</dt><dd>任务期间观察到 {step.totalChanges} 个文件变化</dd><dt>记录</dt><dd>{step.files.length}{step.filesTruncated ? '（列表已截短）' : ''}</dd><dt>耗时</dt><dd>{(step.durationMs / 1_000).toFixed(2)} 秒</dd></dl><WorkspaceChangeFiles step={step} /></> : null}
            {step.kind === "tool" ? <><dl><dt>工具</dt><dd><code>{step.toolName}</code></dd>{step.executor ? <><dt>执行方式</dt><dd>{TOOL_EXECUTOR_LABEL[step.executor]}</dd></> : null}{step.service ? <><dt>服务</dt><dd>{step.service}</dd></> : null}{step.actionLabel ? <><dt>动作</dt><dd>{step.actionLabel}</dd></> : null}{step.resultSummary ? <><dt>结果回执</dt><dd>{step.resultSummary}</dd></> : null}{step.filesystemWrite ? <><dt>文件操作</dt><dd>{FILE_OPERATION_LABEL[step.filesystemWrite.operation]}{step.filesystemWrite.mode === 'preview' ? '（预览）' : ''}</dd>{step.filesystemWrite.paths.map((filePath) => <Fragment key={`${step.id}-${filePath.role}`}><dt>{filePath.role === 'source' ? '原路径' : filePath.role === 'destination' ? '目标路径' : '文件路径'}</dt><dd><code>{displayFilePath(filePath)}</code></dd></Fragment>)}<dt>工具结果</dt><dd>{step.filesystemWrite.status === 'succeeded' ? '工具返回成功' : '工具返回失败'}</dd><dt>核验</dt><dd>{FILE_VERIFICATION_LABEL[step.filesystemWrite.verification]}</dd></> : null}{step.outcome ? <><dt>状态</dt><dd>{step.outcome === "approval" ? "等待审批；未执行" : step.outcome === "denied" ? "权限阻止；未执行" : "执行停滞"}</dd></> : null}<dt>耗时</dt><dd>{(step.durationMs / 1_000).toFixed(2)} 秒</dd></dl>{step.filesystemWrite?.diff ? <div><small>文件差异{step.filesystemWrite.diffTruncated ? '（已截短）' : ''}</small><CommandOutput text={step.filesystemWrite.diff} live={false} /></div> : null}</> : null}
            {step.kind === "tool" && step.filesystemReadReceipt ? <dl><dt>文件操作</dt><dd>读取授权文件</dd><dt>文件路径</dt><dd><code>{displayFilePath(step.filesystemReadReceipt.path)}</code></dd><dt>工具结果</dt><dd>读取成功</dd><dt>内容摘要回执</dt><dd>{step.filesystemReadReceipt.content_digest_recorded ? '已记录（不含正文或摘要值）' : '没有摘要记录'}</dd><dt>耗时</dt><dd>{(step.durationMs / 1_000).toFixed(2)} 秒</dd></dl> : null}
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
      <AgentCommandSteps steps={steps} live />
    </div>
  );
}
