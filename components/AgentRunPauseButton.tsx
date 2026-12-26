import { useId, useRef, useState } from "react";
import type { AgentAssistantRunImageDeliveryStatus } from "@/packages/contracts/agent-image-delivery";
import type { AgentAssistantRunAction, AgentAssistantRunInputRequest } from "@/packages/contracts/agent";
import { assistantRunGuidance, assistantRunStatusLabel, canControlAssistantRun } from "@/lib/agent-client";
import AgentExecutionPlanCard from "./AgentExecutionPlanCard";
import styles from "./AgentRunPauseButton.module.css";

type AgentRunPauseStatus = AgentAssistantRunImageDeliveryStatus & {
  /** Read-side warning; the durable run state remains in `state`. */
  connectionIssue?: string;
};

type SubmitGuidance = (runId: string, questionId: string, text: string) => Promise<void>;

function AssistantGuidanceForm({ runId, request, onSubmitGuidance }: {
  runId: string;
  request?: AgentAssistantRunInputRequest;
  onSubmitGuidance: SubmitGuidance;
}) {
  const inputId = useId();
  const submitted = useRef(false);
  const [guidance, setGuidance] = useState("");
  const [error, setError] = useState("");
  const [submission, setSubmission] = useState<"idle" | "sending" | "accepted">("idle");
  const questionId = request?.questionId;

  const submitText = async (text: string) => {
    if (!questionId || submitted.current || submission !== "idle") return;
    const value = text.trim();
    if (!value) return;
    submitted.current = true;
    setError("");
    setSubmission("sending");
    try {
      await onSubmitGuidance(runId, questionId, value);
      setSubmission("accepted");
    } catch (error: unknown) {
      submitted.current = false;
      setSubmission("idle");
      setError(error instanceof Error ? error.message : "补充信息提交失败，请重试。");
    }
  };

  return (
    <form
      className={styles.guidance}
      onSubmit={async (event) => {
        event.preventDefault();
        const text = guidance.trim();
        if (!text) {
          setError("请先补充信息。");
          return;
        }
        await submitText(text);
      }}
    >
      <label htmlFor={inputId} className={styles.guidancePrompt}>
        {request?.planProposal
          ? request.planProposal.state === "ready"
            ? "也可以补充或修改计划；确认后才会开始执行。"
            : "也可以直接补充你的想法。"
          : request?.prompt || "请补充必要信息后继续。"}
      </label>
      <div className={styles.guidanceRow}>
        <input
          id={inputId}
          type="text"
          value={guidance}
          disabled={submission !== "idle"}
          placeholder={request?.placeholder || "补充信息后继续"}
          onChange={(event) => {
            setGuidance(event.target.value);
            if (error) setError("");
          }}
        />
        <button type="submit" className={styles.guidanceSubmit} disabled={!questionId || submission !== "idle"}>
          {submission === "sending" ? "提交中…" : submission === "accepted" ? "已提交" : request?.planProposal?.state === "ready" ? "调整计划" : "补充并继续"}
        </button>
      </div>
      {error ? <span className={styles.guidanceError} role="alert">{error}</span> : null}
    </form>
  );
}

export default function AgentRunPauseButton({ status, busy, onAction, onSubmitGuidance, showWaitingStop = true, showLifecycleControls = true, showExecutionPlan = false, wideTerminal = false, composerCompact = false, onStop }: {
  status: AgentRunPauseStatus;
  busy?: boolean;
  onAction: (action: AgentAssistantRunAction) => void;
  /** Omit when the surface handles answers in its own composer. */
  onSubmitGuidance?: SubmitGuidance;
  showWaitingStop?: boolean;
  showLifecycleControls?: boolean;
  showExecutionPlan?: boolean;
  wideTerminal?: boolean;
  composerCompact?: boolean;
  onStop?: () => void;
}) {
  const connectionIssue = typeof status.connectionIssue === "string" ? status.connectionIssue.trim() : "";
  const connectionNotice = connectionIssue ? (
    <div className={styles.connection} role="status" aria-live="polite">
      <span aria-hidden="true">!</span>
      <span>{connectionIssue}</span>
    </div>
  ) : null;
  const active = ["running", "pausing", "paused", "waiting_for_input", "waiting_for_approval", "executing_approval", "cancelling"].includes(status.state);
  const executionPlan = showExecutionPlan && status.executionPlan
    ? <AgentExecutionPlanCard plan={status.executionPlan} verificationSummary={status.verificationSummary} verificationHistorical={status.verificationSummaryHistorical} live={active} />
    : null;
  const activeStatusLabel = ["running", "pausing", "paused", "cancelling"].includes(status.state)
    ? assistantRunStatusLabel(status)
    : "";
  const activeStatus = activeStatusLabel ? (
    <div className={styles.activeStatus} role="status" aria-live="polite">
      <strong className={styles.activeStatusLabel}>{activeStatusLabel}</strong>
    </div>
  ) : null;

  if (status.state === "cancelling") return <>{executionPlan}{composerCompact ? <div className={styles.composerStatusRow}>{activeStatus}{connectionNotice}</div> : <>{activeStatus}{connectionNotice}</>}</>;
  if (status.state === "waiting_for_input") {
    return (
      <div className={onSubmitGuidance || executionPlan ? styles.waitingPanel : styles.waiting}>
        {executionPlan}
        {connectionNotice}
        {onSubmitGuidance && (
          <AssistantGuidanceForm
            key={status.runId + ":" + (status.inputRequest?.questionId || "")}
            runId={status.runId}
            request={status.inputRequest}
            onSubmitGuidance={onSubmitGuidance}
          />
        )}
        {showWaitingStop && (
          <button type="button" className={styles.button} title="放弃这次等待中的任务" onClick={() => onAction("cancel")}>
            停止任务
          </button>
        )}
      </div>
    );
  }
  if (status.state === "interrupted") {
    const resumable = canControlAssistantRun(status, "resume_interrupted");
    const automaticRecoveryPending = status.automaticRecoveryPending === true;
    const guidance = assistantRunGuidance(status);
    return (
      <>{executionPlan}{activeStatus}<div className={`${styles.terminal}${wideTerminal ? ` ${styles.wideTerminal}` : ""}`} role="status" aria-live="polite">
        {connectionNotice}
        <strong>{guidance.label}</strong>
        <span>{guidance.detail}</span>
        {automaticRecoveryPending ? (
          <button type="button" className={styles.button} disabled={busy} onClick={() => onAction("cancel")}>
            停止自动续跑
          </button>
        ) : resumable ? (
          <button
            type="button"
            className={styles.button}
            disabled={busy}
            title={status.mcpJobAvailable ? "核对连接和读取权限，查询原任务" : status.projectRetestAvailable ? "核对项目版本并在只读沙箱内运行原检查" : status.savedImageDeliveryAvailable ? "核对并交付原图，不会再次生成" : "从最近一个已确认完成的检查点继续，不会自动重放上一步"}
            onClick={() => onAction("resume_interrupted")}
          >
            {status.mcpJobAvailable ? "继续查询进度" : status.projectRetestAvailable ? "只复测，不重做修复" : status.savedImageDeliveryAvailable ? "继续交付已保存的图片" : "从检查点继续"}
          </button>
        ) : null}
      </div></>
    );
  }
  if (status.state === "succeeded") return <>{executionPlan}{connectionNotice}</>;
  if (["failed", "cancelled", "waiting_for_approval", "executing_approval"].includes(status.state)) {
    const guidance = assistantRunGuidance(status);
    return (
      <>{executionPlan}{activeStatus}<div className={`${styles.terminal}${wideTerminal ? ` ${styles.wideTerminal}` : ""}`} role="status" aria-live="polite">
        {connectionNotice}
        <strong>{guidance.label}</strong>
        <span>{guidance.detail}</span>
      </div></>
    );
  }
  const pauseAvailable = status.state === "running" || status.state === "paused";
  const paused = status.state === "paused";
  const stopButton = onStop && (pauseAvailable || status.state === "pausing") ? (
    <button type="button" className={`${styles.button}${composerCompact ? ` ${styles.composerStopButton}` : ""}`} aria-label="停止当前任务" onClick={onStop}>停止任务</button>
  ) : null;
  const pauseButton = showLifecycleControls && pauseAvailable ? (
    <button
      type="button"
      className={styles.button}
      disabled={busy}
      title={paused ? assistantRunStatusLabel(status) : "当前步骤结束后暂停"}
      onClick={() => onAction(paused ? "resume" : "pause")}
    >
      {paused ? "继续任务" : "暂停任务"}
    </button>
  ) : null;
  const controls = stopButton || (connectionNotice && pauseButton)
    ? <div className={styles.controls}>{connectionNotice}{pauseButton}{stopButton}</div>
    : pauseButton || connectionNotice;
  return <>{executionPlan}{composerCompact ? <div className={styles.composerStatusRow}>{activeStatus}{controls}</div> : <>{activeStatus}{controls}</>}</>;
}
