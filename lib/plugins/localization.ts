import { createHash } from 'node:crypto';
import descriptions from './zh-CN-descriptions.json';

type DescriptionTranslation = { sourceHash: string; text: string };
const translations = descriptions as Record<string, DescriptionTranslation>;

export function translateMarketplaceDescription(pluginId: string, source: string) {
  const value = source.trim();
  if (!value || /\p{Script=Han}/u.test(value)) return value || '官方暂未提供插件介绍。';
  const translation = translations[pluginId];
  if (!translation) return '官方简介的中文翻译待补充，请查看插件官方页面。';
  const sourceHash = createHash('sha256').update(value, 'utf8').digest('hex');
  return sourceHash === translation.sourceHash ? translation.text : '官方简介已更新，中文翻译待同步；请查看插件官方页面。';
}
