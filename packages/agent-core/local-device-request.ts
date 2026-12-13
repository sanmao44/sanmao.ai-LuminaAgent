import type { LocalDeviceRequest } from '../contracts/local-device';

// Only curated identities may cross the native install boundary. Aliases are for matching, never CLI arguments.
const packages = [
  ['Bilibili.Bilibili', '哔哩哔哩', 'bilibili', 'b站'],
  ['Tencent.WeChat', '微信', 'wechat'],
  ['Tencent.QQ', 'QQ'],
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
export const validPackageVersion = (version: unknown): version is string => typeof version === 'string' && /^\d[\w.+-]{0,63}$/u.test(version);

const compact = (value: string) => value.toLowerCase().replace(/[ \t]/gu, '');
function stripConversationalLead(value: string) {
  let text = value.trim();
  for (let index = 0; index < 4; index += 1) {
    const next = text.replace(/^(?:我想(?:问(?:一下|下)?|了解(?:一下)?|知道|查询)|我想(?=(?:下载|获取|安装|查询|检查|查看|看看))|想(?:问(?:一下|下)?|知道|了解)|我问(?:一下|下)?|请问(?:一下|下)?|麻烦(?:你)?|能不能|可以|请你|请|帮我|给我|替我)\s*/u, '');
    if (next === text) break;
    text = next.replace(/^[，,、:：\s]+/u, '');
  }
  return text;
}
function packageTarget(candidate: string) {
  return candidate
    .replace(/[，,、。:：]?(?:(?:放|保存|存放|存储)?到)?(?:我的)?(?:磁盘|硬盘|电脑|本机|本地|下载目录)(?:上)?$/u, '')
    .replace(/(?:离线)?安装(?:包|程序|文件|器)$/u, '')
    .replace(/(?:installer|installation(?: package)?|setup(?:\.exe)?)$/iu, '')
    .replace(/(?:官方版|最新版|官方|最新)$/u, '')
    .replace(/(?:的)?$/u, '')
    .replace(/^(?:the|a|an)/iu, '')
    .replace(/^(?:windows|pc|桌面|电脑)版/u, '')
    .replace(/(?:的)?(?:(?:windows|pc|桌面|电脑)版)?(?:应用程序|客户端|应用|软件|程序)?$/u, '');
}
function packageRequest(candidate: string, action: 'inspect' | 'install' | 'download'): LocalDeviceRequest | undefined {
  const name = compact(packageTarget(candidate));
  const item = packages.find((aliases) => aliases.some((alias) => compact(alias) === name));
  return item ? { kind: 'package', packageId: item[0], action } : undefined;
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
function diskQuestionTail(value: string) {
  return /^(?:的)?(?:还剩下?|还剩余|还有|剩余|剩下|剩|可用|有|总|已用|可用的)?(?:多少|多大)?(?:可用|剩余|空闲|可用的)?(?:存储空间|磁盘空间|硬盘空间|空间|容量|存储|内存)?(?:还剩多少|还有多少|是多少|有多少|有多大|多大|情况|多少|吗)?$/u.test(value);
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

export type LocalDeviceRequestContext = { previousUserText?: unknown };

/** Match direct turns and narrowly scoped disk follow-ups. Never mine assistant text, attachments or quoted instructions for host actions. */
export function selectLocalDeviceRequest(value: unknown, context: LocalDeviceRequestContext = {}): LocalDeviceRequest | undefined {
  if (typeof value !== 'string' || value.length > 140 || /[\r\n`'"“”《》<>]/u.test(value)) return;
  const raw = value.trim().replace(/[。！？!.?]+$/u, '');
  if (packageCapabilityQuestion(raw)) return;
  const text = compact(stripConversationalLead(raw));
  if (!text) return;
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
  const englishDownload = /^(?:please\s+)?download\s+(.+?)(?:\s+(?:installer|installation(?: package)?|setup(?:\.exe)?))?(?:\s+(?:to|into)\s+(?:my\s+)?(?:disk|drive|computer))?$/iu.exec(raw);
  if (englishDownload) {
    const packageRequestResult = packageRequest(englishDownload[1], 'download');
    if (packageRequestResult) return packageRequestResult;
  }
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