import { useEffect, useState } from "react";
import type { AgentAssistantRunAction, AgentAssistantRunStatus } from "@/packages/contracts/agent";
import { assistantRunGuidance, assistantRunStatusLabel, sendAssistantRunGuidance } from "@/lib/agent-client";
import styles from "./AgentRunPauseButton.module.css";

type AgentRunPauseStatus = AgentAssistantRunStatus & {
  /** Read-side warning; the durable run state remains in `state`. */
  connectionIssue?: string;
};

export default function AgentRunPauseButton({ status, busy, onAction, showGuidanceInput = true }: {
  status: AgentRunPauseStatus;
  busy?: boolean;
  onAction: (action: AgentAssistantRunAction) => void;
  /** Canvas renders its own composer, so it can opt out of this shared input. */
  showGuidanceInput?: boolean;
}) {
  const [guidance, setGuidance] = useState("");
  const [guidanceError, setGuidanceError] = useState("");
  const [submittedQuestionId, setSubmittedQuestionId] = useState<string | null>(null);
  const waiting = status.state === "waiting_for_input";
  const questionId = status.inputRequest?.questionId || "";
  const submitted = waiting && Boolean(questionId) && submittedQuestionId === questionId;
  const connectionIssue = typeof status.connectionIssue === "string" ? status.connectionIssue.trim() : "";
  const connectionNotice = connectionIssue ? (
    <div className={styles.connection} role="status" aria-live="polite">
      <span aria-hidden="true">!</span>
      <span>{connectionIssue}</span>
    </div>
  ) : null;

  useEffect(() => {
    if (!waiting || submittedQuestionId !== questionId) {
      setSubmittedQuestionId(null);
      setGuidanceError("");
    }
  }, [questionId, submittedQuestionId, waiting]);

  if (status.state === "pausing" || status.state === "cancelling") return connectionNotice;
  if (waiting) {
    const prompt = status.inputRequest?.prompt || "请补充必要信息后继续。";
    const placeholder = status.inputRequest?.placeholder || "补充信息后继续";
    return (
      <div className={styles.waiting}>
        {connectionNotice}
        {showGuidanceInput !== false ? (
          <form
            className={styles.guidance}
            onSubmit={(event) => {
              event.preventDefault();
              const text = guidance.trim();
              if (!questionId || !text || submitted) {
                if (!text) setGuidanceError("请先补充信息。");
                return;
              }
              setGuidanceError("");
              setSubmittedQuestionId(questionId);
              void sendAssistantRunGuidance(status.runId, questionId, text)
                .then(() => setGuidance(""))
                .catch((error: unknown) => {
                  setSubmittedQuestionId(null);
                  setGuidanceError(error instanceof Error ? error.message : "补充信息提交失败，请重试。");
                });
            }}
          >
            <span className={styles.guidancePrompt}>{prompt}</span>
            <div className={styles.guidanceRow}>
              <input
                type="text"
                value={guidance}
                disabled={Boolean(busy) || submitted}
                placeholder={placeholder}
                aria-label="补充 Agent 需要的信息"
                onChange={(event) => {
                  setGuidance(event.target.value);
                  if (guidanceError) setGuidanceError("");
                }}
              />
              <button type="submit" className={styles.guidanceSubmit} disabled={Boolean(busy) || submitted}>
                {submitted ? "已提交" : "补充并继续"}
              </button>
            </div>
            {guidanceError ? <span className={styles.guidanceError} role="alert">{guidanceError}</span> : null}
          </form>
        ) : null}
        <button
          type="button"
          className={styles.button}
          disabled={busy}
          title="放弃这次等待中的任务"
          onClick={() => onAction("cancel")}
        >
          停止任务
        </button>
      </div>
    );
  }
  if (status.state === "interrupted") {
    const resumable = status.recovery === "safe_to_continue" && status.resumeCapability === "text_only";
    const guidance = assistantRunGuidance(status);
    return (
      <div className={styles.terminal} role="status" aria-live="polite">
        {connectionNotice}
        <strong>{guidance.label}</strong>
        <span>{guidance.detail}</span>
        {resumable ? (
          <button
            type="button"
            className={styles.button}
            disabled={busy}
            title="从最近一个已确认完成的检查点继续；不会自动重放上一步"
            onClick={() => onAction("resume_interrupted")}
          >
            从检查点继续
          </button>
        ) : null}
      </div>
    );
  }
  if (["succeeded", "failed", "cancelled"].includes(status.state)) {
    const guidance = assistantRunGuidance(status);
    return (
      <div className={styles.terminal} role="status" aria-live="polite">
        {connectionNotice}
        <strong>{guidance.label}</strong>
        <span>{guidance.detail}</span>
      </div>
    );
  }
  if (status.state !== "running" && status.state !== "paused") return connectionNotice;
  const paused = status.state === "paused";
  const button = (
    <button
      type="button"
      className={styles.button}
      disabled={busy}
      title={paused ? assistantRunStatusLabel(status) : "当前步骤结束后暂停"}
      onClick={() => onAction(paused ? "resume" : "pause")}
    >
      {paused ? "继续任务" : "暂停任务"}
    </button>
  );
  return connectionNotice ? <div className={styles.controls}>{connectionNotice}{button}</div> : button;
}
