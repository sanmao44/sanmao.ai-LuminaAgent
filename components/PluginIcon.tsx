import WorkspaceIcon from '@/components/WorkspaceIcon';
import type { PluginComponentKind } from '@/packages/contracts/plugin';

type PluginIconProps = { size?: number };

export default function PluginIcon({ size = 16 }: PluginIconProps) {
  return <WorkspaceIcon name="plugin" size={size} />;
}

export const PLUGIN_COMPONENT_LABELS: Record<PluginComponentKind, string> = {
  skills: '技能',
  'remote-mcp': '远程工具',
  'host-app': '宿主连接器',
  'local-runtime': '本机运行时',
  hooks: '钩子',
  agents: '智能体',
  commands: '命令',
};
