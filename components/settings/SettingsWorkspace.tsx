'use client';

import WorkspaceIcon, { type WorkspaceIconName } from '@/components/WorkspaceIcon';
import AgentConnectSettings from '@/components/settings/AgentConnectSettings';
import { useId, useState, type ReactNode } from 'react';
import styles from './SettingsWorkspace.module.css';

export type SettingsWorkspaceProps = {
  agentCapabilities: ReactNode;
  preferences: ReactNode;
  network: ReactNode;
  storage: ReactNode;
  backup: ReactNode;
  maintenance: ReactNode;
};

type SettingsCategory = keyof SettingsWorkspaceProps | 'agentConnect';

type CategoryDescription = {
  id: SettingsCategory;
  icon: WorkspaceIconName;
  label: string;
  summary: string;
  title: string;
  description: string;
  saveHint: string;
};

const categories: readonly CategoryDescription[] = [
  {
    id: 'agentCapabilities',
    icon: 'mcp',
    label: '智能体',
    summary: '能力与权限',
    title: '智能体能力与权限',
    description: '集中管理 Agent 的审批方式、连接器、技能和插件。',
    saveHint: '授权按全局或项目范围生效',
  },
  {
    id: 'preferences',
    icon: 'adjust',
    label: '偏好',
    summary: '界面与通知',
    title: '界面与通知',
    description: '调整主题和提示音，让工作环境更顺手。',
    saveHint: '更改后即时生效',
  },
  {
    id: 'network',
    icon: 'globe',
    label: '联网',
    summary: '搜索来源与连接',
    title: '联网搜索',
    description: '查看搜索来源与连接状态，管理备用搜索服务。',
    saveHint: '新 Key 测试成功后自动保存',
  },
  {
    id: 'storage',
    icon: 'storage',
    label: '存储',
    summary: '媒体库位置',
    title: '媒体库与存储',
    description: '统一设置图片、视频和音频的媒体库根目录，并按类型自动分类。',
    saveHint: '修改路径后需要保存',
  },
  {
    id: 'backup',
    icon: 'backup',
    label: '备份',
    summary: '导出与恢复',
    title: '备份与恢复',
    description: '导出工作数据、恢复备份，或查看自动快照。',
    saveHint: '恢复操作会再次确认',
  },
  {
    id: 'maintenance',
    icon: 'maintenance',
    label: '维护',
    summary: '后台服务与日志',
    title: '运行与维护',
    description: '检查后台服务、载入最新代码，并管理生成日志。',
    saveHint: '重启期间页面会暂时断开',
  },
  {
    id: 'agentConnect',
    icon: 'plugin',
    label: '智能体接入',
    summary: 'Codex、Claude 等',
    title: '智能体接入',
    description: '为本机智能体指定模型，按连接授权使用 MCP 服务。',
    saveHint: '扩展权限可随时撤销',
  },
];

export default function SettingsWorkspace(props: SettingsWorkspaceProps) {
  const [activeCategory, setActiveCategory] = useState<SettingsCategory>('preferences');
  const workspaceId = useId();

  return (
    <>
    <header className={styles.pageHeader}><h1>设置</h1></header>
    <div className={styles.workspace}>
      <nav className={styles.navigation} aria-label="设置分类">
        {categories.map((category) => (
          <button
            key={category.id}
            type="button"
            className={styles.navigationButton}
            aria-pressed={activeCategory === category.id}
            aria-controls={`${workspaceId}-${category.id}`}
            onClick={() => setActiveCategory(category.id)}
          >
            <span>{category.label}</span>
            <small>{category.summary}</small>
            <WorkspaceIcon name={category.icon} size={19} />
          </button>
        ))}
      </nav>
      <div className={styles.contentArea}>
        {categories.map((category) => {
          const content = category.id === 'agentConnect'
            ? <AgentConnectSettings active={activeCategory === 'agentConnect'} />
            : category.id === 'agentCapabilities'
              ? props.agentCapabilities
            : props[category.id as keyof SettingsWorkspaceProps];
          return (
          <section
            key={category.id}
            id={`${workspaceId}-${category.id}`}
            className={styles.group}
            aria-labelledby={`${workspaceId}-${category.id}-title`}
            hidden={activeCategory !== category.id}
          >
            <header className={styles.groupHeader}>
              <div>
                <h2 id={`${workspaceId}-${category.id}-title`}>{category.title}</h2>
                <p>{category.description}</p>
              </div>
              <span className={styles.saveHint}>{category.saveHint}</span>
            </header>
            <div className={`${styles.contents} ${category.id === 'preferences' ? styles.preferences : ''}`}>
              {content}
            </div>
          </section>
          );
        })}
      </div>
    </div>
    </>
  );
}
