import { SANMAO_DOCS_COMMAND, SANMAO_DOCS_SKILL_ID, SANMAO_DOCS_SKILL_NAME, type SanmaoDocsRequest } from '../contracts/sanmao-docs';

export const SANMAO_DOCS_TOPICS = [
  { id: 'commands', title: '命令执行与回执', match: /终端(?:执行)?|命令(?:行|执行|步骤|输出|回执)?|退出码|本地脚本|typecheck|hyperframes|审批|批准运行/i },
  { id: 'skills', title: '技能与 MCP', match: /技能(?:管理|菜单)?|\bskills?\b|\bmcp\b|插件/i },
  { id: 'models', title: '服务商与模型', match: /服务商|模型库|对话模型|换模型|切换模型|决策模型|api\s*key|推理强度/i },
  { id: 'canvas', title: '超级画布与画布助手', match: /超级画布|画布助手|画布\s*agent|画布节点|素材节点|自动应用/i },
  { id: 'delivery', title: '文件交付与下载', match: /交付|产物|成品|预览|下载(?:文件|成品|附件)?|导出(?:文件|pdf)?|pdf|office|html/i },
  { id: 'agent', title: 'Agent 工作流与联网', match: /智能联网|始终联网|关闭联网|联网|网络搜索|直答|续跑|恢复任务|停止任务|会话|主\s*agent|\bagent\b/i },
  { id: 'start', title: '本机启动与数据', match: /快速开始|入门|本机启动|局域网|备份|启动器|保存位置|本地数据|能做什么|有哪些功能|平台功能/i },
] as const;

const platformScope = /平台指南|\bsanmao(?:[.\s-]?ai)?\b|三猫(?:平台|\s*ai)|(?:本|这个|我们的|你们的)平台|超级画布|画布助手|主\s*agent|技能管理|模型库|(?:没|没有|无)有?终端执行工具|\bagent\b.*(?:智能联网|关闭联网|命令步骤)/iu;
const helpIntent = /怎么|怎样|如何|为何|为什么|哪里|哪儿|在哪|是否|能否|能不能|有没有|是什么|区别|支持哪些|找不到|用法|教程|文档|指南|有哪些功能|能做什么|\b(?:how|where|docs?|guide)\b/iu;
const otherIntent = /^(?:请\s*)?(?:别|不要|不必|无需|不用)\s*(?:查|搜)|^(?:请\s*)?(?:只|仅|帮我|给我)?\s*(?:翻译|润色|改写|模仿|对比|创建|制作|执行|运行|生成|渲染|安装|导出)|(?:[,，;；。!?！？]|并且|顺便|然后|接着|同时|再)\s*(?:请\s*)?(?:帮我|给我|直接|实际|替我)?\s*(?:运行|执行|生成|渲染|安装|添加|配置|连接|修改|删除|发布|导出|下载)/iu;
const guideDirectory = /^(?:(?:请\s*)?(?:查看|显示|列出|打开)\s*)?(?:(?:SANMAO(?:[.\s-]?AI)?|三猫)\s*)?(?:平台指南|指南|文档|帮助)?\s*(?:目录|索引)?[。.!！?？]?$/iu;

export function matchSanmaoDocs(question: string) {
  // “在超级画布里怎么添加 MCP” asks about MCP; the surface is just context.
  const subject = question.replace(/(?:在|到)?(?:超级画布|画布助手|主\s*agent)\s*(?:里面|里|中|内|上)\s*/giu, '');
  return SANMAO_DOCS_TOPICS.flatMap((topic, index) => {
    const term = topic.match.exec(subject)?.[0];
    return term ? [{ topic, score: term.length, index }] : [];
  }).sort((a, b) => b.score - a.score || a.index - b.index)[0]?.topic;
}

export function isSanmaoDocsDirectory(question: string) {
  return guideDirectory.test(question);
}

/** Route only recognizable platform help outside explicit invocations. */
export function selectSanmaoDocsRequest(instruction: string, skillId?: unknown): SanmaoDocsRequest | null {
  const text = instruction.trim();
  const prefix = /^(?:用|使用|请用|请使用)\s*「([^「」\n]+)」技能[:：]\s*/u.exec(text);
  const command = /^\/\S+/.exec(text)?.[0];
  const slash = command?.toLowerCase() === SANMAO_DOCS_COMMAND ? command : undefined;
  const selected = typeof skillId === 'string' ? skillId.trim() : '';
  if (selected && selected !== SANMAO_DOCS_SKILL_ID) return null;
  const picked = prefix?.[1] === SANMAO_DOCS_SKILL_NAME;
  const explicit = selected === SANMAO_DOCS_SKILL_ID || picked || Boolean(slash);
  if (!explicit && (prefix || text.length > 280 || /[\r\n`]/u.test(text) || otherIntent.test(text) || !platformScope.test(text)
    || (!isSanmaoDocsDirectory(text) && (!helpIntent.test(text) || !matchSanmaoDocs(text))))) return null;
  const prefixLength = slash?.length ?? (picked ? prefix?.[0].length ?? 0 : 0);
  const question = text.slice(prefixLength).trim().slice(0, 1_000);
  return { question, explicit };
}
