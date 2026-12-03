import { randomUUID } from 'node:crypto';
import { applicationJson } from '@/apps/api/agent-application-contract';
import { isSanmaoDocsDirectory, matchSanmaoDocs, SANMAO_DOCS_TOPICS } from '@/packages/agent-core/sanmao-docs-request';
import { SANMAO_DOCS_PUBLIC_PATH, SANMAO_DOCS_SKILL_ID, SANMAO_DOCS_SKILL_NAME, SANMAO_DOCS_TOOL, type SanmaoDocsRequest } from '@/packages/contracts/sanmao-docs';
import type { SkillCapabilityPorts } from '@/packages/contracts/skill';
import type { ToolDefinition } from '@/packages/contracts/tool';
import type { RuntimeObserver } from '@/packages/contracts/observability';
import { ToolRuntime } from '@/packages/tool-runtime/runtime';

const skill = { id: SANMAO_DOCS_SKILL_ID, name: SANMAO_DOCS_SKILL_NAME };
const tool: ToolDefinition = {
  id: `native:${SANMAO_DOCS_TOOL}`, name: SANMAO_DOCS_TOOL,
  description: '查询本机随 SANMAO.AI 分发的公开用法指南。问题留空时列出可查询的主题。',
  source: 'native', risk: 'read', tags: ['skill'], permissions: ['fs:read'], gating: (context) => context.skillsEnabled,
  schema: { type: 'object', additionalProperties: false, required: ['question'], properties: { question: { type: 'string', maxLength: 1_000 } } },
};

const articlePath = (id: string) => `references/${id}.md`;
const reference = ({ id, title }: { id: string; title: string }) => `[${title}](${SANMAO_DOCS_PUBLIC_PATH}/${articlePath(id)})`;
const topicList = SANMAO_DOCS_TOPICS.map((entry) => `- ${reference(entry)}`).join('\n');

export async function runSanmaoDocs(input: {
  request: SanmaoDocsRequest;
  skillsEnabled: boolean;
  skills: Pick<SkillCapabilityPorts, 'readSkill' | 'readSkillFile' | 'recordSkillUsage'>;
  signal: AbortSignal;
  runId?: string | null;
  observer: RuntimeObserver;
  onLookup: () => void;
}) {
  const reply = (message: string, active = false) => applicationJson({
    ok: true, message, files: [], images: [], deliverable: 'TEXT', ...(active ? { skills: [skill] } : {}),
  });
  const selected = input.skillsEnabled ? input.skills.readSkill(skill.id, { pending: false }) : null;
  if (!selected?.enabled) return input.request.explicit ? reply('可以在「技能管理」中启用技能系统及「SANMAO.AI 平台指南」。如已启用，请检查当前安装是否包含内置指南。') : null;

  const result: { message?: string } = {};
  const runtime = new ToolRuntime({
    context: { skillsEnabled: true, fileGeneration: false, deliveryRequest: false, imageAllowed: false, mcpAdmin: false, canvas: false },
    extraTools: [tool], observer: input.observer,
    authorize: ({ args }) => typeof args.question === 'string' && args.question.length <= 1_000 && Object.keys(args).length === 1
      ? 'allow' : { deny: '平台指南查询参数无效。' },
    execute: async ({ call, args }) => {
      input.signal.throwIfAborted();
      input.onLookup();
      const question = String(args.question);
      const directory = isSanmaoDocsDirectory(question);
      const topic = directory ? undefined : matchSanmaoDocs(question);
      if (!topic) {
        const heading = directory ? '可以查询这些 SANMAO.AI 用法。' : '本地指南没有找到匹配主题，可以查询以下内容。';
        result.message = `${heading}\n\n${topicList}\n\n例如输入 \`/sanmao-docs 终端执行\`。`;
      } else {
        const file = input.skills.readSkillFile(skill.id, articlePath(topic.id), { pending: false });
        if (file && !file.binary && !file.truncated && file.text.trim()) {
          result.message = `${file.text.trim()}\n\n本地来源 · ${reference(topic)}`;
        }
      }
      return { results: [{ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result.message
        ? { ok: true, reference: topic?.id ?? 'directory' }
        : { ok: false, error: '本次未能读取对应的本地指南。' }) }] };
    },
  });
  const id = `${input.runId || randomUUID()}:${SANMAO_DOCS_TOOL}`;
  const outcome = await runtime.execute({ id, function: { name: SANMAO_DOCS_TOOL, arguments: JSON.stringify({ question: input.request.question }) } });
  input.signal.throwIfAborted();
  if (!result.message || outcome.failure) {
    const message = '本次未能读取对应的本地指南。请检查 SANMAO.AI 的安装文件是否完整。';
    return applicationJson({ ok: false, message, files: [], images: [], deliverable: 'TEXT' }, { publicError: message });
  }
  try { input.skills.recordSkillUsage(skill.id, { pending: false }); } catch { /* Usage telemetry is best effort. */ }
  return reply(result.message, true);
}
