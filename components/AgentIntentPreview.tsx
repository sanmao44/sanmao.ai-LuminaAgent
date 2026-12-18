import type { AgentIntentPreview as AgentIntentPreviewData } from '@/packages/contracts/planning';

const deliverableLabels: Record<AgentIntentPreviewData['deliverable'], string> = {
  IMAGE: '图片产物',
  TEXT: '文字产物',
  BOTH: '图片与文案',
  CLARIFY: '需要确认',
  OTHER: '通用对话',
};

const modeLabels: Record<AgentIntentPreviewData['mode'], string> = {
  execute: '执行指令',
  ask: '询问',
  discuss: '讨论',
  follow_up: '承接上文',
  unknown: '待进一步判断',
};

const routeLabels: Record<AgentIntentPreviewData['route'], string> = {
  chat: '对话',
  text: '文案',
  image: '图片',
  both: '图片与文案',
  word: 'Word 文档',
  excel: 'Excel 表格',
  ppt: '演示文稿',
  archive: '压缩包',
  file: '文件',
  browser: '浏览器',
  filesystem: '本地文件',
  web: '联网搜索',
  clarify: '澄清问题',
  mcp: 'MCP 能力',
  'native-web': '模型联网',
  skill: '技能',
};

const contextLabels: Record<AgentIntentPreviewData['contextNeed'], string> = {
  none: '无需历史上下文',
  recent: '参考近期对话',
  required: '需要完整相关上下文',
};

const confidenceLabels: Record<AgentIntentPreviewData['confidence'], string> = {
  high: '高',
  medium: '中',
  low: '低',
};

const operationLabels: Record<NonNullable<AgentIntentPreviewData['operation']>, string> = {
  answer: '回答', inspect: '检查', search: '搜索', generate: '生成', edit: '改图', execute: '执行', export: '导出', clarify: '澄清', none: '无操作',
};

const toolLabels: Record<string, string> = {
  chat: '对话模型', 'native-web': '联网搜索', browser: '浏览器', filesystem: '文件系统', 'project-command': '项目命令', mcp: 'MCP', skill: '技能',
  'image-generation': '生图工具', 'image-edit': '改图工具', 'artifact-generation': '文件生成工具', 'local-device': '本机设备工具',
};

export default function AgentIntentPreview({ preview }: { preview: AgentIntentPreviewData }) {
  const deliverable = preview.workProduct === 'software' ? '软件/工具成品' : deliverableLabels[preview.deliverable];
  const mode = modeLabels[preview.mode];

  return (
    <details className="agent-intent-preview">
      <summary>
        <span>本轮理解</span>
        <strong>{deliverable}</strong>
        <span>{mode}</span>
      </summary>
      <div className="agent-intent-preview-details">
        <span><b>规划路径</b>{routeLabels[preview.route]}</span>
        {preview.operation ? <span><b>操作</b>{operationLabels[preview.operation]}</span> : null}
        {preview.tool ? <span><b>主工具</b>{toolLabels[preview.tool] || preview.tool}</span> : null}
        {preview.orderedTools && preview.orderedTools.length > 1 ? <span><b>工具顺序</b>{preview.orderedTools.map(tool => toolLabels[tool] || tool).join(' → ')}</span> : null}
        <span><b>上下文</b>{contextLabels[preview.contextNeed]}</span>
        <span><b>判断置信度</b>{confidenceLabels[preview.confidence]}</span>
        <p><b>判断依据</b><span>{preview.reason}</span></p>
      </div>
    </details>
  );
}
