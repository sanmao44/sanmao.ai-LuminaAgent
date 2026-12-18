import type { AgentPlanProposal } from '@/packages/contracts/agent-plan';
import styles from './AgentPlanProposalCard.module.css';

type Props = {
  plan: AgentPlanProposal;
  busy?: boolean;
  onChooseOption?: (option: AgentPlanProposal['questions'][number]['options'][number]) => void;
  onConfirm?: () => void;
};

/** Shows the server-validated plan proposal and sends explicit user choices back into the same run. */
export default function AgentPlanProposalCard({ plan, busy = false, onChooseOption, onConfirm }: Props) {
  const question = plan.questions[0];
  return (
    <section className={styles.card} aria-label={plan.state === 'ready' ? '待确认的执行计划' : '计划需求澄清'} data-state={plan.state}>
      <header className={styles.header}>
        <strong>{plan.state === 'ready' ? '执行计划' : '先确认需求'}</strong>
        <span>第 {plan.revision} 版</span>
      </header>
      <section className={styles.section}>
        <span className={styles.label}>目标</span>
        <p>{plan.objective}</p>
        <p className={styles.summary}>{plan.summary}</p>
      </section>
      {plan.assumptions.length ? (
        <section className={styles.section}>
          <span className={styles.label}>当前假设</span>
          <ul>{plan.assumptions.map((item, index) => <li key={`${index}-${item}`}>{item}</li>)}</ul>
        </section>
      ) : null}
      {question ? (
        <section className={styles.question}>
          <strong>{question.prompt}</strong>
          <div className={styles.options}>
            {question.options.map((option) => (
              <button
                key={option.id}
                type="button"
                disabled={busy || !onChooseOption}
                onClick={() => onChooseOption?.(option)}
              >
                <span>{option.label}{option.recommended ? '（推荐）' : ''}</span>
                {option.details ? <small>{option.details}</small> : null}
              </button>
            ))}
          </div>
        </section>
      ) : null}
      {plan.steps.length ? (
        <section className={styles.section}>
          <span className={styles.label}>执行步骤</span>
          <ol className={styles.steps}>
            {plan.steps.map((step, index) => (
              <li key={step.id}>
                <span className={styles.number}>{index + 1}</span>
                <span className={styles.stepText}>
                  <strong>{step.title}</strong>
                  <small>{step.details}</small>
                  {step.outputs.length ? <small>产出：{step.outputs.join('；')}</small> : null}
                </span>
              </li>
            ))}
          </ol>
        </section>
      ) : null}
      {plan.acceptanceCriteria.length ? (
        <section className={styles.section}>
          <span className={styles.label}>验收标准</span>
          <ul>{plan.acceptanceCriteria.map((item, index) => <li key={`${index}-${item}`}>{item}</li>)}</ul>
        </section>
      ) : null}
      {plan.risks.length ? (
        <section className={styles.section}>
          <span className={styles.label}>注意事项</span>
          <ul>{plan.risks.map((item, index) => <li key={`${index}-${item}`}>{item}</li>)}</ul>
        </section>
      ) : null}
      {plan.state === 'ready' ? (
        <footer className={styles.footer}>
          <span>确认后会在当前授权范围内切换到工作模式执行。</span>
          <button type="button" disabled={busy || !onConfirm} onClick={onConfirm}>确认计划并开始执行</button>
        </footer>
      ) : null}
    </section>
  );
}
