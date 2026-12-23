import { randomUUID } from 'node:crypto';
import { applicationJson } from '@/apps/api/agent-application-contract';
import { toolApprovalPolicy } from '@/lib/agent/approval';
import { skillInstallTool } from '@/lib/tools/skills';
import type { RuntimeObserver } from '@/packages/contracts/observability';
import type { SkillCapabilityPorts, SkillSettings } from '@/packages/contracts/skill';
import { executeSkillCapability } from '@/packages/tool-runtime/skill-capability';
import { ToolRuntime } from '@/packages/tool-runtime/runtime';

function installFailure(detail: string) {
  const status = /\bHTTP (\d{3})\b/.exec(detail)?.[1];
  if (/已有同名|已存在/u.test(detail)) return '技能库已有同名技能。请在「技能」面板查看已启用和待确认的版本。';
  if (/没有找到 SKILL\.md|找不到.+SKILL\.md/u.test(detail)) return '仓库里未检索到 SKILL.md。请提供含 SKILL.md 的目录链接，或在「技能」面板导入技能 ZIP。';
  if (/未找到目录|匹配多个目录/u.test(detail)) return '指定目录无法唯一定位到技能。请检查仓库分支和技能目录路径。';
  if (status) return `GitHub 读取失败（HTTP ${status}）。请检查仓库访问权限，或下载 ZIP 后从「技能」面板导入。`;
  return '本次未能导入技能。可以重新提交正确的技能目录链接，或从「技能」面板导入 ZIP。';
}

export async function runGithubSkillInstall(input: {
  url: string;
  skills: SkillCapabilityPorts;
  settings: SkillSettings;
  recovery: unknown;
  signal: AbortSignal;
  observer: RuntimeObserver;
  runId?: string | null;
  onInstall: () => void;
}) {
  const reply = (message: string, fields: Record<string, unknown> = {}) => applicationJson({
    ok: true, message, deliverable: 'TEXT', images: [], files: [], ...fields,
  });
  const fail = (message: string, status: number) => applicationJson({
    ok: false, message, error: message, deliverable: 'TEXT', images: [], files: [],
  }, { status, publicError: message });
  if (!input.settings.enabled) return fail('请在「技能」面板启用技能功能后再导入。', 409);
  if (input.recovery) return fail('上次导入的结果需要核对。请先查看「技能」面板，再按需重新发起导入。', 409);
  if (toolApprovalPolicy(skillInstallTool.id) === 'block') return fail('当前工具策略禁止导入技能。请在工具设置中检查导入权限。', 403);

  const runtime = new ToolRuntime({
    context: { skillsEnabled: true, fileGeneration: false, deliveryRequest: false, imageAllowed: false, mcpAdmin: false, canvas: false },
    extraTools: [skillInstallTool], observer: input.observer,
    authorize: ({ args }) => args.url === input.url && Object.keys(args).length === 1 ? 'allow' : { deny: '技能仓库和本轮请求不一致。' },
    execute: async ({ call, args }) => {
      input.signal.throwIfAborted();
      input.onInstall();
      const result = await executeSkillCapability({
        state: { skillToolCalls: 0, skillInstalls: 0, usedSkills: [] }, call, args,
        skillContext: { settings: input.settings, skills: [], pending: [], indexSection: '', toolHint: '' },
        skillPorts: input.skills, signal: input.signal, installer: { kind: 'agent', name: 'SANMAO.AI', detail: 'GitHub 导入' },
        parseToolArguments: () => args,
      });
      return { results: [result] };
    },
  });
  const id = `${input.runId || randomUUID()}:${skillInstallTool.name}`;
  const outcome = await runtime.execute({ id, function: { name: skillInstallTool.name, arguments: JSON.stringify({ url: input.url }) } });
  input.signal.throwIfAborted();
  const result = JSON.parse(String(outcome.results[0]?.content || '{}')) as Record<string, unknown>;
  if (result.status === 'needs-selection' && Array.isArray(result.directories)) {
    const directories = result.directories.filter((dir): dir is string => typeof dir === 'string' && /^[\w./-]{1,180}$/.test(dir));
    const listing = directories.map((dir) => `- \`${dir}\``).join('\n');
    return reply(`这个仓库有多个技能。请在「技能」面板粘贴同一仓库链接选择要导入的目录，也可以发送所选目录的 GitHub 链接并说“安装”。${listing ? '\n\n' + listing : ''}`);
  }
  if (result.ok !== true || outcome.failure || typeof result.name !== 'string') {
    return fail(installFailure(typeof result.error === 'string' ? result.error : ''), 422);
  }
  const name = result.name.replace(/[^\p{L}\p{N} ._-]/gu, '').trim() || '技能';
  const attachments = Array.isArray(result.files) ? result.files.length : 0;
  const details = attachments ? `，已保存 ${attachments} 个附件` : '';
  const warning = Array.isArray(result.warnings) && result.warnings.length ? ' 部分附件未能导入，可在取得完整 ZIP 后从「技能」面板补齐。' : '';
  const status = result.status === 'pending-confirmation' ? '请在「技能」面板确认后使用。' : '现在可从「技能」面板调用。';
  return reply(`「${name}」已导入${details}。${status}${warning}`, { skillInstalled: true });
}
