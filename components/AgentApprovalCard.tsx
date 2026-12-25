"use client";

import { useRef, useState } from "react";
import { mergeCommandSteps } from "@/lib/agent/command-step-history";
import { AgentCommandRunning } from "@/components/AgentCommandSteps";
import type { AgentCommandFile } from "@/packages/contracts/local-command";
import type { AgentExecutionStep } from "@/packages/contracts/agent-execution-step";
import { resumeAgentRun, type AgentApproval, type AgentResumeResult, type AgentFilesystemUndo, type AgentMcpToolUse } from "@/lib/agent-client";

export type AgentApprovalOutcome = {
  remoteDelivery?: AgentResumeResult['remoteDelivery'];
  agentRunStatus?: AgentResumeResult['agentRunStatus'];
  verificationGap?: AgentResumeResult['verificationGap'];
  message: string;
  approval?: AgentApproval;
  rejected?: boolean;
  mcpTools?: AgentMcpToolUse[];
  filesystemUndos?: AgentFilesystemUndo[];
  commandSteps?: AgentExecutionStep[];
  files?: AgentCommandFile[];
};

const RISK_LABELS: Record<string, string> = {
  external_side_effect: "会改动外部数据",
  dangerous: "高风险操作",
  write: "会写入数据",
  read: "只读",
};

/** 挡位说明：用户看到「这次为什么问了 / 为什么没问」要能一眼对上设置里的那一档。 */
const POLICY_NOTES: Record<string, string> = {
  always: "当前档位：每次确认（非只读的 MCP 调用都要你点一次）。",
  trusted: "当前档位：标准信任（导航、截图这类不改动外部数据的动作不问；提交、付款、删除这类不可逆操作仍然会问）。",
  full: "当前档位：完全访问。本次操作仍需确认，请查看上方的操作说明。",
};

type Props = {
  approval: AgentApproval;
  /**
   * 结果交回父组件：卡片自己不留状态，
   * 刷新后由消息上存下来的结果继续显示，避免刷新一次按钮又冒出来。
   */
  onResolved?: (outcome: AgentApprovalOutcome) => void;
};

/**
 * 待到确认的外部操作（任务书 §12）。
 *
 * 用户必须看到「将要发生什么」：哪个服务、哪个工具、什么风险、参数是什么。
 * 这里只提供「允许本次 / 拒绝」两个动作：要不要「以后不再问」是审批档位与工具记忆的事，
 * 那些在 MCP 面板里改（每个工具一行「以后直接允许 / 直接拒绝」），卡片不就地开后门。
 */
export default function AgentApprovalCard({ approval, onResolved }: Props) {
  const [busy, setBusy] = useState(false);
  const [steps, setSteps] = useState<AgentExecutionStep[]>([]);
  const active = useRef<AbortController | null>(null);
  const [error, setError] = useState("");
  const expired = Number(approval?.expiresAt || 0) <= Date.now();
  const calls = Array.isArray(approval?.calls) ? approval.calls : [];
  const command = calls.some((call) => call.operation?.type === "project-command" || call.operation?.type === "project-typecheck" || call.operation?.type === "project-terminal" || call.operation?.type === "hyperframes-render" || call.operation?.type === "install-package");
  const terminal = calls.length === 1 && calls[0].operation?.type === 'project-terminal';
  const policyNote = POLICY_NOTES[String(approval?.policy || "")] || "";

  async function decide(action: "approve" | "reject") {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    const observed = new Map<string, AgentExecutionStep>();
    setBusy(true);
    setError("");
    const onCommandStep = (step: AgentExecutionStep) => {
      observed.set(step.id, step);
      setSteps([...observed.values()]);
    };
    try {
      const result = await resumeAgentRun(approval.id, action, {
        signal: controller.signal,
        ...(command ? { onCommandStep } : {}),
      });
      const receipts = mergeCommandSteps([...observed.values()], result.commandSteps);
      const unconfirmed = receipts.some(step => step.state === 'unknown' && step.kind !== 'omitted');
      onResolved?.({
        message: unconfirmed ? "未收到最终执行回执，请先核对实际结果。" : String(result.message || (result.rejected ? "已取消这一步操作，没有执行。" : "已执行完成。")),
        approval: result.approval,
        agentRunStatus: result.agentRunStatus,
        remoteDelivery: result.remoteDelivery,
        rejected: result.rejected,
        mcpTools: result.mcpTools,
        filesystemUndos: result.filesystemUndos,
        verificationGap: unconfirmed ? 'unconfirmed' : result.verificationGap,
        commandSteps: receipts.length ? receipts : undefined,
        files: result.files,
      });
    } catch (reason) {
      const status = reason instanceof Error && "status" in reason ? reason.status : undefined;
      if (command && status !== 409 && status !== 403) {
        const pendingSteps = [...observed.values()].map((step) => step.state === "running" ? { ...step, state: "unknown" as const } : step);
        onResolved?.({
          message: controller.signal.aborted
            ? "已请求停止。最终退出状态待核对，请确认结果后再发起。"
            : "本次执行的最终回执未确认。请核对实际结果后再发起。",
          verificationGap: 'unconfirmed',
          commandSteps: pendingSteps,
        });
      } else {
        setError(reason instanceof Error ? reason.message : "这一步没有执行成功。");
        setBusy(false);
      }
    } finally {
      active.current = null;
    }
  }


  return (
    <div className={`agent-approval${terminal ? ' agent-terminal-approval' : ''}`} aria-busy={busy}>
      <div className="agent-approval-head">
        <span className="agent-approval-mark" aria-hidden="true">!</span>
        <div>
          <strong>{busy ? '正在处理本次确认…' : terminal ? '允许在当前项目中运行这条命令？' : '这一步需要你确认'}</strong>
          {!terminal && <small>{String(approval?.message || "助手想执行一个有副作用的操作。")}</small>}
        </div>
      </div>
      {calls.length && !(terminal && busy && steps.length) ? (
        <ul className="agent-approval-calls">
          {calls.map((call) => (
            <li key={call.id}>
              <span className="agent-approval-server">{call.server}</span>
              <code>{call.tool}</code>
              <em>{RISK_LABELS[call.risk] || call.risk}</em>
              {call.operation?.type === "project-typecheck" || call.operation?.type === "project-command" ? (
                <small className="agent-approval-args">项目目录：{call.operation.directory}<br />固定检查将直接运行本机进程。</small>
              ) : null}
              {call.operation?.type === "project-terminal" ? (
                <small className="agent-approval-args"><code>{call.operation.command}</code>工作目录：{call.operation.directory}</small>
              ) : null}
              {call.operation?.type === "install-package" ? (
                <small className="agent-approval-args">来源为 WinGet 默认社区源<br />{call.operation.displayName ? <>软件 {call.operation.displayName} · </> : null}软件包 <code>{call.operation.packageId}</code> · 版本 {call.operation.version}<br />安装会更改本机，可能出现系统授权或许可提示。安装后将再次检查版本。</small>
              ) : null}
              {call.operation?.type === "hyperframes-render" ? (
                <small className="agent-approval-args">新建项目 {call.operation.project} · 输出 {call.operation.output}</small>
              ) : null}
              <small>{call.reason}</small>
              {call.filesystemDiff ? <pre className="agent-approval-diff" aria-label="文件改动预览">{call.filesystemDiff}</pre> : null}
              {call.argsPreview && !terminal ? <small className="agent-approval-args">{call.argsPreview}</small> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {busy && command ? <AgentCommandRunning steps={steps} onStop={() => active.current?.abort()} /> : null}
      {busy && command ? null : expired && !busy ? (
        <p className="agent-approval-note">这条确认已经过期，需要重新说一次需求。</p>
      ) : (
        <div className="agent-approval-actions">
          <button type="button" className="approve" disabled={busy} onClick={() => void decide("approve")}>
            {busy ? "正在执行…" : "允许本次"}
          </button>
          <button type="button" className="reject" disabled={busy} onClick={() => void decide("reject")}>
            拒绝
          </button>
        </div>
      )}
      {policyNote && !busy && !terminal ? <p className="agent-approval-note">{policyNote}</p> : null}
      {!busy && <p className="agent-approval-note">只执行这一次，不会自动重试。确认内容 10 分钟后作废。</p>}
      {error ? <p className="agent-approval-error">{error}</p> : null}
    </div>
  );
}
