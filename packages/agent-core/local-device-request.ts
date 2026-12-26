import type { LocalDeviceRequest, LocalDownloadDestination } from '../contracts/local-device';

// Only curated identities may cross the native install boundary. Aliases are for matching, never CLI arguments.
const packages = [
  ['Bilibili.Bilibili', '哔哩哔哩', 'bilibili', 'b站'],
  ['Tencent.WeChat', '微信', 'wechat'],
  ['Tencent.QQ.NT', 'QQ'],
  ['Microsoft.VisualStudioCode', 'Visual Studio Code', 'vscode', 'vs code'],
  ['7zip.7zip', '7-Zip', '7zip'],
  ['VideoLAN.VLC', 'VLC', 'vlc media player'],
  ['Mozilla.Firefox', 'Firefox', '火狐浏览器'],
  ['Google.Chrome', 'Google Chrome', 'chrome', '谷歌浏览器'],
  ['Git.Git', 'Git', 'git for windows'],
  ['Notepad++.Notepad++', 'Notepad++'],
  ['OBSProject.OBSStudio', 'OBS Studio', 'obs'],
] as const;

export const localPackageName = (id: string) => packages.find(([packageId]) => id === packageId)?.[1];
export const validLocalPackageId = (id: unknown): id is string => typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9._+-]{0,127}$/u.test(id);
export const validLocalPackageDisplayName = (name: unknown): name is string => typeof name === 'string'
  && name.trim().length > 0 && name.length <= 160 && !/[\p{Cc}\p{Cf}]/u.test(name);
export function matchesInstalledPackage(id: string, displayName: string) {
  return packages.find(([packageId]) => packageId === id)?.some(alias => compact(alias) === compact(displayName)) ?? false;
}
export const validPackageVersion = (version: unknown): version is string => typeof version === 'string' && version.length <= 64
  && /^(?:\d+:)?\d[\w.+~-]{0,62}$/u.test(version);

const compact = (value: string) => value.toLowerCase().replace(/[ \t]/gu, '');
function stripConversationalLead(value: string) {
  let text = value.trim();
  for (let index = 0; index < 4; index += 1) {
    const next = text.replace(/^(?:我想(?:问(?:一下|下)?|了解(?:一下)?|知道|查询)|我想(?=(?:下载|获取|安装|查询|检查|查看|看看))|想(?:问(?:一下|下)?|知道|了解)|我问(?:一下|下)?|请问(?:一下|下)?|麻烦(?:你)?|能不能|可以|请你|请|只读|仅只读|仅查询|只查询|仅查看|只查看|帮我|给我|替我)\s*/u, '');
    if (next === text) break;
    text = next.replace(/^[，,、:：\s]+/u, '');
  }
  return text;
}
function stripDeviceDeliveryReceiptTail(value: string) {
  // A receipt request is an output requirement, not part of the software name.
  // Only strip a completion clause when it asks for verifiable file metadata;
  // “download, then install” and other follow-up operations remain intact.
  const match = /(?:[，,；;]\s*)(?:下载|安装|任务|操作)?完成后\s*(?:请|帮我|给我|向我)?(?:返回|提供|告诉我|报告|给出|列出)\s*[^。！？!?]{0,180}$/iu.exec(value);
  if (!match || !/(?:路径|位置|大小|SHA\s*-?\s*256|哈希|校验)/iu.test(match[0])) return value;
  return value.slice(0, match.index).trim();
}
function stripLocalReadOnlyQualifiers(raw: string) {
  let value = raw.trim();
  for (let index = 0; index < 3; index += 1) {
    const next = value
      .replace(/(?:[，,。；;]\s*)?(?:并)?(?:根据|依据)(?:本机|设备|实际|真实|本地|系统|读取|查询|检查|检测)*(?:结果|数据)(?:向我|给我)?(?:报告|告知|说明|告诉我)(?:[。！？!?]*)$/u, '')
      .replace(/(?:[，,。；;]\s*)?(?:请)?(?:不要|不必|不用|无需|不需要|切勿)(?:修改|更改|编辑|删除|写入|新增)(?:任何|其他|项目中的|本机上的|相关)?(?:文件|内容|项目|数据)?(?:[。！？!?]*)$/u, '');
    if (next === value) break;
    value = next.trim();
  }
  return value;
}
// Parse the destination once, independently of the curated package identity.
const downloadLocation = /(?:[，,、。:：]?\s*(?:放|保存|存放|存储)?(?:到|在)(?:我的)?(磁盘|硬盘|电脑|本机|本地|桌面|下载目录|下载文件夹)(?:上)?|\s+(?:to|into|on)\s+(?:my\s+|the\s+)?(desktop|disk|drive|computer|downloads))$/iu;
function packageRequest(candidate: string, action: 'inspect' | 'install' | 'download'): LocalDeviceRequest | undefined {
  const location = action === 'download' ? downloadLocation.exec(candidate) : null;
  const target = location ? candidate.slice(0, location.index).trim() : candidate;
  const name = compact(stripDesktopPackageQualifier(target
    .replace(/(?:的)?(?:离线)?安装(?:程序包|程序|包|文件|器)$/u, '')
    .replace(/\s*(?:installer|installation(?: package)?|setup(?:\.exe)?)$/iu, '')
    .replace(/(?:的)?(?:官方版|最新版|官方|最新)$/u, '')
    .replace(/^(?:the|a|an)\s+/iu, '')
    .replace(/^(?:windows|pc|桌面|电脑)版/u, '')
    .replace(/(?:的)?(?:(?:windows|pc|桌面|电脑)版)?(?:应用程序|客户端|应用|软件|程序)?$/u, '')));
  const item = packages.find(aliases => aliases.some(alias => compact(alias) === name));
  if (!item) return;
  const packageId = item[0];
  if (action !== 'download') return { kind: 'package', packageId, action };
  const destination: LocalDownloadDestination = location?.[1] === '桌面' || location?.[2]?.toLowerCase() === 'desktop' ? 'desktop' : 'downloads';
  return { kind: 'package', packageId, action, ...(destination === 'desktop' ? { destination } : {}) };
}
function stripDesktopPackageQualifier(value: string) {
  return value
    .replace(/(?:的)?(?:windows|pc|桌面|电脑|desktop|computer)(?:客户端|版|端|app|application|software|program)?$/iu, '')
    .replace(/(?:的)?(?:客户端|版|端)(?:应用程序|应用|软件|程序)?$/iu, '')
    .trim();
}
function packageCapabilityQuestion(value: string) {
  return /^(?:请问)?(?:你)?(?:可以|能不能|能否)(?!(?:帮我|替我|为我))(?:直接)?(?:下载|安装).+(?:吗|么)$/u.test(compact(value));
}
function matchPackage(text: string): LocalDeviceRequest | undefined {
  const query = text.match(/^(?:查看|检查|查询|看看|查一下)?(?:本机|电脑上|我的电脑上)?(?:是否已经?安装了?|有没有安装|装没装|是否装了|已安装的)?(.+?)(?:是否安装了?|安装了吗|装了吗|的?版本号?|的?安装状态|的?版本是多少|有没有安装|是否已安装)$/u)
    || text.match(/^(?:检查|查询|看看|查一下)?(?:本机|电脑上|我的电脑上)?(?:是否(?:已经?)?安装了?|有没有安装|装没装|是否装了)(.+)$/u);
  if (query) return packageRequest(query[1], 'inspect');
  const downloadOnly = text.match(/^(?:只|仅|单独)?下载(.+?)(?:[，,、]?(?:不要安装|不需要安装|无需安装|暂时(?:先)?不(?:要)?安装|先不(?:要)?安装|不用安装|但别安装))$/u);
  if (downloadOnly) return packageRequest(downloadOnly[1], 'download');
  const install = text.match(/^(?:在(?:我的)?电脑上)?(?:下载[并和再]?安装|安装|装一下|装上)(?:一下|一个)?(.+?)(?:到(?:我的)?(?:电脑|本机)上?)?$/u)
    || text.match(/^(?:下载|把)(.+?)[，,]?(?:并且?|然后|再)?安装(?:到(?:我的)?(?:电脑|本机)上?|好|上)?$/u);
  if (install) return packageRequest(install[1], 'install');
  const download = text.match(/^(?:下载|获取)(.+)$/u);
  if (download) return packageRequest(download[1], 'download');
}
function unknownPackageRequest(raw: string): LocalDeviceRequest | undefined {
  const text = stripConversationalLead(raw);
  const install = /^(?:在(?:我的)?电脑上)?(?:下载[并和再]?安装|安装|装一下|装上)(?:一下|一个)?(.+?)(?:到(?:我的)?(?:电脑|本机)上?)?$/u.exec(text);
  const downloadOnly = /^(?:只|仅|单独)?下载(.+?)(?:[，,、]?(?:不要安装|不需要安装|无需安装|暂时(?:先)?不(?:要)?安装|先不(?:要)?安装|不用安装|但别安装))$/u.exec(text);
  const download = /^(?:下载|获取)(.+)$/u.exec(text);
  const englishInstall = /^(?:please\s+)?(?:download and install|install)\s+(.+?)(?:\s+to\s+(?:my\s+)?(?:desktop|downloads?))?$/iu.exec(text);
  const englishDownload = /^(?:please\s+)?download\s+(.+?)(?:\s+to\s+(?:my\s+)?(?:desktop|downloads?))?$/iu.exec(text);
  const match = install ? { value: install[1], action: 'install' as const }
    : downloadOnly ? { value: downloadOnly[1], action: 'download' as const }
      : download ? { value: download[1], action: 'download' as const }
        : englishInstall ? { value: englishInstall[1], action: 'install' as const }
          : englishDownload ? { value: englishDownload[1], action: 'download' as const } : undefined;
  if (!match) return;
  let query = match.value.trim()
    .replace(/(?:的)?(?:离线)?安装(?:程序包|程序|包|文件|器)$/u, '')
    .replace(/\s*(?:installer|installation(?: package)?|setup(?:\.exe?)?)$/iu, '')
    .replace(/(?:的)?(?:官方版|最新版|官方|最新)$/u, '')
    .replace(/^(?:the|a|an)\s+/iu, '')
    .replace(/^(?:windows|pc|桌面|电脑)版/u, '')
    .replace(/(?:的)?(?:(?:windows|pc|桌面|电脑)版)?(?:应用程序|客户端|应用|软件|程序)$/u, '')
    .trim();
  query = stripDesktopPackageQualifier(query);
  const unsupportedDownloadDestination = match.action === 'download'
    && /(?:到\s*[a-z]\s*(?:盘|[:：])|\bto\s+(?:my\s+)?(?:disk|drive)\b)/iu.test(raw);
  if (query.length < 2 || query.length > 80 || unsupportedDownloadDestination || /[\p{Cc}\p{Cf}`'"“”《》<>/\\;|&]/u.test(query)
    || /(?:^|\s)--?|\.(?:exe|msi|bat|cmd)$/iu.test(query)
    || /(?:视频|图片|网页|网站|内容|技能|skills?)$/iu.test(query)
    || /(?:和|与|及|、|,|，|\s+(?:and|or)\s+)/iu.test(query)
    || /(?:并(?:运行|启动|打开)|然后(?:运行|启动|打开)|再(?:运行|启动|打开)|and\s+(?:run|launch|open)|then\s+(?:run|launch|open))/iu.test(query)
    || /^(?:软件|应用|应用程序|程序|浏览器|software|application|app|program|browser)$/iu.test(query)) return;
  const location = match.action === 'download' ? downloadLocation.exec(raw) : null;
  const destination: LocalDownloadDestination = location?.[1] === '桌面' || location?.[2]?.toLowerCase() === 'desktop' ? 'desktop' : 'downloads';
  return { kind: 'package', packageQuery: query, action: match.action,
    ...(match.action === 'download' && destination === 'desktop' ? { destination } : {}) };
}
function diskQuestionTail(value: string) {
  return /^(?:的)?(?:还剩下?|还剩余|还有|剩余|剩下|剩|可用|有|总|已用|可用的)?(?:多少|多大)?(?:可用|剩余|空闲|可用的)?(?:存储空间|磁盘空间|硬盘空间|空间|容量|存储|内存)?(?:还剩多少|还有多少|是多少|有多少|有多大|多大|情况|多少|吗)?$/u.test(value);
}
function applicationInventoryRequest(text: string): LocalDeviceRequest | undefined {
  const subject = text.replace(/^(?:查看|检查|查询|统计|列出|列一下|显示|看看|看一下|看下|查一下|告诉我|数一下|数数)?(?:目前|当前|现在)?(?:我(?:的)?(?:这台)?(?:电脑|计算机)|这台(?:电脑|计算机)|本机|本设备|电脑)?(?:上|里|中)?(?:目前|当前|现在)?/u, '');
  const zh = /^(?:总共|一共)?(?:已经?安装了?|安装了?|装了?|已装)(?:的|有)?(?:一共|总共)?(?:有)?(?:多少个?|几个|哪些|什么)?(?:桌面)?(?:软件|应用程序|应用|程序)(?:列表|清单|(?:一共|总共)?有(?:多少个?|几个|哪些))?$/u;
  const en = /^(?:please)?(?:list|show|howmany|what|which)(?:all|me)?(?:the|my)?(?:installed)?(?:desktop)?(?:applications|apps|programs)(?:areinstalled)?(?:on(?:my|this)(?:pc|computer))?$/u;
  if (zh.test(subject)) {
    // A bare command like “安装软件” must never trigger an inventory read.
    if (!/(?:几个|多少|哪些|什么|列表|清单|查看|检查|查询|列出|统计|看看|查一下|列一下|显示|数一下|数数)/u.test(text)) return;
  } else if (!en.test(text) || !/(?:installed|on(?:my|this))/u.test(text)) return;
  return { kind: 'applications', detail: /(?:几个|多少|数一下|数数|howmany)/u.test(text) && !/(?:列出|清单|列表|哪些)/u.test(text) ? 'count' : 'list' };
}

function diskRequest(text: string, raw: string): LocalDeviceRequest | undefined {
  const subject = text.replace(/^(?:查一下|查询|检查一下|检查|查看一下|查看|看看|再看看|再查一下|看一下|告诉我|读取|显示|获取|检测一下)?(?:我这台|我的|我|这台|当前|本台)?(?:电脑|计算机|本机|机器|设备)?的?/u, '');
  const multiple = subject.match(/^((?:[a-z](?:盘|[:：])(?:和|与|、|,|，)?){2,})(.+)$/iu);
  if (multiple && multiple[2] && diskQuestionTail(multiple[2])) {
    const drives = [...multiple[1].matchAll(/([a-z])(?:盘|[:：])/giu)].map(match => match[1].toUpperCase());
    const uniqueDrives = [...new Set(drives)];
    if (uniqueDrives.length >= 2) return { kind: 'disk', drives: uniqueDrives };
  }
  const disk = /^(?:磁盘|硬盘)?(?:([a-z])[:：]?盘|([a-z])[:：]|系统盘|磁盘|硬盘)的?(?:还剩下?|还剩余|还有|剩余|剩下|剩|可用|有|总|已用|可用的)?(?:多少|多大)?(?:可用|剩余|空闲|可用的)?(?:存储空间|磁盘空间|硬盘空间|空间|容量|存储|内存)?(?:还剩多少|还有多少|是多少|有多少|有多大|多大|情况|多少|吗)?$/u.exec(subject);
  if (disk && !/^(?:[a-z]盘|[a-z][:：]|磁盘|硬盘|系统盘)$/u.test(subject)) {
    return { kind: 'disk', drive: (disk[1] || disk[2])?.toUpperCase() };
  }
  const enDisk = /^(?:how much |check |show )?(?:free |available |remaining )?(?:disk |storage )?space (?:is (?:left |available )?)?on (?:my )?(?:drive )?([a-z])(?::| drive)?$/iu.exec(raw);
  if (enDisk) return { kind: 'disk', drive: enDisk[1].toUpperCase() };
}
function followUpDrive(value: string): string | undefined {
  const raw = value.trim().replace(/[。！？!.?]+$/u, '');
  const chinese = /^(?:那|那么|那个)?([a-z])(?:盘|[:：])(?:呢|怎么样|还剩多少|还有多少空间|剩余空间|空间)?$/iu.exec(compact(raw));
  if (chinese) return chinese[1].toUpperCase();
  const english = /^whatabout([a-z])(?::|drive)?$/iu.exec(compact(raw));
  return english?.[1].toUpperCase();
}

const VIDEO_SHARE_HOSTS = [
  'youtube.com', 'youtu.be', 'bilibili.com', 'b23.tv', 'douyin.com', 'iesdouyin.com', 'tiktok.com',
  'vimeo.com', 'twitch.tv', 'kuaishou.com', 'ixigua.com',
];
function isVideoShareUrl(url: URL) {
  const hostname = url.hostname.toLowerCase().replace(/^www\./u, '');
  return VIDEO_SHARE_HOSTS.some(host => hostname === host || hostname.endsWith('.' + host));
}
function isExplicitFileDownloadContext(value: string) {
  const cleaned = value.replace(/[，,、。:：!！?？]/gu, ' ').trim();
  const context = compact(cleaned);
  if (!context || /(?:视频|电影|剧集|直播回放|musicvideo|video|youtube|bilibili|douyin|tiktok)/iu.test(context)) return false;
  if (/(?:项目|仓库|工作区|当前文件夹|repository|workspace|project)/iu.test(context)) return false;
  if (!/(?:本机|本地|电脑|下载目录|下载文件夹|桌面|downloads?|desktop|computer|localmachine)/iu.test(context)) return false;
  const chineseContext = compact(stripConversationalLead(cleaned).replace(/^(?:我需要|我希望|我想要)\s*/u, ''));
  const chineseVerbLast = /^(?:把)?(?:这个|该|此)?(?:文件|链接(?:中的文件)?|附件|安装包)?(?:下载|保存)(?:下来)?(?:到(?:我的)?(?:本机|本地|电脑|下载目录|下载文件夹|桌面))?$/u;
  const chineseVerbFirst = /^(?:下载|保存)(?:这个|该|此)?(?:文件|链接(?:中的文件)?|附件|安装包)?(?:下来)?(?:到(?:我的)?(?:本机|本地|电脑|下载目录|下载文件夹|桌面))?$/u;
  const english = /^(?:(?:please|kindly|helpme|canyou|couldyou|ineedto|iwantto)?)(?:directly)?(?:download|save)(?:(?:this|that|the|a|an)?(?:file|link|attachment|installer|package))?(?:to(?:my)?(?:computer|localmachine|downloads?|desktop))?$/iu;
  return chineseVerbLast.test(chineseContext) || chineseVerbFirst.test(chineseContext) || english.test(context);
}
function explicitFileDownloadRequest(value: string): LocalDeviceRequest | undefined {
  if (value.length > 4_096 || /[\r\n`'"“”<>]/u.test(value)) return;
  const matches = [...value.matchAll(/https?:\/\/[^\s<>"'`]+/giu)];
  if (matches.length !== 1) return;
  const match = matches[0];
  const urlText = match[0].replace(/[，。；;！？!?\])】》]+$/u, '');
  let url: URL;
  try { url = new URL(urlText); } catch { return; }
  const before = value.slice(0, match.index);
  const after = value.slice((match.index ?? 0) + match[0].length);
  const context = `${before} ${after}`.replace(/[，,、。:：!！?？]/gu, ' ').replace(/\s+/gu, ' ').trim();
  if (!isExplicitFileDownloadContext(context) || isVideoShareUrl(url)) return;
  const destination = /(?:桌面|desktop)/iu.test(context) ? 'desktop' : 'downloads';
  return { kind: 'file', url: urlText, ...(destination === 'desktop' ? { destination } : {}) };
}

export type LocalDeviceRequestContext = {
  previousUserText?: unknown;
  previousUserTexts?: readonly unknown[];
  allowIncompleteContinuation?: boolean;
};

function isLocalDeviceContinuation(value: string) {
  const text = value.trim().replace(/[。！？!.?]+$/u, '');
  return /(?:我知道|我明白|确实)?[^。！？!?]{0,48}(?:没(?:有)?|未)(?:下载|安装|执行|完成)[^。！？!?]{0,48}(?:但|可是|不过)[^。！？!?]{0,40}(?:你|平台|助手)[^。！？!?]{0,30}(?:要|请|得|帮我)[^。！？!?]{0,24}(?:下载|安装|执行|完成)/u.test(text)
    || /(?:直接)?(?:帮我)?把(?:这个|刚才的|上一个)?任务(?:做完|完成|搞定)|(?:直接)?继续(?:帮我)?(?:完成|执行|下载|安装|做完|搞定)(?:刚才的)?(?:任务|事)?|直接帮我(?:下载|安装|执行|完成)(?:它|这个|刚才的任务)?/u.test(text);
}

function continuePreviousDeviceRequest(value: string, context: LocalDeviceRequestContext): LocalDeviceRequest | undefined {
  if (!context.allowIncompleteContinuation || !isLocalDeviceContinuation(value)) return;
  const previous = [
    ...(Array.isArray(context.previousUserTexts) ? context.previousUserTexts : []),
    context.previousUserText,
  ];
  for (const candidate of previous.reverse()) {
    const request = selectLocalDeviceRequest(candidate);
    if (request?.kind === 'package' && (request.action === 'download' || request.action === 'install')) return request;
    if (request?.kind === 'disk' || request?.kind === 'applications' || request?.kind === 'system') return request;
  }
}

/** Match direct turns and narrowly scoped disk follow-ups. Never mine assistant text, attachments or quoted instructions for host actions. */
export function selectLocalDeviceRequest(value: unknown, context: LocalDeviceRequestContext = {}): LocalDeviceRequest | undefined {
  if (typeof value !== 'string') return;
  const fileDownload = explicitFileDownloadRequest(value);
  if (fileDownload) return fileDownload;
  if (value.length > 140 || /[\r\n`'"“”《》<>]/u.test(value)) return;
  const raw = stripDeviceDeliveryReceiptTail(
    stripLocalReadOnlyQualifiers(value.trim().replace(/[。！？!.?]+$/u, '')),
  );
  if (packageCapabilityQuestion(raw)) return;
  const text = compact(stripConversationalLead(raw));
  if (!text) return;
  const applications = applicationInventoryRequest(text);
  if (applications) return applications;
  const pkg = matchPackage(text);
  if (pkg) return pkg;
  const english = /^(?:please\s+)?(?:(?:download and )?install|is)\s+(.+?)(?:\s+desktop(?: app)?)?(?:\s+installed)?$/iu.exec(raw);
  if (english) {
    const query = /\binstalled$/iu.test(raw);
    if (query === /^(?:please\s+)?is\s/iu.test(raw)) {
      const packageRequestResult = packageRequest(english[1], query ? 'inspect' : 'install');
      if (packageRequestResult) return packageRequestResult;
    }
  }
  const englishDownload = /^(?:please\s+)?download\s+(.+)$/iu.exec(raw);
  if (englishDownload) {
    const packageRequestResult = packageRequest(englishDownload[1], 'download');
    if (packageRequestResult) return packageRequestResult;
  }
  const dynamicPackage = unknownPackageRequest(raw);
  if (dynamicPackage) return dynamicPackage;
  const continued = continuePreviousDeviceRequest(value, context);
  if (continued) return continued;
  const disk = diskRequest(text, raw);
  if (disk) return disk;
  const followUp = followUpDrive(raw);
  if (followUp && typeof context.previousUserText === 'string') {
    const previous = selectLocalDeviceRequest(context.previousUserText);
    if (previous?.kind === 'disk') return { kind: 'disk', drive: followUp };
  }
  const subject = text.replace(/^(?:查一下|查询|检查一下|检查|查看一下|查看|看看|再看看|再查一下|看一下|告诉我|读取|显示|获取|检测一下)?(?:我这台|我的|我|这台|当前|本台)?(?:电脑|计算机|本机|机器|设备)?的?/u, '');
  if (subject === text && !/^(?:cpu|内存|运行时间|系统版本|硬件配置)(?:型号|占用|使用情况|还剩多少|是多少|有多大|还有多少|多大)$/iu.test(subject)) return;
  if (/^(?:cpu|处理器)(?:的?型号|信息|是什么型号|是什么|有几核)?$/u.test(subject)) return { kind: 'system', detail: 'cpu' };
  if (/^(?:内存|ram)(?:占用|使用情况|还剩多少|是多少|有多大|还有多少|多大|容量|剩余多少)?$/u.test(subject)) return { kind: 'system', detail: 'memory' };
  if (/^(?:操作系统|系统)(?:的?版本号?|版本是多少|是什么版本|是什么)?$/u.test(subject)) return { kind: 'system', detail: 'os' };
  if (/^(?:开机多久了?|运行了多久|已运行多久|运行时间|开机时长)$/u.test(subject)) return { kind: 'system', detail: 'uptime' };
  if (/^(?:硬件配置|系统信息|配置|硬件信息|配置是什么)$/u.test(subject)) return { kind: 'system', detail: 'all' };
}
