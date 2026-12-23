import type { AgentReviewFocus, AgentReviewReceipt } from "@/packages/contracts/agent-parallel-review";

const focusLabel: Record<AgentReviewFocus, string> = { requirements: "需求", alternatives: "备选方案", risks: "风险", quality: "质量" };
const statusLabel: Record<AgentReviewReceipt["status"], string> = { completed: "完成", failed: "未完成", timeout: "超时" };

export default function AgentParallelReviewDetails({ receipts }: { receipts: readonly AgentReviewReceipt[] }) {
  if (!receipts.length) return null;
  const completed = receipts.filter(({ status }) => status === "completed").length;
  return (
    <details className="canvas-agent-dock-review-details">
      <summary>并行复核 · {completed}/{receipts.length} 完成</summary>
      <ul>
        {receipts.map((receipt) => (
          <li key={receipt.runId}>
            <strong>{focusLabel[receipt.focus]} · {statusLabel[receipt.status]}</strong>
            {receipt.finding ? <p>{receipt.finding}</p> : null}
            <small>{receipt.modelId} · {receipt.totalTokens === null ? "用量未确认" : receipt.totalTokens + " tokens"}</small>
            <small>Run ID: <code>{receipt.runId}</code></small>
          </li>
        ))}
      </ul>
    </details>
  );
}
