import type { PluginComponentKind } from '@/packages/contracts/plugin';

type PluginIconProps = { size?: number };

export default function PluginIcon({ size = 16 }: PluginIconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 3.5v3M15 3.5v3M9 17.5v3M15 17.5v3M3.5 9h3M17.5 9h3M3.5 15h3M17.5 15h3" />
      <rect x="6.5" y="6.5" width="11" height="11" rx="3" />
      <path d="M10 10h4M12 8v4M12 14.2v.1" />
    </svg>
  );
}

export const PLUGIN_COMPONENT_LABELS: Record<PluginComponentKind, string> = {
  skills: 'Skills',
  'remote-mcp': 'Remote MCP',
  'host-app': '宿主连接器',
  'local-runtime': '本机运行时',
  hooks: 'Hooks',
  agents: 'Agents',
  commands: 'Commands',
};
