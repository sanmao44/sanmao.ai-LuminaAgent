import { isValidArtifactId, TEXT_FILE_MAX_PER_CALL, TEXT_FILE_VERIFY_TOOL, type ArtifactDescriptor, type TextArtifactDeliveryPort } from '../contracts/artifact';
import type { ToolRuntimeCall, ToolRuntimeExecution } from './runtime';

export const TEXT_FILE_GENERATE_TOOL = 'file_generate';
const TEXT_EXT = /\.(?:md|markdown|txt|json|csv|tsv|yaml|yml|xml|css|js|jsx|ts|tsx|svg|py|java|sql|sh|ps1)$/i;
const MAX_ATTEMPTS = 2;

function record(input: unknown): Record<string, unknown> | undefined {
  return input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : undefined;
}

export function textArtifactFilename(input: unknown): string | undefined {
  return typeof input === 'string' && input.length <= 120 && input.trim() === input
    && !input.startsWith('.') && !['.', ' '].includes(input.at(-1) || '') && !/\s{2,}|[^\S ]/u.test(input) && /^[^<>:"/\\|?*\u0000-\u001f\u007f]+$/u.test(input)
    && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])\./i.test(input) && TEXT_EXT.test(input) ? input : undefined;
}

/** Read a simple, explicit output list, e.g. “生成 Markdown 报告文件：a.md、b.md”。 */
export function declaredTextArtifacts(instruction: string): string[] {
  const tail = instruction.match(/(?:交付|生成|导出|输出|保存|写成)[^，。；：:\n]{0,32}[：:]\s*([^。；！\n]+)/u)?.[1];
  if (!tail) {
    const named = instruction.match(/(?:文件名|命名为|保存为|叫做|名为)\s*[：:]?\s*["“「\x60]?([^\s"”」\x60，,。；！]+)/u)?.[1];
    if (named) return textArtifactFilename(named) ? [named] : [];
    return /(?:写成|生成|交付|输出|保存|导出)\s*(?:一份|一个)\s*(?:markdown|md)\s*(?:格式\s*的?)?\s*(?:报告|文件|文档)/iu.test(instruction)
      ? ['报告.md'] : [];
  }
  const files = tail.replace(/[，,\s]+$/u, '').split(/[、,，]/u).map((item) => textArtifactFilename(item.trim().replace(/^(?:["“「`])|(?:["”」`])$/gu, '')));
  if (files.length > TEXT_FILE_MAX_PER_CALL || !files.every((name): name is string => Boolean(name))) return [];
  return [...new Map(files.map((name) => [name.toLowerCase(), name])).values()];
}

type Receipt = { artifact: ArtifactDescriptor; bytes: Uint8Array; verified: boolean; checks: number };
type Target = { name: string; attempts: number; unknown?: boolean; receipt?: Receipt };
type Normalize = (input: { filename: string; content: unknown; encoding?: unknown }, index: number) => { mimeType: string; content?: string; encoding?: string } | null;

/** Turn-scoped receipts. Artifact bytes themselves are owned by the existing store. */
export function createTextArtifactDelivery(port: TextArtifactDeliveryPort, names: readonly string[], normalize: Normalize) {
  const targets = new Map<string, Target>(names.map((name) => [name.toLowerCase(), { name, attempts: 0 }]));
  const output = (call: ToolRuntimeCall, value: Record<string, unknown>): ToolRuntimeExecution => ({
    results: [{ role: 'tool', tool_call_id: call.id, content: JSON.stringify(value) }],
  });
  const incomplete = () => [...targets.values()].filter((target) => !target.receipt?.verified);
  return {
    handles: (name: string) => name === TEXT_FILE_GENERATE_TOOL || name === TEXT_FILE_VERIFY_TOOL,
    isRetry(call: ToolRuntimeCall) {
      try {
        const args = record(JSON.parse(call.function.arguments || '{}'));
        if (call.function.name === TEXT_FILE_VERIFY_TOOL) return Boolean(targets.get(String(args?.filename || '').toLowerCase())?.receipt?.checks);
        return Array.isArray(args?.files) && args.files.some((file) => {
          const target = targets.get(String(record(file)?.filename || '').toLowerCase());
          return target && target.attempts > 0;
        });
      } catch { return false; }
    },
    files: () => [...targets.values()].flatMap(({ receipt }) => receipt?.verified ? [{
      artifactId: receipt.artifact.id, name: receipt.artifact.name, size: receipt.artifact.size,
      mimeType: receipt.artifact.mimeType, downloadUrl: receipt.artifact.downloadUrl,
    }] : []),
    complete: () => targets.size > 0 && incomplete().length === 0,
    next: () => ({
      missing: incomplete().filter(({ receipt, unknown, attempts }) => !receipt && !unknown && attempts < MAX_ATTEMPTS).map(({ name }) => name),
      unverified: incomplete().filter(({ receipt }) => receipt && receipt.checks < MAX_ATTEMPTS).map(({ name }) => name),
      awaitingReview: incomplete().filter(({ receipt, unknown, attempts }) => unknown || (receipt ? receipt.checks >= MAX_ATTEMPTS : attempts >= MAX_ATTEMPTS)).map(({ name }) => name),
    }),
    async execute(call: ToolRuntimeCall, args: Record<string, unknown>, signal: AbortSignal): Promise<ToolRuntimeExecution> {
      signal.throwIfAborted();
      if (call.function.name === TEXT_FILE_VERIFY_TOOL) {
        const name = textArtifactFilename(args.filename);
        const receipt = name ? targets.get(name.toLowerCase())?.receipt : undefined;
        if (!receipt) return output(call, { ok: false, errorCode: 'INVALID_TOOL_ARGUMENTS', error: '请选择本轮文件生成工具已返回的文件名。' });
        if (!receipt.verified && receipt.checks < MAX_ATTEMPTS) {
          receipt.checks += 1;
          const found = await port.read(receipt.artifact.id, receipt.bytes.length, signal).catch(() => null);
          signal.throwIfAborted();
          receipt.verified = Boolean(found && found.length === receipt.bytes.length && found.every((value, index) => value === receipt.bytes[index]));
        }
        return output(call, receipt.verified
          ? { ok: true, verified: true, filename: receipt.artifact.name, artifactId: receipt.artifact.id, size: receipt.bytes.length }
          : { ok: false, error: '未能确认仓库中的文件与生成内容一致。请重新核验，勿重写该文件。' });
      }
      if (!Array.isArray(args.files) || !args.files.length || args.files.length > TEXT_FILE_MAX_PER_CALL) {
        return output(call, { ok: false, errorCode: 'INVALID_TOOL_ARGUMENTS', error: 'files 不能为空，且不得超过本轮文件数上限。' });
      }
      const saved: Array<{ filename: string; artifactId: string; reused?: true }> = [];
      const failures: Array<{ filename?: string; reason: string }> = [];
      for (const [index, raw] of args.files.entries()) {
        signal.throwIfAborted();
        const item = record(raw);
        const name = textArtifactFilename(item?.filename);
        const key = name?.toLowerCase();
        if (!key || !name || !item) { failures.push({ reason: '请输入安全的文本文件名。' }); continue; }
        if (names.length && !targets.has(key)) { failures.push({ filename: name, reason: '该文件名不在用户指定的交付清单中。' }); continue; }
        const target = targets.get(key) ?? { name, attempts: 0 };
        if (!targets.has(key) && targets.size >= TEXT_FILE_MAX_PER_CALL) { failures.push({ filename: name, reason: '达到文件数上限。' }); continue; }
        targets.set(key, target);
        if (target.receipt) { saved.push({ filename: target.receipt.artifact.name, artifactId: target.receipt.artifact.id, reused: true }); continue; }
        if (target.unknown || target.attempts >= MAX_ATTEMPTS) { failures.push({ filename: name, reason: '该文件已达到尝试上限或写入状态待核对。' }); continue; }
        target.attempts += 1;
        const file = normalize({ filename: target.name, content: item.content, encoding: item.encoding }, index);
        if (!file?.content || file.encoding !== 'utf8') { failures.push({ filename: name, reason: '文本为空、不完整或格式无效。此文件尚未写入。' }); continue; }
        const bytes = new TextEncoder().encode(file.content);
        try {
          const artifact = await port.save({ name: target.name, mimeType: file.mimeType, data: bytes }, signal);
          signal.throwIfAborted();
          if (!isValidArtifactId(artifact.id) || artifact.kind !== 'file' || artifact.name !== target.name || artifact.mimeType !== file.mimeType || artifact.size !== bytes.length || artifact.downloadUrl !== `/api/artifacts/${artifact.id}`) {
            throw new Error('Missing artifact receipt');
          }
          target.receipt = { artifact, bytes, verified: false, checks: 0 };
          saved.push({ filename: artifact.name, artifactId: artifact.id });
        } catch {
          signal.throwIfAborted();
          target.unknown = true;
          failures.push({ filename: name, reason: '写入回执无法确认。为避免重复产出，不能自动重写此文件。' });
        }
      }
      return output(call, { ok: failures.length === 0, files: saved, failures,
        ...(failures.length ? { error: '部分文件没有收到有效回执。只补齐失败项，再逐份核验。' } : {}),
      });
    },
  };
}
