export type AgentDeliverable = 'IMAGE' | 'TEXT' | 'BOTH' | 'CLARIFY' | 'OTHER';
export type AgentRequestMode = 'execute' | 'ask' | 'discuss' | 'follow_up' | 'unknown';
import type { CreativeRoute } from '@/packages/contracts/creative';
import type { AgentRequestRoute } from '@/packages/contracts/planning';
import type { AgentInteractionMode } from '@/packages/contracts/planning';
import type { AgentBudgetProfile, AgentDecisionCapability, AgentDecisionOperation, AgentExecutionTarget, AgentStructuredDecision } from '@/packages/contracts/agent-decision';
import { hasExplicitProjectRecoveryRequest, hasExplicitSearchRecoveryRequest } from '../packages/agent-core/execution-recovery-intent';
import { applyAgentInteractionMode } from '../packages/agent-core/interaction-mode';

export type AgentIntentMessage = {
  role?: 'user' | 'assistant' | string;
  content?: string;
  images?: unknown[];
};

export type AgentIntentContext = {
  messages?: AgentIntentMessage[];
  hasReferences?: boolean;
  hasFiles?: boolean;
  interactionMode?: AgentInteractionMode;
  projectWritable?: boolean;
};

export type AgentIntentDecision = {
  deliverable: AgentDeliverable;
  mode: AgentRequestMode;
  label: string;
  summary: string;
  reason: string;
  confidence: 'high' | 'medium' | 'low';
  signals: string[];
  toolExecutionRequired?: boolean;
  structured?: AgentStructuredDecision;
};

const imageLabel = '图片产物';
const textLabel = '文字产物';
const bothLabel = '图片 + 文案';
const clarifyLabel = '需要你选择';
const otherLabel = '通用对话';

// Do not treat the noun "画面" as the verb "画". This distinction matters
// for requests such as "描述一下这个画面", especially when a reference image
// is attached: the requested deliverable is text, not a new image.
// 「画布 / 画板 / 画框」同理是名词：画布上下文里到处是"画布"，不能当成"画"这个动作。
const imageActionPattern = /(?:画(?!面|布|板|框|纸|册|廊)|绘制|描绘|涂鸦|出图|生图|生成图片|生成图像|生成图(?!表|片|像)|制作海报|做海报|做封面图|做宣传图|生成海报|生成封面|生成插画|生成效果图|改图|修图|重绘|换背景|扩图|抠图|配图|配(?:一|两|几|\d+)?张|渲染|可视化|视觉化|image|picture|poster|illustration|render|visualize)/i;
const imageBatchPattern = /(?:套图|详情图|商品详情(?:页)?图|批量生图|批量出图|一套图|一组图|系列图|多张图|多张图片|组图|batch)/i;
const imageTargetPattern = /(?:图片|图像|画面|海报|封面图|封面|插画|插图|漫画|头像|壁纸|表情包|图标|logo|banner|配图|信息图|概念图|效果图|宣传图|广告图|主视觉|场景图|吉祥物|IP形象|设计稿|设计图|mascot|image|picture|poster|cover|illustration|avatar|wallpaper|icon)/i;
const imageEditPattern = /(?:修改|调整|改一下|改成|改为|换成|替换为|替换|变成|变为|变作|重绘|重制|修图|换背景|去掉|加上|增加|减少|保持主体|延续|继续|再来|更高级|更年轻|更简洁|优化构图|强化光线|调整色彩)/i;
const contextualImageQuantityEditPattern = /(?:画面|图中|图片|图像|照片|场景)[^。！？?!]{0,16}(?:多(?:几|一些|一点)|少(?:几|一些|一点))/i;
/*
 * Colloquial visual edits often omit the verb-object grammar used by the
 * formal commands above: “换个美女角色，换个色调”. Keep this as one shared
 * speech-act rule so the Canvas dock and the server choose the same image
 * capability. Requiring a visual target avoids treating a bare “换个” as an
 * edit request.
 */
const colloquialImageEditPattern = /(?:换(?:个|一个|一位|一套)|改(?:个|一个)|换用)[^，。！？?!]{0,20}(?:角色|人物|主体|色调|色彩|颜色|配色|风格|背景|构图|姿势|动作|服装|衣服|发型|场景|镜头|光线|氛围|材质|布局)/i;
const textArtifactPattern = /(?:文案|标题|正文|文章|脚本|口播|广告语|宣传语|配文|简介|描述|提示词|prompt|代码|程序|报告|方案|清单|表格|摘要|总结|翻译|邮件|回复|文字|方向|创意|灵感|思路|markdown|json|csv|html|css)/i;
const longTextArtifactPattern = /(?:脚本|分镜|镜头|对白|音效|场景调度|章节|正文|故事|报告|方案|清单|markdown|json|csv|html|css|svg|javascript|typescript|代码|程序|代码块|<!doctype|<svg|<html|```)/i;
const assetDiscoveryActionPattern = /(?:扫描|盘点|清点|遍历|筛选|挑选|挑出|选出|找出|列出|查看|分析|识别|整理|检查|扫描|inventory|catalog|inspect|filter|select)/i;
const assetDiscoveryTargetPattern = /(?:素材|媒体|图片|图像|照片|视频|音频|片段|asset|media|image|video)/i;
const assetDiscoveryLocationPattern = /(?:目录|文件夹|路径|本地文件|本地素材|素材盘|文件系统|工作区|workspace|folder|directory|local\s+files?)/i;
const assetDiscoverySelectionPattern = /(?:可用|能用|有效|合适|适合|排除|挑选|筛选|说明.{0,12}(?:原因|理由)|为什么.{0,12}排除)/i;
// Office / 可下载文档类交付物。出现这些词时用户要的是一份文档，而不是一张图：
// 「做一个 word 简历模板」这类说法会命中下面的“做一个…”弱信号，必须让文档交付优先。
const documentDeliverablePattern = /(?:word|docx|excel|xlsx|ppt|pptx|pdf|文档|文件|简历|报告|周报|日报|月报|纪要|会议记录|总结|汇报|方案|合同|论文|说明书|手册|报表|台账|数据表|幻灯片|演示文稿|演示|deck|模板|自我介绍|报价单|排期表|计划表|预算表|申请表|邀请函|感谢信|演讲稿|发言稿|致辞|问卷)/i;
const textActionPattern = /(?:写|撰写|改写|重写|润色|扩写|缩写|概括|总结|翻译|起|想|生成|整理|提取|反推|解释|分析|比较|输出|提供|列出|优化).{0,48}(?:文案|标题|正文|文章|脚本|口播|广告语|宣传语|配文|简介|描述|提示词|prompt|代码|程序|报告|方案|清单|表格|摘要|文字)/i;
const promptOnlyPattern = /(?:提示词|提示语|prompt)/i;
const promptActionPattern = /(?:写|生成|制作|创建|设计|优化|改写|改成|改为|调整|换成|润色|反推|提取|翻译|解释|给我|提供|输出|返回|整理|补全|扩写|只要|只需|仅需|只输出|仅输出|只提供|仅提供|需要的是)/i;
const separateCopyPattern = /(?:另外|再|同时|并且|并|以及|配套|附上|额外).{0,36}(?:给我|提供|写|输出|来).{0,20}(?:文案|标题|配文|广告语|宣传语|脚本|文字)/i;
const embeddedTextPattern = /(?:图上|图片上|海报上|封面上|画面中|带(?:上|有)|加入|写着|写上).{0,28}(?:文字|标题|文案|字样|slogan|口号)/i;
// “去掉画面中的文字”是图片编辑动作；不能因为出现“文字”就路由成文字交付。
const imageTextRemovalPattern = /(?:去掉|删除|移除|擦除).{0,12}(?:画面|图片|海报|图像).{0,8}(?:文字|字样|标题)/i;
// 视觉名词后面如果紧跟“文案/标题/描述”等文字交付，用户要的是文字，
// 不是把这些名词重新生成成图片。中间不跨句，避免误伤“做一张海报，再给三条文案”。
const visualTextArtifactPattern = /(?:图片|图像|海报|封面|插画|插图|漫画|头像|壁纸|宣传图|广告图|主视觉|配图|信息图|概念图|效果图|视觉稿|banner|poster|cover)[^，。！？!?；;]{0,12}(?:文案|标题|描述|说明|提示词|提示语|prompt|配文|方案)/i;
const writeForVisualPattern = /(?:给|为|帮).{0,10}(?:图片|图像|海报|封面|插画|宣传图|广告图)[^，。！？!?；;]{0,12}(?:写|生成|优化|提供|输出|整理).{0,12}(?:文案|标题|描述|说明|提示词|prompt|配文)/i;
const questionOrAnalysisPattern = /(?:为什么|怎么做|如何做|教程|步骤|方法|技巧|解释|分析|比较|建议|了解|是什么|是否|能不能|可以吗|吗[？?]?$|[？?]$)/i;
const imageMetadataQuestionPattern = /(?:这张|这幅|该图|这张图|这幅图|图片|图像|结果|刚才|上一张).{0,36}(?:用什么|哪个|哪种|什么模型|模型名称|模型型号|服务商|供应商|参数|尺寸|比例|来源|生成记录|生成时间|生成信息)/i;
const visualInspectionPattern = /(?:描述|介绍|分析|识别|辨认|观察|审视|点评|评价|看看|看一看).{0,18}(?:这张|这幅|图片|图像|照片|图中|图里|画面|主体|内容|场景|物体|人物|角色|车型|车辆|image|picture|photo|frame|scene)|(?:这张图|这幅图|图中|图里|图片|图像|照片|画面).{0,28}(?:是什么|有什么|有哪些|是谁|哪款|哪个品牌|什么品牌|什么车型|描述|分析|识别|辨认)|(?:这是什么|这是什么东西|这是什么车|这是谁|是什么品牌|哪款车|what(?:'s| is) (?:in|this)|describe (?:the|this) (?:image|picture|photo|frame)|analy[sz]e (?:the|this) (?:image|picture|photo|frame)|identify (?:the|this) (?:image|picture|photo|object)|(?:review|suggestions?) (?:for|about) (?:the|this) (?:image|picture|photo|design))/iu;
const visualAdvicePattern = /(?:修改|调整|优化|改进|设计).{0,12}建议|(?:这张|图片|画面|图像|照片|图中).{0,20}(?:建议|点评|评价)/iu;
const vagueCreativePattern = /(?:帮我|给我|请|我要|我想要|麻烦|来|做|搞|弄|生成|制作|创建|设计).{0,16}(?:宣传|推广|营销|广告|活动|新品|内容|方案|套|东西)(?:吧|呢|呀|啊)?$/i;
const vagueFollowUpPattern = /^(?:继续|再来一个|再来一版|再来几版|这个再|这张再|按刚才|按照刚才|基于这个|基于这张|把它|它再|再短一点|再详细一点|更高级一点|更年轻一点|更简洁一点|优化一下|改一下|换一下|调整一下)/i;
const directImageDeliveryCommandPattern = /^(?:(?:请|现在|直接|赶紧|快点|马上|立刻|尽快)\s*)?(?:(?:你)?给我|我(?:(?:(?:都)?说了|叫你(?:直接)?给我)\s*[，,]?\s*)?(?:我)?(?:就)?要|我想要|我叫你(?:直接)?给我|帮我)\s*(?:(?:赶紧|快点|马上|立刻|尽快|现在)\s*)?(?:生图|出图|生成(?:一张)?(?:图片?|图像|图)|画(?:图|一张图)|(?:一张)?(?:图片|图像|图))\s*(?:吧|啊|呀|呢)?[!！。.\s]*$/iu;
function containsDirectImageDeliveryCommand(input: string) {
  return input.split(/[，,。！？!?；;]/u).some((clause) => directImageDeliveryCommandPattern.test(clause.trim()));
}
const shortImageOfferAcceptancePattern = /^(?:(?:快点|赶紧|马上|立刻|现在|继续|就按这个|照做|别废话|快|好|好的|行|可以)(?:[，,、!！。.…\s]*(?:快点|赶紧|马上|立刻|现在|继续))*)[!！。.…\s]*$/iu;
const imageGenerationOfferPattern = /(?:我(?:可以|能|会|马上|现在就)|可以为你|我可以为你)[^。！？!?]{0,72}(?:生图|出图|生成(?:一张)?(?:图片?|图像|图)?)/iu;
const imageCorrectionFeedbackPattern = /(?:不是|不对|不符合|不满意|没理解|没懂)[^。！？!?]{0,120}(?:要(?:的是)?|想要|希望|改成|改为|更像|做成|变成)/iu;

// 先判断用户的“请求模式”，再判断交付物。这里识别的是句子的言语行为
// （询问、讨论、执行、承接上一轮），而不是把某个功能词直接映射到工具。
// 这层是图片、文件、联网、MCP 和 Skill 路由共用的安全闸门。
const capabilityQuestionPattern = /^(?:(?:你|您)?\s*(?:能否|能不能|能|可以|支持|会不会|会).{0,96}(?:吗|么|呢)|.*(?:能做什么|可以做什么|支持什么|有哪些能力|有什么能力|干啥|干什么|做啥|做什么|干哪些|做哪些|会什么|懂什么|能提供什么|能帮我做什么|能帮我干什么)|(?:(?:你|您|助手|系统)\s*)?(?:目前|当前|现在|现阶段)?\s*(?:(?:能否|能不能|能|可以|支持|会不会|会)\s*)?(?:生成|制作|创建|做|创作)?\s*(?:pptx?|幻灯片|演示文稿|word|excel|表格|文档|文件|图片|生图|改图|浏览器|mcp|技能|画布|模型|视频|音频|代码|zip|压缩包).{0,40}(?:能力|创作能力|支持|可用|能生成|吗|么|呢|如何|怎么样|怎样))(?:[？?。!！]*)$/i;
const taskLeadPattern = /^(?:请(?!问)|麻烦(?!问)|帮我|给我|给我们|替我|为我|我想(?:要|让你|生成|制作|创建|写|改写|润色|总结|翻译|分析|描述|搜索|打开|执行)|我(?:要|需要)(?!了解|知道|确认|咨询|问|弄清楚)|需要你|直接|开始|继续|再来|按照刚才|基于这个|把它|将其)/i;
const taskVerbPattern = /(?:生成|制作|创建|写|撰写|改写|润色|总结|翻译|分析|解释|描述|列出|整理|提取|搜索|查询|打开|访问|点击|填写|提交|下载|导出|保存|读取|修改|删除|运行|部署|打包|压缩|渲染|绘制|安装|接入|连接|导入|生图|出图)/i;
const projectImplementationRequestPattern = /(?:^|[。！？!?；;\n])\s*(?:(?:我希望|我想|我需要|请|麻烦|直接|帮我|替我|给我|需要你)\s*)?(?:(?:把|将)\s*)?(?:我的|当前|这个|本)?\s*(?:Agent|智能体|编程)?\s*(?:平台|系统|项目|代码库|仓库|软件|程序|应用|工具|网站)\s*.{0,40}?(?:打造|改造|升级|增强|完善|优化|修复|重构|补齐|落地|实现|开发)/iu;
const localInspectionTargetPattern = /(?:本地文件|文件夹|目录|项目(?:文件|目录|里|中|首页)|(?:(?:本地|当前|这个|本|选中(?:的)?)项目)(?:的|中|里)?(?:代码|仓库|构建|测试|脚本|依赖|报错|错误|源码)|代码库|本地代码|文件系统|工作区|workspace|filesystem|file system|[a-z]:[\\/]|\S\.(?:json|csv|xml|yaml|yml|html|css|scss|js|jsx|ts|tsx|mjs|cjs|ps1|sh|md|txt))/i;
const localInspectionActionPattern = /(?:读取|查看|列出|分析|搜索|找到|找出|定位|追踪|给出|说明|检查|调用链|行号|原文)/i;
const questionShapePattern = /^(?:为什么|怎么(?:做|办)|如何|什么是|是什么|能否|能不能|是否|可以吗|支持吗|请问|告诉我|解释一下|分析一下|比较一下|建议一下|你觉得).*[？?]?$|[？?]$/i;
// A perspective question can be a creative execution request: its grammar is
// interrogative, but it asks the assistant to perform a voice or viewpoint.
// Keep this speech-act rule in the shared intent boundary so Skill and web
// routing do not grow separate keyword exceptions.
const creativeSimulationPattern = /^(?:(?:如果|假如|倘若|要是).{0,96}(?:会怎么说|会如何说|会怎样说|会怎么写|会如何评论|会怎样评论|会如何回应|会怎么看|会如何看).{0,48}|.{0,96}(?:会怎么说|会如何说|会怎样说|会怎么写|会如何评论|会怎样评论|会如何回应|会怎么看|会如何看).{0,48})[？?]?$/i;

/**
 * Capability questions are a speech act, not an execution request. Keep the
 * colloquial forms here so every downstream router shares the same decision
 * instead of growing separate keyword lists.
 */
export function isCapabilityQuestion(input: string) {
  const text = clean(input);
  return capabilityQuestionPattern.test(text)
    || /^(?:请问)?(?:你|您|助手|系统)?(?:目前|当前|现在)?(?:能否|能不能|能|可以|支持|会不会|会)?(?:联网搜索|联网|连网|搜索)(?:功能|能力|服务)?(?:支持吗|可用吗|如何|怎么样|怎样|吗|么|呢)[？?。!！]*$/u.test(text)
    || /^(?:请问)?(?:你|您|当前助手|本平台|系统)(?:目前|当前|现在)?(?:是|用的|使用的|的)?(?:什么版本|哪个版本|版本是多少|版本号是多少)[？?。!！]*$/u.test(text)
    || /^(?:(?:帮我|请)?(?:看一下|看看|检查|确认)?(?:当前|现在)?)(?:联网|连网|搜索|联网搜索)(?:设置|功能|开关)?(?:是否|有没有|已)?(?:打开|开启|启用|关闭|可用)(?:了吗|了|吗)?[？?。!！]*$/u.test(text);
}

/**
 * A capability word is not an execution frame. The frame has to be visible in
 * the sentence: an imperative/request lead, a direct action lead, a
 * context-to-action construction (“基于这张图生成…”), or an explicit
 * delegation (“创意交给你”). This is intentionally structural: a sentence
 * such as “我的默认生图模型已经设置” contains the capability noun but has
 * no request frame, so it cannot authorize a side effect.
 */
const directTaskLeadPattern = /^(?:生成|制作|创建|写|撰写|改写|润色|总结|翻译|分析|解释|描述|列出|整理|提取|搜索|查询|打开|访问|点击|填写|提交|下载|导出|保存|读取|修改|删除|运行|调用|部署|打包|压缩|渲染|绘制|优化|改|换|去掉|安装|接入|连接|导入|生图|出图|做|出(?:个|一张|张)?|来(?:个|一张|张)?|画(?!面|布|板|框|纸|册|廊))(?=\s|[一二三四五六七八九十百千万\d个只条张幅份位篇猫狗鱼鸟图画字构背景文字\u4e00-\u9fff])/i;
// Keep English browser commands structural and sentence-initial. A broad
// English verb search would turn questions such as "Can you open this?" into
// side-effect requests because the legacy task-verb matcher is intentionally
// optimized for Chinese commands.
const englishBrowserTaskLeadPattern = /^(?:please\s+)?(?:open|visit|go\s+to|navigate\s+to)\s+\S/i;
const contextualTaskPattern = /^(?:根据|按照|基于|用|按|把|将).{0,80}(?:生成|制作|创建|写|撰写|改写|润色|总结|翻译|分析|解释|描述|列出|整理|提取|搜索|查询|打开|访问|点击|填写|提交|下载|导出|保存|读取|修改|删除|运行|部署|打包|压缩|渲染|绘制|生图|出图|改成|改为|换成|替换为|变成|变为)/i;
const mcpUseLeadPattern = /^(?:(?:请|直接|帮我|麻烦|你)\s*)*(?:调用|使用|用|通过)\s*(?:平台|已(?:经)?(?:接入|连接|安装|启用)的?|现有的?|本轮的?|我的)?\s*(?:mcp\b|model\s+context\s+protocol\b|连接器|已连接服务)/i;
const mcpUsageQuestionPattern = /^(?:(?:请问\s*)?(?:什么是|如何|怎么|怎样|为什么|能否|能不能|是否)|(?:请\s*|帮我\s*)?(?:解释|介绍)|我(?:只是)?想(?:了解|知道))[^.!！。]{0,100}\bmcp\b|^\s*mcp\s*(?:是什么|有什么用途|有何用途|怎么用|如何使用)/i;
const mcpManageTarget = '(?:\\bmcp\\b|model\\s+context\\s+protocol|远程服务|外部服务|工具服务|服务(?!器|端)|\\bserver\\b)';
const mcpManageLead = '^(?:(?:请|帮我|麻烦|给我|直接)\\s*)*';
const mcpManageVerb = '(?:安装|接入|接个|连上|连接|添加|新增|删除|移除|删掉|断开|停用|启用|配置)';
const mcpServiceActionPattern = new RegExp(`${mcpManageLead}(?:${mcpManageVerb}[^，。！？?]{0,32}${mcpManageTarget}|(?:把|将|给)[^，。！？?]{0,32}${mcpManageTarget}[^，。！？?]{0,12}(?:${mcpManageVerb}|自检|检测|测试))`, 'i');
const mcpServiceInspectionPattern = new RegExp(`${mcpManageLead}(?:看看|看一下|查看|列出|检查|自检|检测|测试)[^，。！？?]{0,32}${mcpManageTarget}(?:\\s*(?:服务|连接器|配置|工具(?:列表)?|清单|状态|有没有|是否可用))?\\s*[。.!！?？]*$`, 'i');

export function isExplicitMcpUse(text: string) {
  return mcpUseLeadPattern.test(text);
}

export function isMcpUsageQuestion(text: string) {
  return mcpUsageQuestionPattern.test(text);
}

export function isMcpServiceManagementInstruction(text: string) {
  return !isMcpUsageQuestion(text) && (mcpServiceActionPattern.test(text) || mcpServiceInspectionPattern.test(text));
}

const delegatedTaskPattern = /^我(?:只(?:说|提供|给你|告诉你)|仅(?:说|提供|给你|告诉你)).{0,32}(?:目标|要求|想法|描述).{0,32}(?:交给你|由你|你来)/i;
const declarativeStatePattern = /^(?:(?:我|我的|当前|默认|系统|助手|模型|他|她|它|刚才|上一轮|这次)[^！？?!]{0,96}(?:已经|已|正在|尚未|还没|没有|没|并未|并没有|不需要|不该|误|错误地|居然|竟然|自动|擅自|设置|配置|启用|接入|连接|开启|关闭|完成|失败|报错|生效|调用了|使用了|生成了|生图了|出图了)[^！？?!]{0,96})$/i;
const unwantedActionReportPattern = /^(?:我(?:没有|没|并未|并没有)[^！？?!]{0,40}(?:生图|出图|生成图片|图片需求)|(?:他|她|它|系统|助手|模型|刚才|上一轮)[^！？?!]{0,60}(?:误|错误地|居然|竟然|自动|擅自|给我|替我|帮我)[^！？?!]{0,80}(?:生图|出图|生成图片|调用|执行))/i;

/** Discussion of an action never authorizes replaying the action. */
export function isAgentFeedback(text: string) {
  if (hasExplicitSearchRecoveryRequest(text) || hasExplicitProjectRecoveryRequest(text)) return false;
  const action = /(?:联网|连网|上网|搜|查资料|去查|连什么网|连啥网|调用工具|打开浏览器)/u;
  const aboutAction = /^(?:请问|我想知道)?(?:你|您|助手|系统|它|他)?(?:刚才|刚刚|现在|目前|当前|这次|上一轮)?(?:到底|又|还)?(?:谁让|谁叫|怎么|为什么|为何|干嘛|凭什么|为啥|是不是|还要|非得|需要|非要|老是|总是|一直|擅自|自动|在干什么|连什么网)/u;
  const objection = /(?:我|用户).{0,6}(?:没|没有|从没|并未|未曾)(?:要求|让|叫|要|说|请|指示|授权)/u;
  const relation = /^(?:这|那).{0,16}(?:跟|和|与).{0,24}(?:关系|相干|关联)/u;
  const discussion = /^(?:请(?:你)?|帮我)?(?:解释(?:一下)?|说明(?:一下)?|介绍(?:一下)?|什么是|讨论)?(?:联网搜索|搜索|联网|连网|上网)(?:(?:功能|结果|模式|工具|引擎|服务)(?:有何|什么|是|怎么|如何|为什么|为何|能否|有什么|失败|出错|没用|不行|有用)|是什么意思|有什么(?:用|意义)|怎么(?:用|开|关|收费)|为什么(?:这么|那么|会|要|又)|会不会(?:收费|联网)|失败|出错|没用|不行|[？?。!！]|$)/u;
  const reportedRequest = /^(?:我|用户)(?:之前|刚才|先前|上次)?(?:有|曾经|真的)?(?:说过?|要求|让你|叫你|请求).{0,48}(?:吗|么|没|没有)[？?。!！]*$/u;
  return discussion.test(text) || relation.test(text) || reportedRequest.test(text) || (action.test(text) && (aboutAction.test(text) || objection.test(text)))
    || /^(?:你|您|助手|系统|它|他).{0,16}(?:怎么|为什么|为啥|到底|总是|又|一直|什么都|啥都).{0,12}(?:不会|不行|不懂|做不了|不能|没做|搞错|弄错|失败|没用|在干什么|在做什么)/u.test(text)
    || /^(?:why (?:did|do|are|would) you |i (?:did not|didn['’]t|never) ask (?:you )?to ).{0,32}(?:search|browse|look up|go online)/iu.test(text);
}

export function isCreativeSimulation(text: string) {
  return creativeSimulationPattern.test(text);
}

function hasExplicitExecutionFrame(text: string) {
  if (declarativeStatePattern.test(text) || unwantedActionReportPattern.test(text)) return false;
  return taskLeadPattern.test(text)
    || directTaskLeadPattern.test(text)
    || englishBrowserTaskLeadPattern.test(text)
    || contextualTaskPattern.test(text)
    || isExplicitMcpUse(text)
    || isMcpServiceManagementInstruction(text)
    || hasExplicitSearchRecoveryRequest(text)
    || hasExplicitProjectRecoveryRequest(text)
    || projectImplementationRequestPattern.test(text)
    || delegatedTaskPattern.test(text)
    || taskVerbPattern.test(text)
    || (localInspectionTargetPattern.test(text) && localInspectionActionPattern.test(text));
}

function isNonExecutableStatement(text: string) {
  return declarativeStatePattern.test(text) || unwantedActionReportPattern.test(text);
}

/**
 * Infer the user's speech act before selecting a deliverable or tool.
 * A feature noun is never sufficient to authorize execution by itself.
 */
export function inferAgentRequestMode(input: string): AgentRequestMode {
  const text = clean(input);
  if (!text) return 'unknown';
  if (vagueFollowUpPattern.test(text) && text.length <= 32) return 'follow_up';

  const capabilityQuestion = isCapabilityQuestion(text);
  const genericQuestion = questionShapePattern.test(text)
    || /^(?:请问|麻烦问一下|我想(?:了解|知道|确认)|我要(?:了解|知道|确认)|我需要(?:了解|知道|确认)|帮我(?:了解|确认|弄清楚)).*[？?]?$/.test(text);
  const explicitTask = hasExplicitExecutionFrame(text);
  // A capability-leading question that merely contains an action verb is
  // still a question. A concrete imperative followed by “可以吗？” is the
  // opposite: it is an execution request asking for confirmation.
  // “你能帮我打开网页吗？” must not become a browser command. An imperative
  // lead such as “请帮我打开网页，可以吗？” is the explicit exception.
  if (capabilityQuestion || isMcpUsageQuestion(text) || isAgentFeedback(text)) return 'ask';
  if (/^(?:请问\s*)?(?:怎么|怎样|如何|为什么|为何|教我怎么|how (?:do i|to)\b)/iu.test(text)
    && !/(?:[,，。；;]\s*)(?:请|帮我|再帮我|给我|麻烦|直接|并|然后)/u.test(text)) return 'ask';
  if (isCreativeSimulation(text)) return 'execute';
  if (genericQuestion && !explicitTask && !taskLeadPattern.test(text)) return 'ask';

  if (explicitTask) return 'execute';
  if (/(?:分析|比较|评估|讨论|解释|说明|原因|方案|思路|建议)/i.test(text)) return 'discuss';
  return 'unknown';
}

function clean(value: unknown) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

/** Scope routing to a request outside the pasted material; keep its body for the model. */
export function inspectLongTextArtifact(input: string) {
  const text = String(input || '').replace(/\r\n?/g, '\n').trim();
  if (text.length < 1000 && text.split('\n', 19).length <= 18) return null;
  if (!longTextArtifactPattern.test(text) && !/^ {0,3}(?:#{1,6}\s|>|\||~~~)/mu.test(text)) return null;

  const lines = text.split('\n');
  const leading = lines[0].split(/(?<!\d)[:：]/u, 1)[0].trim();
  // A single detailed imperative is not a pasted document by length alone.
  if (lines.length === 1 && leading.length > 240 && (taskLeadPattern.test(leading) || directTaskLeadPattern.test(leading))) return null;
  const last = lines.at(-1)?.trim() || '';
  const outside = [leading];
  if (last.length <= 240 && lines.length > 2 && !lines.at(-2)?.trim()) {
    // An unfinished fence or HTML/SVG document still owns its final line.
    const materialLines = lines.slice(0, -1);
    let fence = '';
    for (const line of materialLines) {
      const marker = /^ {0,3}(\x60{3,}|~{3,})(.*)$/u.exec(line);
      if (!marker) continue;
      if (!fence) fence = marker[1];
      else if (marker[1].startsWith(fence) && !marker[2].trim()) fence = '';
    }
    const material = materialLines.join('\n').trimEnd();
    if (!fence && (!/^\s*<(?:!doctype|html|svg|\?xml)\b/imu.test(material) || /<\/(?:html|svg)>\s*$/iu.test(material))) outside.push(last);
  }
  // A verb somewhere inside a paragraph isn't enough to make it a request.
  // Reuse the existing speech-act leads only at these short outer boundaries.
  const candidates = outside.filter((line) => line && line.length <= 240).map((line) => ({ line, image: imageTurnEvidence(line, false) }));
  const instruction = candidates.filter(({ line, image }) => image.currentImageAction || image.blocked
    || (!isNonExecutableStatement(line) && (taskLeadPattern.test(line) || directTaskLeadPattern.test(line)
      || contextualTaskPattern.test(line) || delegatedTaskPattern.test(line) || englishBrowserTaskLeadPattern.test(line)
      || /^(?:please\s+)?(?:summari[sz]e|translate|rewrite|explain|analy[sz]e|convert|export|save|create|generate|write)\s+\S/i.test(line))))
    .map(({ line }) => line).join('；');
  const imageInstruction = candidates.some(({ image }) => image.blocked) ? '' : candidates.find(({ image }) => image.currentImageAction)?.line || '';
  return { text, instruction, imageInstruction };
}

function isPromptInputForImage(value: string) {
  const prompt = value.search(promptOnlyPattern);
  const promptMatch = prompt >= 0 ? value.slice(prompt).match(promptOnlyPattern) : null;
  if (prompt < 0 || !promptMatch) return false;
  const beforePrompt = value.slice(0, prompt);
  const afterPrompt = value.slice(prompt + promptMatch[0].length);
  return /(?:用|使用|按照|根据|基于|拿|把|将).{0,40}$/i.test(beforePrompt)
    && /^\s*(?:来|直接)?\s*(?:(?:生成|制作|创建|绘制|画|渲染).{0,32}(?:图片|图像|图|海报|封面|插画|配图|poster|image|picture)|出图|生图)/i.test(afterPrompt);
}

function hasPromptRequest(value: string) {
  if (!promptOnlyPattern.test(value)) return false;
  const prompt = value.search(promptOnlyPattern);
  const promptMatch = prompt >= 0 ? value.slice(prompt).match(promptOnlyPattern) : null;
  const beforePrompt = prompt >= 0 ? value.slice(0, prompt) : '';
  const afterPrompt = prompt >= 0 ? value.slice(prompt + (promptMatch?.[0].length || 0)) : '';
  const asksForPromptBeforeNoun = /(?:写|生成|制作|创建|设计|优化|改写|改成|改为|调整|换成|润色|反推|提取|翻译|解释|给我|提供|输出|返回|整理|补全|扩写|只要|只需|仅需|只输出|仅输出|只提供|仅提供|需要的是|我(?:只是)?(?:要|想要|需要)|帮我(?:出|写|生成|制作|整理|优化|改写|提供|输出|来)).{0,72}$/i.test(beforePrompt);
  if (asksForPromptBeforeNoun) return true;

  // “用这个提示词生成图片” uses the prompt as an input; it does not ask
  // for prompt text. Do not let the verb after “提示词” reverse the object.
  if (isPromptInputForImage(value)) return false;

  return /^(?:\s*(?:怎么|如何|是什么|怎么写|如何写|写|生成|制作|创建|设计|优化|改写|改成|改为|调整|换成|润色|反推|提取|翻译|解释|输出|返回|提供|整理)|.{0,24}(?:给我|发我|写出来|输出|提供|就行|即可))/i.test(afterPrompt);
}

function rejectsImageOutput(value: string) {
  return /(?:不要|无需|不用|不需要|别|勿|暂不|先不|不要再)\s*(?:(?:直接|现在|本轮|实际|真的)\s*)*(?:出图|生图|生成(?:[^，。！？!?;；]{0,8})?(?:图片|图像|图|海报|图形)|实际图片|实图|画图|绘图|图片|图像)/i.test(value)
    || /(?:出图|生图|生成(?:[^，。！？!?;；]{0,8})?(?:图片|图像|图|海报|图形)|画图|绘图|实际图片|实图).{0,32}(?:不要|无需|不用|不需要|别|勿|暂不|先不)/i.test(value);
}

function defersImageOutput(value: string) {
  return /(?:等(?:我|用户)?(?:确认|批准|同意)|(?:确认|批准|同意|满意)(?:一下)?(?:后|之后|了再)|(?:等我|待我).{0,16}(?:确认|批准|同意).{0,16}(?:再)?(?:出图|生图|生成)|(?:出图|生图|生成(?:图片|图像|图|海报)).{0,16}(?:等我|待我).{0,16}(?:确认|批准|同意)|(?:after|until)\s+(?:i|my)\s*(?:approve|confirm|approval|confirmation))/i.test(value);
}

function hasImageExecutionAction(value: string) {
  return imageActionPattern.test(value)
    || /(?:生成|制作|创建|绘制|画|做|渲染).{0,28}(?:一张|一幅|一个|个|张|幅)?(?:图片|图像|图|海报|封面|插画|配图|视觉|poster|image|picture)/i.test(value);
}

function hasIndependentPromptAndImageRequest(value: string) {
  if (!hasPromptRequest(value) || rejectsImageOutput(value) || defersImageOutput(value)) return false;
  const match = value.match(/(?:提示词|提示语|prompt)/i);
  if (!match || match.index === undefined) return false;
  const before = value.slice(0, match.index);
  const after = value.slice(match.index + match[0].length);
  const promptContentBefore = /(?:用于|用来|适合|能直接|可直接|直接用于|生图|出图)\s*(?:的)?\s*$/i.test(before);
  const promptDescribesImage = /(?:生图|出图|图片|图像|海报|封面|插画|配图)(?:生成)?(?:使用的|用的|的)?\s*$/i.test(before);
  const beforeIsImageAction = !promptContentBefore && !promptDescribesImage && hasImageExecutionAction(before);
  const afterHasConnector = /(?:并(?:且)?|然后|之后|接着|随后|再|同时|顺便|以及|附上|配套|按(?:它|这条|此)|用(?:它|这条|此)).{0,72}(?:出图|生图|生成|制作|创建|绘制|画|做|渲染)/i.test(after);
  const clauses = value.split(/[，,。！？!?；;]/u).map((clause) => clause.trim()).filter(Boolean);
  const promptClause = clauses.findIndex((clause) => /(?:提示词|提示语|prompt)/i.test(clause));
  const independentClauseImage = clauses.some((clause, index) => index !== promptClause
    && hasImageExecutionAction(clause)
    && !/^(?:要求|用于|用来|适合|内容(?:是|为)?|描述(?:为)?|意思是|指的是)/i.test(clause));
  return beforeIsImageAction || afterHasConnector || independentClauseImage;
}

/**
 * A prompt is a text deliverable even when it contains image-generation words.
 * This shared speech-act predicate is consumed by both the Agent router and
 * Canvas capability gates so a selected image cannot upgrade a prompt rewrite
 * into an image side effect.
 */
export function isPromptOnlyRequest(input: string) {
  const value = clean(input);
  if (!hasPromptRequest(value)) return false;
  if (hasIndependentPromptAndImageRequest(value)) return false;
  return true;
}

/** True when attached pixels are needed to answer the user's visual question. */
export function requestsImageUnderstanding(input: string) {
  if (!clean(input)) return true; // An image-only turn asks the Agent to inspect the attachment by default.
  const text = imageTurnEvidence(input, true).instruction;
  if (!text || isPromptOnlyRequest(text) || containsDirectImageDeliveryCommand(text)
    || imageMetadataQuestionPattern.test(text)) return false;
  if (visualAdvicePattern.test(text)) return true;
  if (isImageEditRequest(text)) return false;
  return visualInspectionPattern.test(text)
    || /^(?:分析|描述|介绍|识别|辨认|看看|看一看|评价|点评)(?:一下|下)?[。！？?]*$/iu.test(text.trim());
}

/**
 * Detect an explicit request to inspect an authorized local asset directory.
 * This is deliberately stricter than the image classifier: mentioning
 * "生图" or "图片" is content, not permission to read a directory.
 */
export function likelyAssetDiscoveryRequest(input: string) {
  const text = clean(input);
  if (!text || isNonExecutableStatement(text)) return false;
  const mode = inferAgentRequestMode(text);
  if (mode === 'ask' || mode === 'discuss') return false;
  if (isPromptOnlyRequest(text)) return false;
  if (/(?:写|撰写|生成|创建|实现|提供).{0,28}(?:脚本|代码|程序|工具)/i.test(text)) return false;
  if (!assetDiscoveryActionPattern.test(text) || !assetDiscoveryTargetPattern.test(text)) return false;
  return assetDiscoveryLocationPattern.test(text) || assetDiscoverySelectionPattern.test(text);
}

/** Shared visual-edit signal for UI routing and server capability selection. */
export function isImageEditRequest(input: string) {
  const text = clean(input);
  return imageEditPattern.test(text)
    || colloquialImageEditPattern.test(text)
    || contextualImageQuantityEditPattern.test(text);
}

function latestMessageWithImages(messages: AgentIntentMessage[]) {
  const latestAssistant = [...messages].reverse().find((message) => message?.role === 'assistant');
  return latestAssistant && Array.isArray(latestAssistant.images) && latestAssistant.images.length ? latestAssistant : undefined;
}

function acceptsPendingImageGenerationOffer(text: string, messages: AgentIntentMessage[]) {
  if (!shortImageOfferAcceptancePattern.test(text)) return false;
  const latestAssistant = [...messages].reverse().find((message) => message?.role === 'assistant' && typeof message.content === 'string');
  return Boolean(latestAssistant && imageGenerationOfferPattern.test(clean(latestAssistant.content)));
}

function result(deliverable: AgentDeliverable, reason: string, confidence: AgentIntentDecision['confidence'], signals: string[], mode: AgentRequestMode = 'execute'): AgentIntentDecision {
  const metadata: Record<AgentDeliverable, { label: string; summary: string }> = {
    IMAGE: { label: imageLabel, summary: '我会优先准备图片生成或图片编辑能力。' },
    TEXT: { label: textLabel, summary: '我会先给你可复制、可继续修改的文字内容。' },
    BOTH: { label: bothLabel, summary: '我会同时准备视觉产物和独立可复制的配套文案。' },
    CLARIFY: { label: clarifyLabel, summary: '这句话有两种合理方向，先确认交付形式可以少走一步。' },
    OTHER: { label: otherLabel, summary: '我会先按问答、分析或其他任务处理，不擅自调用生图。' },
  };
  return { deliverable, mode, ...metadata[deliverable], reason, confidence, signals };
}

/**
 * Decide what the user expects to receive, rather than classifying by a
 * single visual keyword. This is intentionally small and explainable so the
 * UI can show the decision and the server can use the same contract.
 */
function classifyAgentDeliverableCore(input: string, context: AgentIntentContext = {}): AgentIntentDecision {
  const text = clean(input);
  const messages = Array.isArray(context.messages) ? context.messages : [];
  const hasReferences = Boolean(context.hasReferences);
  const hasFiles = Boolean(context.hasFiles);
  const requestMode = inferAgentRequestMode(text);
  const previousImage = latestMessageWithImages(messages);
  const directImageDelivery = containsDirectImageDeliveryCommand(text);
  const acceptsImageOffer = acceptsPendingImageGenerationOffer(text, messages);
  const correctsPreviousImage = Boolean((previousImage || hasReferences) && imageCorrectionFeedbackPattern.test(text));
  if (!text && (hasReferences || hasFiles)) {
    return result('OTHER', hasReferences ? '检测到参考图，默认先分析内容；你可以补充“修改”或“反推提示词”。' : '检测到文件，默认先读取并处理文件内容。', 'medium', [hasReferences ? '参考图' : '文件']);
  }
  if (!text) return result('OTHER', '还没有足够的文字目标。', 'low', []);

  if (requestMode === 'unknown' && isNonExecutableStatement(text) && !directImageDelivery && !correctsPreviousImage) {
    return result('OTHER', '用户正在陈述配置、已发生的动作或异常反馈，不把其中提到的能力当成本轮执行指令。', 'high', ['陈述/反馈'], requestMode);
  }

  // This gate must precede image/document heuristics. Questions about a
  // capability or a plan are conversational turns even when they contain the
  // exact name of a generative feature.
  if (requestMode === 'ask' || requestMode === 'discuss') {
    return result(
      'OTHER',
      requestMode === 'ask' ? '用户在询问能力或事实，先文字回答，不执行工具。' : '用户在讨论、分析或评估方案，先文字回答，不执行交付工具。',
      'high',
      [requestMode === 'ask' ? '询问模式' : '讨论模式'],
      requestMode,
    );
  }

  if (directImageDelivery) {
    return result('IMAGE', '用户明确要求现在实际出图。', 'high', ['明确生图指令']);
  }
  if (acceptsImageOffer) {
    return result('IMAGE', '用户确认了助手刚提出的生图操作，沿用当前提示词继续生成。', 'high', ['确认待执行的生图提议'], 'follow_up');
  }

  // 描述图片/画面是文字交付；不要被通用的“解释/分析”规则吞成普通问答。
  if (/(?:描述|描写).{0,20}(?:画面|图片|图像|这张图|这幅图|参考图)/i.test(text)) {
    return result('TEXT', '用户要的是对图片内容的文字描述。', 'high', ['图片描述'], requestMode);
  }

  if (rejectsImageOutput(text)) {
    return result('TEXT', '用户明确要求本轮不生成图片。', 'high', ['禁止生图']);
  }
  if (imageMetadataQuestionPattern.test(text) || /(?:用什么模型|哪个模型|什么服务商|生成参数|图片尺寸|生成尺寸|生成来源|生成记录).{0,24}(?:吗|？|\?|是什么|是哪个)/i.test(text)) {
    return result('OTHER', '用户在询问已有图片的生成元数据，只需文字回答，不应再次生成图片。', 'high', ['图片元数据']);
  }
  const asksForPrompt = hasPromptRequest(text);
  const asksForPromptAndImage = asksForPrompt && hasIndependentPromptAndImageRequest(text);
  const asksForVisualText = visualTextArtifactPattern.test(text) || writeForVisualPattern.test(text);
  const promptIsImageInput = isPromptInputForImage(text);
  const asksForSeparateCopy = separateCopyPattern.test(text) || /(?:图片|海报|封面|宣传图).{0,30}(?:另外|再|同时|并且|以及).{0,30}(?:文案|标题|配文)/i.test(text);
  const asksForText = !promptIsImageInput && !imageTextRemovalPattern.test(text) && (textActionPattern.test(text) || asksForVisualText || asksForSeparateCopy || ((textArtifactPattern.test(text) || documentDeliverablePattern.test(text)) && !imageActionPattern.test(text)));
  const independentImageClause = text.split(/[，,。！？!?；;]/u).some((clause) => /(?:生成|制作|创建|画|绘制|出图|生图|做|来).{0,20}(?:一张|一幅|一只|一个|个|张|幅)?\s*(?:图|图片|图像|海报|封面|插画|配图)/i.test(clause.trim()));
  const asksForImage = !asksForVisualText && (imageActionPattern.test(text) || imageBatchPattern.test(text) || independentImageClause || /(?:做|生成|制作|创建|设计|来).{0,12}(?:一张|一幅|一个|个|张|幅|海报|封面|宣传图|图片|插画)/i.test(text)) && (imageTargetPattern.test(text) || imageBatchPattern.test(text) || independentImageClause || /(?:出图|生图|生成图(?!表|片|像))/i.test(text));
  // 口语里经常省略“一”（例如“画只猫”“画条鱼”）。这类请求虽然没有
  // “图片 / 海报”等目标名词，仍然是在明确索要视觉产物。
  const asksForImageWithoutTarget = !asksForVisualText && (/(?:画(?:个|一?只|一个|一张|一幅|一?条|一?头|一?匹|一?朵|一?辆|一?艘|一?座|一?棵|一?位)|画出|出图|生图|生成一张|生成一个|生成图(?!表)|做一张|来一张).{1,80}/i.test(text) || imageBatchPattern.test(text)) && !documentDeliverablePattern.test(text) && (!textArtifactPattern.test(text) || embeddedTextPattern.test(text) || promptIsImageInput);
  const asksHowToCreateImage = /(?:怎么|如何|教我|教程|步骤|方法|技巧).{0,24}(?:画|绘制|生成图片|做图)/i.test(text);
  const textInsideImage = embeddedTextPattern.test(text) && (asksForImage || asksForImageWithoutTarget);
  const asksToEditReference = hasReferences
    && isImageEditRequest(text)
    && !asksForText
    && !questionOrAnalysisPattern.test(text)
    && !/(?:描述|分析|解释|总结|提取|识别|比较|建议)/i.test(text);
  const editNeedsReference = !hasReferences && isImageEditRequest(text) && imageTargetPattern.test(text) && !asksForText && !questionOrAnalysisPattern.test(text);

  if (asksForPromptAndImage && !asksForSeparateCopy) {
    return result('BOTH', '用户同时要可复制的提示词和实际图片，按两个交付物处理。', 'high', ['提示词交付', '图片交付']);
  }
  if (isPromptOnlyRequest(text) && !asksForSeparateCopy) {
    return result('TEXT', '你要的是可复制的提示词，图片只是提示词描述的对象。', 'high', ['提示词交付']);
  }
  if (editNeedsReference) {
    return result('CLARIFY', '你要修改现有图片，但本轮没有可用参考图；请附上或选中目标图片后再执行。', 'high', ['图片编辑', '缺少参考图']);
  }
  if (correctsPreviousImage && !asksForText) {
    return result('IMAGE', '用户在纠正上一张已生成图片，按新的视觉要求继续生成。', 'high', ['上一轮图片', '明确修正']);
  }
  if (imageBatchPattern.test(text) && !asksForVisualText && !asksHowToCreateImage) {
    return result('IMAGE', '用户要求批量生成一套图片，参考图只作为公共视觉参考，不改变生图任务类型。', 'high', ['批量生图']);
  }
  if (/^(?:请|直接|现在|帮我|给我)?(?:出|生成)(?:个|一张|张)?(?:图片|图像|图)(?:看下|看看)?(?:[，,\s]*(?:1:1|2:3|3:2|3:4|4:3|9:16|16:9|21:9))?[吧啊！!。.\s]*$/.test(text)) {
    return result('IMAGE', '用户用口语明确要求实际出图。', 'high', ['口语生图指令']);
  }
  if (vagueCreativePattern.test(text)) {
    return result('CLARIFY', '“宣传/新品/活动”没有说明要图片、文案，还是两者都要。', 'low', ['缺少交付形式']);
  }
  if (/^(?:请|帮我|给我)?(?:生成|画|绘制|制作).{1,100}(?:场景|场面|情景)(?:图)?[吧。！!]*$/.test(text)
    && !/(?:视频|动画|脚本|代码|提示词|文案|文字|描述|怎么|如何)/i.test(text)) {
    return result('IMAGE', '用户要求把场景生成成图片。', 'high', ['场景生成']);
  }
  if (asksToEditReference) {
    return result('IMAGE', '检测到参考图和明确的修改动作，会按图片编辑任务处理。', 'high', ['参考图', '编辑动作']);
  }
  if (asksForImage && asksForText && asksForSeparateCopy) {
    return result('BOTH', '同时检测到图片动作和“另外提供文案”的独立交付要求。', 'high', ['图片动作', '独立文案']);
  }
  if ((asksForImage || asksForImageWithoutTarget) && !asksHowToCreateImage) {
    return result('IMAGE', textInsideImage ? '文字属于图片内部设计，最终交付物仍然是图片。' : hasReferences && isImageEditRequest(text) ? '检测到参考图和编辑动作，会优先沿用当前视觉上下文。' : '检测到明确的视觉创作动作和目标。', 'high', [textInsideImage ? '图内文字' : '图片动作', hasReferences ? '参考图' : '']);
  }
  // Short continuations inherit the immediately preceding user goal, never the
  // assistant's acknowledgement. This keeps “继续” and “按刚才的方案来”
  // attached to the actual image/file request instead of turning into text.
  if (requestMode === 'follow_up' && vagueFollowUpPattern.test(text)) {
    const previousUser = [...messages].reverse().find((message) => message?.role === 'user' && String(message.content || '').trim());
    if (previousUser) {
      const previousDecision = classifyAgentDeliverableCore(String(previousUser.content || ''), {
        hasReferences: Array.isArray(previousUser.images) && previousUser.images.length > 0,
        messages: messages.slice(0, Math.max(0, messages.lastIndexOf(previousUser))),
      });
      if (previousDecision.deliverable === 'IMAGE' || previousDecision.deliverable === 'BOTH') {
        return result(previousDecision.deliverable, '本轮是对最近一项图片任务的明确承接，沿用用户上一轮的视觉目标。', 'high', ['上一轮图片任务', '短确认承接'], 'follow_up');
      }
      if (previousDecision.deliverable === 'TEXT') {
        return result('TEXT', '本轮是对最近一项文字任务的明确承接，沿用用户上一轮的文字目标。', 'high', ['上一轮文字任务', '短确认承接'], 'follow_up');
      }
    }
  }
  if (asksForText) {
    return result('TEXT', '检测到文字创作或文字处理动作，不会因为出现“图片/海报”就切换到生图。', 'high', ['文字动作']);
  }

  const previousAssistant = [...messages].reverse().find((message) => message?.role === 'assistant' && (clean(message.content) || message.images?.length));
  if (previousImage && (previousAssistant === previousImage || /(?:图|背景|构图|光线|色彩)/.test(text)) && !questionOrAnalysisPattern.test(text) && (vagueFollowUpPattern.test(text) || imageEditPattern.test(text))) {
    return result('IMAGE', '上一轮产物是图片，本轮表达更像是在继续修改它。', 'medium', ['上一轮图片', '延续修改']);
  }
  if (previousAssistant && (vagueFollowUpPattern.test(text) || /(?:短一点|长一点|口语一点|正式一点|换个说法|再写)/i.test(text))) {
    return result('TEXT', '本轮省略了对象，已沿用上一轮的文字回答。', 'medium', ['上一轮文字', '省略指代']);
  }
  if (questionOrAnalysisPattern.test(text)) {
    return result('OTHER', '更像是在提问、分析或寻求方法，不是直接索要视觉产物。', 'medium', ['问答/分析']);
  }
  return result('OTHER', '暂时没有足够信号判断具体交付物，先按普通 Agent 任务处理。', 'low', ['信号不足']);
}

/**
 * Public intent contract. The deliverable rules remain explainable and
 * local, while the request mode is normalized once at the boundary so every
 * caller receives the same execution/ask/discuss decision.
 */
export function classifyAgentDeliverable(input: string, context: AgentIntentContext = {}): AgentIntentDecision {
  const artifact = inspectLongTextArtifact(input);
  if (artifact && !artifact.instruction) {
    return result('TEXT', '本轮只有长文本素材，没有素材之外的任务指令，先按文字处理。', 'high', ['长文本', '文字内容'], 'discuss');
  }
  const instruction = artifact?.instruction ?? input;
  const decision = classifyAgentDeliverableCore(instruction, context);
  const mode = inferAgentRequestMode(instruction);
  // A high-confidence local deliverable classification is enough to preserve
  // a direct creative/document command whose wording does not start with a
  // typical imperative (for example “画一只猫” or “做一份周报”). It never
  // upgrades OTHER, and questions/discussions have already returned above.
  const effectiveMode = decision.mode === 'follow_up'
    ? 'follow_up'
    : mode === 'unknown'
      && decision.confidence === 'high'
      && decision.deliverable !== 'OTHER'
      ? 'execute'
      : mode;
  const normalized = effectiveMode === decision.mode ? decision : { ...decision, mode: effectiveMode };
  if (!context.interactionMode || context.interactionMode === 'auto') return normalized;
  return applyAgentInteractionMode({
    mode: context.interactionMode,
    instruction,
    projectWritable: context.projectWritable === true,
    intent: normalized,
  });
}

/**
 * Convert the public deliverable decision into one executable creative lane.
 * This is deliberately derived from the existing intent decision so the main
 * Agent and Canvas Agent cannot drift into separate keyword routers.
 */
export function resolveCreativeRoute(
  input: string,
  context: AgentIntentContext & { task?: string } = {},
  supplied?: AgentIntentDecision,
  semanticOperation?: AgentDecisionOperation,
): CreativeRoute {
  const text = agentInstructionText(undefined, input);
  const decision = supplied || classifyAgentDeliverable(input, context);
  const hasReference = Boolean(context.hasReferences);
  const promptRequest = /(?:提示词|prompt|反推|提取提示|优化.*(?:提示词|prompt)|只要.*(?:提示词|prompt))/i.test(text)
    || context.task === 'optimize_prompt'
    || context.task === 'reverse_prompt';
  const editRequest = hasReference && (isImageEditRequest(text) || imageCorrectionFeedbackPattern.test(text) || /(?:重做|继续改|再来一版|基于.*(?:图|图片|图像)|背景.*(?:换|改)|衣服.*(?:换|改))/i.test(text));
  const followUpEdit = hasReference && /^(?:继续|再来一版|再来一个|换一个|更亮|更暗|更简洁|更复杂)/i.test(text);
  if (decision.deliverable === 'CLARIFY') {
    return { lane: 'clarify', operation: 'none', execution: 'none', confidence: decision.confidence, reason: decision.reason, requiresReference: false };
  }
  if (decision.deliverable === 'IMAGE' || decision.deliverable === 'BOTH') {
    const locallyResolvedOperation = editRequest || followUpEdit
      ? 'edit'
      : hasReference
        ? 'reference-generate'
        : 'generate';
    // The configured decision model may distinguish editing the supplied
    // image from creating a new image from references. It can refine that
    // choice only after the current turn already passed image execution
    // policy; editing also requires an actual image reference.
    const operation = semanticOperation === 'edit' && hasReference
      ? 'edit'
      : semanticOperation === 'generate'
        ? hasReference ? 'reference-generate' : 'generate'
        : locallyResolvedOperation;
    return {
      lane: 'image',
      operation,
      execution: decision.mode === 'execute' || decision.mode === 'follow_up' ? 'run' : 'none',
      confidence: decision.confidence,
      reason: decision.reason,
      requiresReference: operation === 'edit',
    };
  }
  if (decision.deliverable === 'TEXT' && promptRequest) {
    return { lane: 'prompt', operation: 'none', execution: 'run', confidence: decision.confidence, reason: decision.reason, requiresReference: false };
  }
  if (decision.deliverable === 'OTHER' && (decision.mode === 'ask' || decision.mode === 'discuss')) {
    return { lane: 'chat', operation: 'none', execution: 'none', confidence: decision.confidence, reason: decision.reason, requiresReference: false };
  }
  if (decision.deliverable === 'TEXT') {
    return { lane: 'chat', operation: 'none', execution: decision.mode === 'execute' ? 'run' : 'none', confidence: decision.confidence, reason: decision.reason, requiresReference: false };
  }
  return { lane: 'chat', operation: 'none', execution: 'none', confidence: decision.confidence, reason: decision.reason, requiresReference: false };
}

/**
 * 画布等调用方会把系统上下文（节点摘要、提示词等）拼在用户消息末尾，这些内容不是
 * 用户指令：一旦参与意图判断，"画布 / 图片 / 渲染"等词会把普通提问误判成生图请求。
 * 调用方可以把用户原话单独传进来。对长文只提取外层指令；没有指令就不参与工具路由。
 */
export function agentInstructionText(intentText: unknown, fallback: unknown) {
  const value = String(intentText || '').trim() || String(fallback || '').trim();
  const artifact = inspectLongTextArtifact(value);
  return (artifact?.instruction ?? clean(value)).slice(0, 4000);
}

/** Ambiguous commands get one semantic planning pass, not a paid tool guess. */
export function needsSemanticIntent(input: string, decision: AgentIntentDecision) {
  return decision.confidence !== 'high' && /(?:生成|制作|创建|设计|执行|开始|继续|按.{0,8}(?:做|来)|改成|换成|就这样|可以|好的|^\d+$)/.test(input)
    && !/(?:不要|别|暂不|先不|怎么|如何|为什么|是什么|[?？]$)/.test(input);
}

/**
 * Ground a paid action in a current executable clause, not a quoted example,
 * an input noun or future consent. These are policy signals, not a route.
 */
export function imageTurnEvidence(input: string, hasReferences: boolean, context: Pick<AgentIntentContext, 'messages'> = {}) {
  const unquoted = clean(input.replace(/\x60{3}[\s\S]*?\x60{3}|\x60[^\x60]*\x60|“[^”]*”|「[^」]*」|『[^』]*』|"[^"]*"/gu, ' '));
  // A prompt label introduces content to read or write, including imperatives.
  const promptLabel = unquoted.match(/^([^：:]{0,160}(?:提示词|\bprompts?\b))\s*[:：]/iu);
  const text = promptLabel?.[1] || unquoted;
  // A prompt explicitly used as input to create an image is not a request to
  // receive prompt text. Keep that distinction through the semantic policy so
  // an uncertain model response cannot turn a clear image command into a
  // redundant prompt-vs-image question.
  const mentionsPrompt = promptOnlyPattern.test(text) && !isPromptInputForImage(text);
  const visualTopic = imageActionPattern.test(unquoted) || imageTargetPattern.test(unquoted) || imageBatchPattern.test(unquoted);
  const evidence = { instruction: text, mentionsPrompt, visualTopic };
  if (!text) return { ...evidence, correctsPreviousImage: false, currentImageAction: false, blocked: false };
  const directImageAction = containsDirectImageDeliveryCommand(unquoted);
  const acceptsImageOffer = acceptsPendingImageGenerationOffer(unquoted, context.messages || []);
  const contextualImageCorrection = Boolean((hasReferences || latestMessageWithImages(context.messages || [])) && imageCorrectionFeedbackPattern.test(unquoted));
  const clauses = text.split(/[，,。！？!?；;]|然后|接着|随后|并且|顺便|同时|再(?=(?:按|用|根据|生成|制作|创建|出图|生图|画|绘制))/u).map((clause) => clause.trim());
  const defer = /(?:等(?:待)?|待|经过|(?:在|得到|收到)).{0,16}(?:确认|批准|同意)|(?:确认|批准|同意|满意)(?:一下)?(?:后|之后|了再)|(?:如果|假如|要是).{0,24}(?:再|才)(?:生图|出图|生成)|(?:after|until)\s+(?:i|my)\s*(?:approve|confirm|approval|confirmation)/i;
  const deny = /^(?:请|现在|这次|本轮|先|暂时?)*\s*(?:不(?:要|需要|必)?|无需|不用|别|勿|暂不|先不)\s*(?:(?:再|直接|急着|实际|真的)\s*)*(?:出图|生图|画图|绘图|生成(?:[^，。！？!?;；]{0,8})?(?:图片|图像|图|海报|图形)|编辑(?:图片|图像)|画(?:一张|一幅)|做(?:图|一张)|generate\s+(?:an?\s+)?(?:image|picture))/i;
  const blocked = clauses.some((clause) => deny.test(clause)
    || (!/^(?:不用|无需|不必|不需要)\s*(?:等|确认)/u.test(clause) && defer.test(clause)));
  let describesPrompt = false;
  const currentImageAction = directImageAction || acceptsImageOffer || contextualImageCorrection || clauses.some((clause) => {
    if (/^(?:如果|假如|要是|除非|if\b|unless\b)/i.test(clause)) return false;
    const actionLead = clause.replace(/^(?:然后|接着|同时|再|并且|并)\s*/u, '');
    const action = actionLead.replace(/^(?:(?:请|帮我|麻烦)\s*)?(?:用|使用|按(?:照)?|根据|基于|拿|把|将)\s*[^:：]{0,64}?(?:提示词|\bprompt\b)\s*(?:来|直接)?\s*/iu, '');
    if (defer.test(action) || deny.test(action)) return false;
    const directEnglishImage = /^(?:please\s+)?(?:use\b.{1,60}\bprompt\s+to\s+)?(?:generate|draw|create|edit|render)\s+(?:(?:me|an?|the|this|that|one)\s+){0,3}(?:image|picture|poster|illustration)\b/i.test(action.split(/[:：]/u, 1)[0]);
    if (directEnglishImage) return true;
    if (promptOnlyPattern.test(action) && !isPromptInputForImage(action)) {
      describesPrompt ||= hasPromptRequest(action);
      return false;
    }
    if (!directTaskLeadPattern.test(action) && !taskLeadPattern.test(action) && !contextualTaskPattern.test(action)) return false;
    // An unqualified edit within a prompt request describes the prompt. A
    // separate image command must name the action without relying on selection.
    const candidate = classifyAgentDeliverable(action, { hasReferences: hasReferences && !describesPrompt && action === actionLead });
    return (candidate.mode === 'execute' || candidate.mode === 'follow_up')
      && (candidate.deliverable === 'IMAGE' || candidate.deliverable === 'BOTH');
  });
  return { ...evidence, correctsPreviousImage: contextualImageCorrection, currentImageAction, blocked };
}

export type AgentSemanticDecisionContext = {
  objective?: string;
  route?: AgentRequestRoute;
  executionTarget?: AgentExecutionTarget;
  projectId?: string;
  chatId?: string;
  canvasId?: string;
  acceptanceCriteria?: readonly string[];
};

const decisionOperations = new Set<AgentDecisionOperation>(['answer', 'inspect', 'search', 'generate', 'edit', 'execute', 'export', 'clarify', 'none']);
const decisionCapabilities = new Set<AgentDecisionCapability>(['image-generation', 'image-edit', 'artifact-generation', 'filesystem-read', 'filesystem-write', 'project-filesystem', 'project-command', 'browser', 'web-search', 'mcp', 'canvas']);
const decisionTargets = new Set<AgentExecutionTarget>(['conversation', 'creative-project', 'canvas', 'local-workspace', 'external-service']);
const budgetProfiles = new Set<AgentBudgetProfile>(['minimal', 'balanced', 'quality']);

function boundedDecisionText(value: unknown, maxChars: number) {
  return String(value ?? '').trim().slice(0, maxChars);
}

function boundedDecisionList(value: unknown, fallback: readonly string[] = [], maxItems = 12) {
  const source = Array.isArray(value) ? value : fallback;
  return [...new Set(source
    .filter((item): item is string => typeof item === 'string')
    .map((item) => boundedDecisionText(item, 600))
    .filter(Boolean))].slice(0, maxItems);
}

function inferredDecisionOperation(deliverable: AgentDeliverable, mode: AgentRequestMode) {
  if (deliverable === 'IMAGE' || deliverable === 'BOTH') return 'generate' as const;
  if (deliverable === 'TEXT') return 'answer' as const;
  if (deliverable === 'CLARIFY') return 'clarify' as const;
  return mode === 'execute' || mode === 'follow_up' ? 'execute' as const : 'answer' as const;
}

function structuredDecisionFromModel(parsed: Record<string, unknown>, decision: AgentIntentDecision, context: AgentSemanticDecisionContext): AgentStructuredDecision {
  const rawOperation = typeof parsed.operation === 'string' && decisionOperations.has(parsed.operation as AgentDecisionOperation)
    ? parsed.operation as AgentDecisionOperation
    : inferredDecisionOperation(decision.deliverable, decision.mode);
  const rawScope = parsed.requestedScope && typeof parsed.requestedScope === 'object' && !Array.isArray(parsed.requestedScope)
    ? parsed.requestedScope as Record<string, unknown>
    : {};
  const target = typeof rawScope.target === 'string' && decisionTargets.has(rawScope.target as AgentExecutionTarget)
    ? rawScope.target as AgentExecutionTarget
    : context.executionTarget || 'conversation';
  const rawCapabilities = Array.isArray(parsed.requiredCapabilities)
    ? parsed.requiredCapabilities.filter((value): value is AgentDecisionCapability => typeof value === 'string' && decisionCapabilities.has(value as AgentDecisionCapability))
    : [];
  const requiredCapabilities = rawCapabilities.length ? [...new Set(rawCapabilities)].slice(0, 12) : (
    rawOperation === 'generate' ? ['image-generation' as const]
      : rawOperation === 'edit' ? ['image-edit' as const]
        : rawOperation === 'search' ? ['web-search' as const]
          : []
  );
  const requestedToolExecution = typeof parsed.toolExecutionRequired === 'boolean'
    ? parsed.toolExecutionRequired
    : !['answer', 'clarify', 'none'].includes(rawOperation);
  const toolExecutionRequired = requestedToolExecution
    && (decision.mode === 'execute' || decision.mode === 'follow_up')
    && !['answer', 'clarify', 'none'].includes(rawOperation);
  const budgetProfile = typeof parsed.budgetProfile === 'string' && budgetProfiles.has(parsed.budgetProfile as AgentBudgetProfile)
    ? parsed.budgetProfile as AgentBudgetProfile
    : 'balanced';
  const ambiguities = boundedDecisionList(parsed.ambiguities);
  return {
    version: 1,
    objective: boundedDecisionText(parsed.objective || context.objective || '', 4000),
    mode: decision.mode,
    deliverable: decision.deliverable,
    operation: rawOperation,
    toolExecutionRequired,
    requiredCapabilities,
    requestedScope: {
      target,
      ...(boundedDecisionText(rawScope.projectId || context.projectId, 300) ? { projectId: boundedDecisionText(rawScope.projectId || context.projectId, 300) } : {}),
      ...(boundedDecisionText(rawScope.chatId || context.chatId, 300) ? { chatId: boundedDecisionText(rawScope.chatId || context.chatId, 300) } : {}),
      ...(boundedDecisionText(rawScope.canvasId || context.canvasId, 300) ? { canvasId: boundedDecisionText(rawScope.canvasId || context.canvasId, 300) } : {}),
    },
    constraints: boundedDecisionList(parsed.constraints, context.acceptanceCriteria || []),
    acceptanceCriteria: boundedDecisionList(parsed.acceptanceCriteria, context.acceptanceCriteria || []),
    budgetProfile,
    confidence: decision.confidence,
    ambiguities,
    reason: boundedDecisionText(parsed.reason || decision.reason, 500),
    route: context.route || 'chat',
  };
}

export function parseSemanticIntent(content: unknown, requireMode = false, context: AgentSemanticDecisionContext = {}): AgentIntentDecision | null {
  if (typeof content !== 'string') return null;
  try {
    const parsed = JSON.parse(content.trim().replace(/^```(?:json)?\s*|\s*```$/g, '')) as Record<string, unknown>;
    if (typeof parsed?.deliverable !== 'string' || !['IMAGE', 'TEXT', 'BOTH', 'CLARIFY', 'OTHER'].includes(parsed.deliverable)) return null;
    if (parsed.confidence !== 'high') return null;
    // A missing mode is tolerated for backwards-compatible classifier output,
    // but an explicitly invalid mode is rejected. Never turn malformed model
    // output into an execution authorization.
    const rawMode = parsed.mode;
    if (requireMode && rawMode === undefined) return null;
    const mode = rawMode === undefined
      ? (parsed.deliverable === 'OTHER' || parsed.deliverable === 'CLARIFY' ? 'unknown' : 'execute')
      : typeof rawMode === 'string' && ['execute', 'ask', 'discuss', 'follow_up', 'unknown'].includes(rawMode)
        ? rawMode as AgentRequestMode
        : null;
    if (!mode) return null;
    const decision = result(parsed.deliverable as AgentDeliverable, String(parsed.reason || '结合当前对话理解用户要求。').slice(0, 240), 'high', ['上下文语义判断'], mode);
    const structured = structuredDecisionFromModel(parsed, decision, context);
    return { ...decision, toolExecutionRequired: structured.toolExecutionRequired, structured };
  } catch { return null; }
}

export function agentDeliverableLabel(value: unknown) {
  if (value === 'IMAGE') return imageLabel;
  if (value === 'TEXT') return textLabel;
  if (value === 'BOTH') return bothLabel;
  if (value === 'CLARIFY') return clarifyLabel;
  return otherLabel;
}
