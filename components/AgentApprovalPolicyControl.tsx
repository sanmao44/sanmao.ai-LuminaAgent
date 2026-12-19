'use client';

import WorkspaceIcon from '@/components/WorkspaceIcon';
import { AGENT_APPROVAL_POLICIES, type AgentApprovalPolicy } from './agent-approval-policy';

export default function AgentApprovalPolicyControl({
  policy,
  disabled,
  onChange,
}: {
  policy: AgentApprovalPolicy;
  disabled?: boolean;
  onChange: (policy: AgentApprovalPolicy) => void;
}) {
  const active = AGENT_APPROVAL_POLICIES.find((item) => item.id === policy) || AGENT_APPROVAL_POLICIES[0];

  return (
    <section className="agent-composer-add-section agent-composer-permission-section" aria-label="执行审批权限">
      <small>执行权限 <span>本机全局</span></small>
      <div className="agent-composer-permission-options" role="group" aria-label="Agent 操作审批方式">
        {AGENT_APPROVAL_POLICIES.map((item) => {
          const selected = policy === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={selected}
              aria-label={item.label}
              title={item.summary}
              className={`agent-composer-add-action agent-composer-permission-action${selected ? ' is-selected' : ''}`}
              disabled={disabled}
              onClick={() => onChange(item.id)}
            >
              <span className="agent-composer-permission-check" aria-hidden="true">
                {selected && <WorkspaceIcon name="check" size={13} />}
              </span>
              <span>{item.label}</span>
              {selected && <small>当前</small>}
            </button>
          );
        })}
      </div>
      <small className={policy === 'full' ? 'agent-composer-permission-note is-warning' : 'agent-composer-permission-note'}>
        {active.summary} 新任务生效；已开始的任务保留原审批方式。项目授权与系统沙箱仍有效。
      </small>
    </section>
  );
}
