import WorkspaceIcon from '@/components/WorkspaceIcon';
type McpIconProps = { size?: number };

/** MCP 入口图标：服务节点连接，和技能图标区分开但同为线性风格。 */
export default function McpIcon({ size = 16 }: McpIconProps) {
  return <WorkspaceIcon name="mcp" size={size} />;
}
