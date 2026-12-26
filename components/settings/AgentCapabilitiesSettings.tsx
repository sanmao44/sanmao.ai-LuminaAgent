'use client';

import AgentApprovalPolicyControl from '@/components/AgentApprovalPolicyControl';
import type { AgentApprovalPolicy } from '@/components/agent-approval-policy';
import McpManager from '@/components/McpManager';
import McpIcon from '@/components/McpIcon';
import PluginMarketManager from '@/components/PluginMarketManager';
import PluginIcon from '@/components/PluginIcon';
import SkillManager from '@/components/SkillManager';
import SkillIcon from '@/components/SkillIcon';
import styles from './AgentCapabilitiesSettings.module.css';

export default function AgentCapabilitiesSettings({ policy, busy, disabled, onChange }: {
  policy: AgentApprovalPolicy;
  busy: boolean;
  disabled?: boolean;
  onChange: (policy: AgentApprovalPolicy) => void;
}) {
  return (
    <div className={styles.panel}>
      <AgentApprovalPolicyControl policy={policy} disabled={busy || disabled} onChange={onChange} />
      <section className={styles.card} aria-labelledby="agent-capability-managers-title">
        <div>
          <h3 id="agent-capability-managers-title">工具、技能与插件</h3>
          <p>在一个入口管理 MCP 连接、文件目录与工具策略，以及 Agent 技能和插件。</p>
        </div>
        <div className={styles.actions}>
          <SkillManager disabled={Boolean(disabled)} icon={<SkillIcon size={16} />} />
          <McpManager disabled={Boolean(disabled)} icon={<McpIcon size={16} />} />
          <PluginMarketManager disabled={Boolean(disabled)} icon={<PluginIcon size={16} />} />
        </div>
      </section>
      <p className={styles.scope}>项目目录、项目文件写入和固定命令授权按项目设置，可在聊天输入区的「项目」菜单中管理。每次任务仍由 Tool Runtime 检查当前授权和审批策略。</p>
    </div>
  );
}
