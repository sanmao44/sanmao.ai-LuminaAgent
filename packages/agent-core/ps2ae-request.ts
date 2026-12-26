import { PS2AE } from '../contracts/ps2ae';

/** A draft must carry the command or skill chip. Never infer file handling from a filename or task description. */
export function isPs2AeInvocation(instruction: string, skillId?: unknown): boolean {
  if (skillId && skillId !== PS2AE.id) return false;
  const text = instruction.trimStart();
  if (text.split(/\s+/, 1)[0].toLowerCase() === PS2AE.command) return true;
  const prefix = /^(?:用|使用|请用|请使用)\s*「([^「」\n]+)」技能[:：]/u.exec(text);
  return prefix?.[1].toLowerCase() === PS2AE.name;
}

/** Natural-language shortcuts can suggest the tool only on standalone text turns. */
export function selectPs2AeRequest(instruction: string, skillId?: unknown, hasAttachments = false): boolean {
  const text = instruction.trim();
  if (!text || (skillId && skillId !== PS2AE.id)) return false;
  if (skillId === PS2AE.id || isPs2AeInvocation(text)) return true;
  if (hasAttachments || text.startsWith('/') || /^(?:用|使用|请用|请使用)\s*「/.test(text)) return false;
  if (text.length > 96 || /[?？\n]|如何|怎么|为什么|能否|不要|别用|实现|开发|代码|原理|教程|介绍|脚本编写|对比|区别|解释|写一个|安装/u.test(text)) return false;
  const compact = text.replace(/\s+/g, '').replace(/[。！!]+$/, '');
  if (compact.toLowerCase().replace(/^(?:请|帮我|请帮我)?(?:打开|启动|使用|运行|调用)?/, '') === PS2AE.name) return true;
  if (/^(?:请|帮我|请帮我)?(?:把|将)?PS(?:转成?|→|->)AE(?:分层|动画)?$/i.test(compact)) return true;
  if (/^(?:请|帮我|请帮我)?(?:打开|启动|使用|运行|调用)?PS2AE(?:图层整理|工具)?$/i.test(compact)) return true;
  return /^(?:请|帮我|请帮我|麻烦)?(?:把|将|给我|打开|整理|优化|清理|处理|转换|批量|这个|这些|PSD|PSB|PS图层|Photoshop)/i.test(compact)
    && /(?:PSD|PSB|PS图层|Photoshop|PS设计稿).{0,42}(?:AE(?![a-z])|AfterEffects)/i.test(compact)
    && /整理|优化|清理|处理|转|导入|动画|分层|→|->/u.test(compact);
}
