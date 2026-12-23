import { useEffect, useState } from "react";
import type { AgentAssistantRunInputRequest } from "@/packages/contracts/agent";
import AgentPlanProposalCard from "./AgentPlanProposalCard";

type Props = {
  runId?: string;
  request?: AgentAssistantRunInputRequest;
  onSubmitGuidance: (runId: string, questionId: string, text: string) => Promise<void>;
  onConfirmed?: () => void;
};

/** Renders a plan in the conversation stream and submits choices to the waiting run. */
export default function AgentPlanProposalMessage({ runId, request, onSubmitGuidance, onConfirmed }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const plan = request?.planProposal;

  useEffect(() => {
    setBusy(false);
    setError("");
  }, [request?.questionId, plan?.revision, plan?.state]);

  if (!runId || !request?.questionId || !plan) return null;

  const submit = async (text: string) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await onSubmitGuidance(runId, request.questionId, text);
      if (text === "确认计划并开始执行") onConfirmed?.();
    } catch (reason) {
      setBusy(false);
      setError(reason instanceof Error ? reason.message : "提交计划选择失败，请重试。");
    }
  };

  return (
    <div className="agent-plan-proposal-message">
      <AgentPlanProposalCard
        plan={plan}
        busy={busy}
        onChooseOption={(option) => void submit("选择方案：" + option.label)}
        onConfirm={() => void submit("确认计划并开始执行")}
      />
      {error ? <p role="alert" className="agent-plan-proposal-error">{error}</p> : null}
    </div>
  );
}
