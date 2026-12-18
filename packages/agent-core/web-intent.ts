import type { AgentWebContextMessage, AgentWebDecision, AgentWebDecisionReason, AgentWebMode } from '../contracts/planning';
import { selectLocalDeviceRequest } from './local-device-request';
import { extractSearchRecoveryClause, hasExplicitProjectRecoveryRequest, hasExplicitSearchRecoveryRequest } from './execution-recovery-intent';
export { hasExplicitProjectRecoveryRequest, hasExplicitSearchRecoveryRequest } from './execution-recovery-intent';

const researchThenDeliverPattern = /^(?:请|帮我|请帮我)?\s*(?:先\s*)?(?:联网|上网|搜索|查询|查找|检索|查一下|查资料|查证|核验|核实)[^。！？]{1,240}?(?=(?:[,，]\s*(?:(?:然后|再|并)\s*)?|\s*(?:然后|再|并)\s*)(?:做成|制作|生成|导出|整理成|写成|输出|保存))/i;
const stableConceptPattern = /^(?:请问)?(?:什么是|何为|请解释|解释一下|如何理解).{0,80}(?:概念|原理|定义|理论|算法|语法|函数|定理|物理|化学|数学|生物|编程|代码|机制|方法|光合作用|相对论|递归|向量|概率)[。.!！?？]*$/i;
const generalConceptPattern = /^(?:请问)?(?:什么是|何为|请解释|解释一下|如何理解)\s*[^。！？?？]{1,96}[。.!！?？]*$/i;
const conversationalPattern = /^(?:你好|嗨|哈喽|谢谢|感谢|晚安|早上好|你好吗|你是谁|你叫什么|能帮我吗|可以吗|在吗|有人吗)[。.!！?？]*$/i;
const strongLocationPattern = /(?:附近|周边|当地|在我这里|到哪里|哪里可以|哪个城市|路线|天气|温度|空气质量|交通|门票|酒店|餐厅|咖啡店|展览|演出|旅游|旅行|nearby|near me|weather|air quality|traffic|route|hotel|restaurant)/i;
const localDeviceResourcePattern = /(?:(?:我(?:的)?(?:电脑|计算机)|电脑|本机|本设备|这台(?:电脑|机器|设备)|本地|local)[^，。！？?]{0,20}(?:笔记|文件|文档|图片|照片|视频|音频|音乐|模型|部署|数据库|代码|项目|仓库|目录|文件夹|磁盘|硬盘|缓存|环境|应用|软件|程序|数据|资料|脚本|配置|日志|端口|主机|服务器|CPU|内存|硬件|notes?|files?|documents?|models?|database|repo|folder)|(?:笔记|文件|文档|图片|照片|模型|数据|资料|代码|项目|数据库|缓存)[^，。！？]{0,6}(?:都|全)?(?:存|保存|存储|放)(?:在|到)?\s*(?:本机|本设备|本地))/i;
const optOut = /(?:不要|别|无需|不用|不需要|禁止|关闭|关掉|不想|先不|不许|避免|请勿|无需再|不准(?!确)|不必|不再|不能|没让|没要求).{0,12}(?:联网|连网|上网|搜索|查询|查找|检索|浏览)|(?:联网|连网|上网|搜索|查询|查找|检索|浏览).{0,8}(?:不要|别再|无需|不用|不需要|禁止|关闭|关掉)|(?:离线回答|仅根据(?:上文|对话|已有知识))|(?:do not|don't|don’t|never|no)\s+(?:use (?:the )?(?:internet|web)|search|browse|look up|go online)/iu;
const localResource = /(?:[a-z][:：]?盘|[a-z]:[\\/]|已安装的?(?:应用|程序|软件)|我的?(?:桌面|文件|文档|照片|记录|项目|应用|软件|数据|资料)|本机|本设备|我的?(?:电脑|计算机|机器|笔记本)|这台(?:电脑|计算机|机器|设备)|当前(?:工作区|项目|目录)|(?:my|this) (?:computer|laptop|pc|machine|desktop)|installed (?:apps|applications|programs)|(?:下载|保存|放).{0,12}(?:桌面|下载目录)|(?:下载|安装).{1,32}安装(?:程序包|包|程序|器))/iu;
// Require a request for retrieval with an object. A mention of search, or a
// quotation about a tool, does not constitute a search instruction.
const lookupLead = /^(?:(?:请(?:你)?|帮我|麻烦你?|给我|替我|先|再|重新|直接|我想(?:让你)?|你帮我|能不能帮我)\s*)+/iu;
const lookup = /^(?:(?:联网|连网|上网|在网上|网上)(?:去|帮我|给我)?(?:搜(?:索|一下|一搜)?|查(?:询|一下|找|一查)?|看(?:一看|看)?|核实|核验|检索|了解)|搜(?:索|一下|一搜)|查(?:询|一下|找|证|资料|一查)|检索|核实|核验|找来源|给出处|(?:please\s+)?(?:search(?: the web)?(?: for)?|look\s*up|browse|verify)\s+)/iu;
const nonSubject = /^(?:[吗呢么了的]|是什么(?:意思)?[?？。!！]*$|失败|干什么|干嘛|功能|能力|工具|服务|引擎|模式|结果|[，,;；:：?？。!！])/u;
const serviceRecord = /(?:库存|订单|客户资料|我的(?:账户|账号|邮箱|邮件|日程|账单|余额|消息|聊天|笔记|日历|网盘|云盘|数据库)|\bmy (?:orders|account|mail|inbox|calendar|messages)\b)/iu;
const personalContext = /(?:聊天记录|对话记录|上(?:一)?轮|刚才|刚刚|之前的对话|本次对话|本轮|你的回答|你.{0,8}(?:回答|回复|操作|说的|做的)|这(?:个|项)?任务|选中的节点|\[画布上下文\])/u;

/** Quoted examples, editing and discussion refer to data, but don't request access to it. */
export function isDirectAnswerTask(text: string) {
  return /^(?:(?:请(?:你)?|帮我|麻烦你?|给我|替我|直接)\s*)*(?:解释|介绍|翻译|改写|仿写|撰写|写一|写个|润色|概括|总结|描述|推导|证明|讲解|分析这段|说明一下|用一句话|write\b|rewrite\b|translate\b|summarize\b)/iu.test(text)
    || /(?:仅根据|只根据|上述内容|刚才的回答|当前日期|今天(?:是)?(?:几号|星期几|周几)|(?:这|上面)(?:句|段)(?:话|文字|内容)|(?:聊天|对话)记录)/u.test(text);
}

export function declinesExternalLookup(text: string) {
  return optOut.test(text) || /(?:不要|不想|不需要|别|不用|禁止|没让|没有让|不必|无需|请勿|不准(?!确)).{0,10}(?:查|搜|看|访问|调用|读取|获取|打开网页|打开浏览器)/u.test(text);
}

export function isServiceRecordRequest(text: string) {
  return serviceRecord.test(text) && !isDirectAnswerTask(text) && !declinesExternalLookup(text)
    && /(?:查|搜|列出|检查|读取|显示|看看|有没有|多少|\b(?:show|check|search|look up)\b)/iu.test(text);
}

function requestsLookup(text: string) {
  const request = text.replace(lookupLead, '');
  const verb = lookup.exec(request)?.[0];
  const subject = verb ? request.slice(verb.length).trim() : '';
  return Boolean(subject && !nonSubject.test(subject));
}
// A changing subject alone is not a request. Accept a real question, a request to
// report facts, or a compact search phrase such as “上海天气” or “本周英超赛程”.
const factRequest = /^(?:请(?:你)?|帮我|给我|麻烦你?)?\s*(?:推送|告诉我|播报|列出|看看|看一下|推荐|我想(?:知道|了解|看)|show me\b|tell me\b)/iu;
const publicFeedRequest = /^(?:(?:请(?:你)?|帮我|请帮我|麻烦你?)\s*)?(?:推送|播报)\s*[^。！？?？]{0,48}(?:新闻|快讯|资讯|讯息|消息|动态|热点)[。.!！?？]*$/iu;
const topicQuery = /^(?!我|你|他|她|它|这|那|看|听|不|别)[\p{L}\d. -]{0,30}(?:新闻|快讯|资讯|讯息|消息|动态|热点|天气|空气质量|股价|汇率|报价|赛程|比分|更新日志|官方公告|票价|油价|推荐|民宿|酒店|景点|路线|weather|news|exchange rate|stock price)[。！!]*$/iu;
const publicEvidence = /(?:新闻|快讯|资讯|讯息|消息|动态|热点|天气|空气质量|股价|汇率|报价|赛程|比分|选举|发布会|更新日志|官方公告|票价|油价|\b(?:weather|news|exchange rate|stock price)\b)/iu;
const publicSubject = /(?:公司|机构|品牌|型号|政策|法规|国家|总统|总理|创始人|演员|导演|价格|上市|召回|发布|上映|地震|\b(?:ceo|api|release|pricing)\b)/iu;
const freshness = /(?:今天|今日|实时|最新|近期|本周|本月|今年|最近|截至|\b(?:current|recent|latest|today)\b)/iu;
const publicEvent = /(?:去世|逝世|病逝|失踪|辞职|离任|任职|当选|获奖|下架|宕机|谣言|辟谣|还活着|上市|召回)/u;
const publicUpdateRequest = /^(?:(?:请问|请|帮我|请帮我|告诉我|查一下|搜索|搜一下|查询|联网查找)\s*)?(?:关于|有关)?(?<subject>[\p{Script=Han}\p{L}\d][\p{Script=Han}\p{L}\d .&’'-]{1,30}?)(?:的)?(?:最近|近期|最新|目前|当前)(?:的)?(?:有(?:哪些|什么)?|哪些|什么)?(?:消息|动态|进展|近况|新闻|报道)/iu;
const question = /[?？]|(?:多少|哪[个些里家]|是[谁否]|有何|怎么样|如何|了吗|是真的吗|属实|真假|真伪|什么|什么时候)|\b(?:who|when|what|how|which|is|are)\b/iu;
const comparison = /(?:对比|比较|优缺点|哪个更好|哪个好|\b(?:vs|versus|compare|comparison)\b)/iu;
const recommendation = /(?:值得买|帮我选购|推荐.{1,20}(?:店|酒店|电脑|手机|机票|路线|景点|餐厅)|性价比|排行榜|\b(?:worth buying|recommend a hotel)\b)/iu;
const creative = /(?:生图|画图|绘图|改图|修图|海报|插画|提示词|prompt|代码|编程|脚本|文件|附件|总结|概括|改写|润色|翻译|摘要|整理成|数学题|公式|推导|证明|教程|步骤|怎么做|如何制作|设计方案|写一|帮我写|仿写|\b(?:summarize|rewrite|translate|write)\b)/iu;
const followUp = /^(?:那|那么)?(?:(?:他|她|它|这个人|那个人|该人物|该事件|这件事|这个消息|该消息)(?:现在|目前|后来|之后|最近)?(?:怎么样|如何|还在吗|还好吗|是否还在|的情况|的进展|是真的吗|属实吗|呢)|(?:后来|之后|现在|目前|最近)(?:怎么样|如何|呢)|(?:最新|最近|近期)(?:的)?(?:消息|动态|进展|近况|新闻|报道)(?:呢)?|(?:最新|最近|近期)(?:的)?呢|结果呢|进展呢|真的吗|真的假的)[。！？?!]*$/u;
const normalize = (value: string) => value.replace(/\s+/gu, ' ').trim();

export function agentResearchBeforeDelivery(input: string) {
  const research = researchThenDeliverPattern.exec(input.trim())?.[0].trim() || '';
  return /(?:附件|上传的|本地|本机|工作区)/i.test(research) ? '' : research;
}

export function isLocalInformationRequest(text: string) {
  return localResource.test(text) || localDeviceResourcePattern.test(text) || Boolean(selectLocalDeviceRequest(text));
}

/** Positive public evidence is required. Time adverbs and punctuation alone are not evidence. */
function publicReason(text: string, confirmingClaim = false): AgentWebDecisionReason | undefined {
  if (requestsLookup(text) || publicFeedRequest.test(text) || (factRequest.test(text) && freshness.test(text) && publicEvidence.test(text))
    || /(?:请|并|并且|并附上|给我|提供|附上)(?:给出|提供)?(?:来源链接|出处|参考来源|官方来源)/u.test(text)) return 'explicit-search';
  if (creative.test(text) || isDirectAnswerTask(text) || stableConceptPattern.test(text) || conversationalPattern.test(text)) return;
  if (generalConceptPattern.test(text) && !freshness.test(text)) return;
  const asking = question.test(text) || factRequest.test(text) || topicQuery.test(text);
  if (publicEvent.test(text) && (asking || confirmingClaim)) return 'fact-verification';
  if (recommendation.test(text)) return 'recommendation';
  if (asking && strongLocationPattern.test(text)) return 'location-sensitive';
  const publicUpdate = publicUpdateRequest.exec(text);
  const publicUpdateSubject = publicUpdate?.groups?.subject?.trim() || '';
  if (publicUpdateSubject
    && !/^(?:我|我们|你|你们|他|她|它|这|那|本|当前|本地|我的|你的|这个|那个|项目|仓库|工作区|目录|文件|设备|电脑|手机|账号|账户|聊天|会话|任务)/u.test(publicUpdateSubject)
    && !isLocalInformationRequest(text)) return 'time-sensitive';
  if (asking && publicEvidence.test(text)) return 'time-sensitive';
  if (publicSubject.test(text) || /(?:[\p{L}\d][\p{L}\d.\-]+)\s*(?:的)?(?:当前|最新|最近|现在|目前)?\s*(?:版本|version)/iu.test(text.replace(/^(?:当前|现在|目前|最新|最近|请问|你是|是什么)+/u, ''))) {
    if (comparison.test(text)) return 'comparison';
    if (freshness.test(text) && (asking || /(?:版本|价格|变更|发布|政策|公告|release|version|pricing)$/iu.test(text))) return 'time-sensitive';
    if (question.test(text) && !/^(?:为什么|为何|怎么|如何|why\b)/iu.test(text)) return 'fact-verification';
  }
  // A narrow subject + current-status question, not a time word attached to arbitrary prose.
  if (/^(?:请问)?(?!你|我|他|她|它|这|那|目前|现在|当前|今天|最近)[\p{Script=Han}]{2,5}(?:最近|近期|目前)(?:怎么样|如何|近况如何|还好吗)[呢吗？?。]*$/u.test(text)) return 'time-sensitive';
  if (freshness.test(text) && /(?:月亮|月球|日食|月食|流星雨|天象|极光|台风|暴雨|降雪)/u.test(text) && question.test(text)) return 'time-sensitive';
}

export type WebIntentChecks = {
  isDiscussion(text: string): boolean;
  isPageAction(text: string): boolean;
};

export function decideWebAccess(mode: AgentWebMode, input: string, context: readonly AgentWebContextMessage[], checks: WebIntentChecks): AgentWebDecision {
  const text = normalize(input);
  const skip: AgentWebDecision = { shouldSearch: false, reason: mode === 'off' ? 'off' : 'ordinary-chat', query: '' };
  const recoveryClause = extractSearchRecoveryClause(text);
  const explicitRecovery = Boolean(recoveryClause);
  const excluded = (value: string, allowCorrectionContext = false) => !value || declinesExternalLookup(value)
    || (checks.isDiscussion(value) && !(allowCorrectionContext && explicitRecovery))
    || isLocalInformationRequest(value) || serviceRecord.test(value)
    || (personalContext.test(value) && !(allowCorrectionContext && explicitRecovery)) || checks.isPageAction(value);
  if (mode === 'off' || excluded(text, explicitRecovery)) return skip;
  if (explicitRecovery) {
    const directReason = publicReason(recoveryClause);
    if (directReason) return { shouldSearch: true, reason: directReason, query: recoveryClause.slice(0, 320) };
    const prior = context.findLast(message => message.role === 'user');
    const topic = normalize(prior?.content || '');
    if (topic.length > 320 || excluded(topic) || followUp.test(topic) || !publicReason(topic, true)) return skip;
    return { shouldSearch: true, reason: 'context-follow-up', query: `${topic} ${recoveryClause}`.slice(0, 320) };
  }
  if (followUp.test(text)) {
    // Only the nearest user turn can establish a public topic. Never include
    // assistant diagnoses, file content or a stale topic from an older turn.
    const prior = context.findLast(message => message.role === 'user');
    const topic = normalize(prior?.content || '');
    if (topic.length > 320 || excluded(topic) || followUp.test(topic) || !publicReason(topic, true)) return skip;
    const reason = /(?:真的吗|属实吗|真的假的)/u.test(text) ? 'fact-verification' : 'context-follow-up';
    return { shouldSearch: true, reason, query: (topic.slice(0, 180) + ' ' + text).slice(0, 320) };
  }
  const reason = mode === 'always' ? 'always' : publicReason(text);
  return reason ? { shouldSearch: true, reason, query: text.slice(0, 320) } : skip;
}
