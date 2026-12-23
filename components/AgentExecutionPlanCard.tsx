import type { AgentExecutionPlanSummary, AgentVerificationSummary } from "@/packages/contracts/agent-plan";
import styles from "./AgentExecutionPlanCard.module.css";

const stepStatusLabels: Record<AgentExecutionPlanSummary["steps"][number]["status"], string> = {
  pending: "待执行",
  running: "进行中",
  completed: "已完成",
  failed: "失败",
  blocked: "受阻",
  skipped: "跳过",
};

const checkLabels: Record<AgentVerificationSummary["passed"][number], string> = {
  test: "测试",
  build: "构建",
  typecheck: "类型检查",
  lint: "代码检查",
  verify: "复验",
};

const criterionEvidenceLabel = (evidence: NonNullable<AgentVerificationSummary["criteriaEvidence"]>[number]) => {
  if (evidence.status === "unlinked") return "尚未关联可执行检查";
  const checks = evidence.checks.map((check) => checkLabels[check]).join("、");
  return evidence.status === "passed" ? `已由${checks}验证` : `待完成：${checks}`;
};

function VerificationEvidence({ summary }: { summary?: AgentVerificationSummary }) {
  if (!summary) return <p className={styles.evidenceEmpty}>本轮没有保存可展示的验收回执。</p>;
  const details = [
    ...(summary.checks ? [`已完成 ${summary.checks.passed}/${summary.checks.total} 项检查`] : []),
    ...(summary.passed.length ? [`通过：${summary.passed.map((item) => checkLabels[item]).join("、")}`] : []),
    ...(summary.pending.length ? [`待完成：${summary.pending.map((item) => checkLabels[item]).join("、")}`] : []),
    ...(summary.verifiedReadbacks ? [`已核对 ${summary.verifiedReadbacks} 项结果`] : []),
    ...(summary.pendingReadbacks ? [`${summary.pendingReadbacks} 项结果待核对`] : []),
    ...(summary.pendingRetests ? [`${summary.pendingRetests} 项复验待执行`] : []),
    ...(summary.unconfirmed ? ["存在尚未确认的结果"] : []),
  ];
  return details.length
    ? <ul className={styles.evidenceList}>{details.map((item) => <li key={item}>{item}</li>)}</ul>
    : <p className={styles.evidenceEmpty}>本轮没有保存可展示的验收回执。</p>;
}

export default function AgentExecutionPlanCard({ plan, verificationSummary, verificationHistorical = false, live = false }: {
  plan: AgentExecutionPlanSummary;
  verificationSummary?: AgentVerificationSummary;
  verificationHistorical?: boolean;
  live?: boolean;
}) {
  const planEvidenceIsHistorical = verificationSummary?.planRevision !== undefined
    && verificationSummary.planRevision !== plan.revision;
  const displayedVerification = planEvidenceIsHistorical && verificationSummary
    ? { ...verificationSummary, criteriaEvidence: undefined }
    : verificationSummary;
  return (
    <details className={styles.card} data-live={live || undefined}>
      <summary>
        <strong>执行计划</strong>
        <span>第 {plan.revision} 版 · {plan.steps.length} 个步骤</span>
      </summary>
      <div className={styles.content}>
        <section className={styles.section}>
          <span className={styles.sectionLabel}>目标</span>
          <p>{plan.objective}</p>
        </section>
        {plan.acceptanceCriteria.length ? (
          <section className={styles.section}>
            <span className={styles.sectionLabel}>验收标准</span>
            <ul className={styles.criteria}>{plan.acceptanceCriteria.map((criterion, index) => {
              const evidence = displayedVerification?.criteriaEvidence?.find((item) => item.criterionIndex === index);
              return <li className={evidence ? styles.criterion : undefined} data-evidence={evidence?.status}
                key={`${index}-${criterion}`}>
                <span>{criterion}</span>
                {evidence ? <small className={styles.criterionEvidence}>{criterionEvidenceLabel(evidence)}</small> : null}
              </li>;
            })}</ul>
          </section>
        ) : null}
        <ol className={styles.steps} aria-label="计划步骤">
          {plan.steps.map((step, index) => (
            <li key={step.id} data-status={step.status} data-current={step.id === plan.currentStepId || undefined}>
              <span className={styles.stepNumber}>{index + 1}</span>
              <span className={styles.stepText}>
                <strong>{step.label}</strong>
                <small>{step.purpose}</small>
              </span>
              <em>{stepStatusLabels[step.status]}</em>
            </li>
          ))}
        </ol>
        {plan.replannedFromRevision ? (
          <section className={styles.replanned} aria-label="计划调整依据">
            <strong>计划调整</strong>
            <span>已从第 {plan.replannedFromRevision} 版更新{plan.replanReason ? `：${plan.replanReason}` : '。'}</span>
          </section>
        ) : null}
        <section className={styles.verification}>
          <span className={styles.sectionLabel}>{verificationHistorical || planEvidenceIsHistorical ? "上一计划/检查点的验收结果" : "验收结果"}</span>
          <VerificationEvidence summary={displayedVerification} />
        </section>
      </div>
    </details>
  );
}
