"use client";

import { Fragment, useEffect, useId, useRef, useState, type ComponentType, type ElementType, type ReactNode } from "react";
import AssistantCodeBlock from "./AssistantCodeBlock";
import AssistantMarkdownTable from "./AssistantMarkdownTable";
import { isChatDirectionHeading } from "@/lib/agent-web";
import { projectDeliveryImageName } from "@/packages/contracts/project-artifact";

type FollowUpDirection = string | { id?: string; label: string; prompt: string; sourceMessageId?: string };
type DirectionPicker = {
  kind: "chat" | "image";
  directions: FollowUpDirection[];
  disabled?: boolean;
  pendingDirection?: string | null;
  submittedDirections?: readonly string[];
  onSelect?: (direction: string) => void | Promise<boolean | void>;
};
type AssistantMarkdownProps = { content: string; Icon: ComponentType<{ name: string; size?: number }>; onNotify: (message: string) => void; directionPicker?: DirectionPicker };

function directionDisplayLabel(direction: FollowUpDirection) {
  const raw = typeof direction === "string" ? direction : direction.label;
  const cleaned = raw
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || raw;
}

function renderInlineMarkdown(text: string): ReactNode[] {
  const pattern = /(!\[[^\]]*\]\([^)\s]+\)|\*\*[^*]+\*\*|__[^_]+__|`[^`]+`|\[[^\]]+\]\((?:https?:\/\/[^)\s]+|\/ps2ae|\/api\/ps2ae\?asset=navigator|\/builtin-skills\/sanmao-docs\/references\/[a-z]+\.md)\)|\*[^*]+\*|_[^_]+_)/g;
  const nodes: ReactNode[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    if (match.index > cursor) nodes.push(text.slice(cursor, match.index));
    const token = match[0];
    if (token.startsWith("![")) {
      const image = token.match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/u);
      nodes.push(image && projectDeliveryImageName(image[2])
        ? <img className="assistant-markdown-image" src={image[2]} alt={image[1]} loading="lazy" decoding="async" style={{ display: "block", maxWidth: "100%", maxHeight: 640, objectFit: "contain", margin: "12px auto", borderRadius: 8 }} key={`${match.index}-image`} />
        : token);
    }
    else if (token.startsWith("**") || token.startsWith("__")) nodes.push(<strong key={`${match.index}-b`}>{token.slice(2, -2)}</strong>);
    else if (token.startsWith("`")) nodes.push(<code className="inline-code" key={`${match.index}-c`}>{token.slice(1, -1)}</code>);
    else if (token.startsWith("[")) {
      const link = token.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+|\/ps2ae|\/api\/ps2ae\?asset=navigator|\/builtin-skills\/sanmao-docs\/references\/[a-z]+\.md)\)$/);
      nodes.push(link
        ? <a href={link[2]} {...(link[2] === "/ps2ae" ? {} : { target: "_blank", rel: "noreferrer" })} key={`${match.index}-a`}>{link[1]}</a>
        : token);
    } else nodes.push(<em key={`${match.index}-i`}>{token.slice(1, -1)}</em>);
    cursor = match.index + token.length;
  }
  if (cursor < text.length) nodes.push(text.slice(cursor));
  return nodes;
}

function splitTableRow(line: string) {
  const value = line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "");
  return value.split(/(?<!\\)\|/u).map((cell) => cell.replace(/\\\|/g, "|").trim());
}

function isTableSeparator(line: string) {
  const cells = splitTableRow(line);
  return cells.length >= 2 && cells.every((cell) => /^:?-{3,}:?$/u.test(cell));
}

const scriptLabel = /^\s*(【[^】]{1,36}】)\s*(.*)$/u;

function isArtifactTitle(line: string) {
  const text = line.trim();
  return text.length <= 80 && (/^《[^》]+》/u.test(text) || /(?:分镜表|脚本|方案|报告|清单|表格|计划|总结)$/u.test(text));
}

function MarkdownBlocks({ lines, fullLines = lines, Icon, onNotify }: Pick<AssistantMarkdownProps, "Icon" | "onNotify"> & { lines: string[]; fullLines?: string[] }) {
  const blocks: ReactNode[] = [];
  let paragraph: string[] = [];
  const flushParagraph = () => {
    if (!paragraph.length) return;
    const current = paragraph;
    paragraph = [];
    if (current.some((line) => scriptLabel.test(line))) {
      for (const line of current) {
        const label = line.match(scriptLabel);
        blocks.push(label
          ? <p className="assistant-script-line" key={`script-${blocks.length}`}><strong>{label[1]}</strong>{label[2] && <> {renderInlineMarkdown(label[2])}</>}</p>
          : <p className="assistant-script-continuation" key={`script-${blocks.length}`}>{renderInlineMarkdown(line)}</p>);
      }
      return;
    }
    blocks.push(<p key={`p-${blocks.length}`}>{current.map((line, index) => <Fragment key={index}>{index > 0 && <br />}{renderInlineMarkdown(line)}</Fragment>)}</p>);
  };
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) { flushParagraph(); index += 1; continue; }
    const heading = line.match(/^(#{1,6})\s+(.+)$/);
    if (!heading && index === 0 && isArtifactTitle(line) && lines.length > 1) {
      flushParagraph();
      blocks.push(<h2 key={`title-${index}`}>{renderInlineMarkdown(line.trim())}</h2>);
      index += 1;
      continue;
    }
    if (heading) { flushParagraph(); const Tag = `h${heading[1].length}` as ElementType; blocks.push(<Tag key={`h-${index}`}>{renderInlineMarkdown(heading[2])}</Tag>); index += 1; continue; }
    const unordered = line.match(/^\s*[-*+]\s+(.+)$/);
    const ordered = line.match(/^\s*(\d+)[.)]\s+(.+)$/);
    if (unordered || ordered) {
      flushParagraph(); const listItems: string[] = []; const orderedList = Boolean(ordered);
      while (index < lines.length) { const item = lines[index].match(orderedList ? /^\s*\d+[.)]\s+(.+)$/ : /^\s*[-*+]\s+(.+)$/); if (!item) break; listItems.push(item[1]); index += 1; }
      const ListTag = (orderedList ? "ol" : "ul") as ElementType; blocks.push(<ListTag key={`list-${index}`} start={ordered && ordered[1] !== "1" ? Number(ordered[1]) : undefined}>{listItems.map((item, itemIndex) => <li key={itemIndex}>{renderInlineMarkdown(item)}</li>)}</ListTag>); continue;
    }
    if (/^>\s?/.test(line)) { flushParagraph(); const quote: string[] = []; while (index < lines.length && /^>\s?/.test(lines[index])) { quote.push(lines[index].replace(/^>\s?/, "")); index += 1; } blocks.push(<blockquote key={`quote-${index}`}>{quote.map((item, quoteIndex) => <Fragment key={quoteIndex}>{quoteIndex > 0 && <br />}{renderInlineMarkdown(item)}</Fragment>)}</blockquote>); continue; }
    const divider = lines[index + 1] || "";
    const columns = line.includes("|") && isTableSeparator(divider) ? splitTableRow(line) : [];
    if (columns.length >= 2 && columns.length === splitTableRow(divider).length) {
      flushParagraph();
      const rows: string[][] = [];
      const tableStart = index;
      index += 2;
      while (index < fullLines.length && fullLines[index].includes("|")) {
        const row = splitTableRow(fullLines[index]);
        if (row.length < 2 || row.length > columns.length || /^\s*(?:#{1,6}\s|>)/u.test(fullLines[index])) break;
        rows.push(row);
        index += 1;
      }
      blocks.push(
        <AssistantMarkdownTable
          key={`table-${tableStart}`} columns={columns} rows={rows}
          visibleRows={lines.length - tableStart - 2}
          renderCell={renderInlineMarkdown} Icon={Icon} onNotify={onNotify}
        />,
      );
      continue;
    }
    paragraph.push(line); index += 1;
  }
  flushParagraph();
  return <>{blocks}</>;
}

function DirectionPicker({ picker, Icon }: { picker: DirectionPicker; Icon: AssistantMarkdownProps["Icon"] }) {
  const [localPendingDirection, setLocalPendingDirection] = useState<string | null>(null);
  const [localSubmittedDirections, setLocalSubmittedDirections] = useState<ReadonlySet<string>>(() => new Set());
  const directionKey = picker.directions.map((direction) => typeof direction === "string" ? direction : `${direction.id || ""}:${direction.prompt}`).join("\u0000");
  useEffect(() => {
    setLocalPendingDirection(null);
    setLocalSubmittedDirections(new Set());
  }, [directionKey]);
  if (!picker.directions.length) return null;
  const submitted = new Set([...(picker.submittedDirections || []), ...localSubmittedDirections]);
  const locked = picker.disabled || Boolean(picker.pendingDirection) || Boolean(localPendingDirection);
  return <div className="agent-direction-options" role="list">{picker.directions.map((direction, index) => {
    const prompt = typeof direction === "string" ? direction : direction.prompt;
    const label = directionDisplayLabel(direction);
    const pending = picker.pendingDirection === prompt || localPendingDirection === prompt;
    const completed = submitted.has(prompt);
    const status = pending ? "处理中" : completed ? "已发送" : "";
    const select = async () => {
      if (locked) return;
      setLocalPendingDirection(prompt);
      try {
        const result = await picker.onSelect?.(prompt);
        if (result !== false) {
          setLocalSubmittedDirections((current) => new Set(current).add(prompt));
        }
      } catch {
        // The parent owns the notification; always unlock this message's actions.
      } finally {
        setLocalPendingDirection(null);
      }
    };
    return <div role="listitem" key={`${index}-${typeof direction === "string" ? direction : direction.id || prompt}`}><button type="button" className={`agent-direction-option${completed ? " is-submitted" : ""}${pending ? " is-pending" : ""}`} disabled={locked || completed} aria-label={`第${index + 1}项：${label}${status ? `（${status}）` : ""}`} aria-busy={pending || undefined} onClick={() => void select()}><span className="agent-direction-option-number">{index + 1}</span><span className="agent-direction-option-copy">{label}</span>{status ? <span className="agent-direction-option-status" aria-live="polite"><Icon name={completed ? "check" : "right"} size={14} />{status}</span> : <span className="agent-direction-option-arrow" aria-hidden="true"><Icon name="right" size={14} /></span>}</button></div>;
  })}</div>;
}

function DirectionSection({ picker, heading, Icon }: { picker: DirectionPicker; heading?: string; Icon: AssistantMarkdownProps["Icon"] }) {
  const headingId = useId();
  const label = heading || (picker.kind === "chat" ? "你还可以继续" : "下一版可尝试方向");
  return <section className={`agent-direction-section ${picker.kind === "chat" ? "chat-direction-section" : "image-direction-section"}`} aria-labelledby={headingId}><h3 id={headingId}>{label}</h3><DirectionPicker picker={picker} Icon={Icon} /></section>;
}

function renderAssistantBlocks(lines: string[], Icon: AssistantMarkdownProps["Icon"], onNotify: AssistantMarkdownProps["onNotify"], directionPicker?: DirectionPicker, options?: { hideDirectionSection?: boolean }) {
  const blocks: ReactNode[] = [];
  let normalLines: string[] = [];
  let codeLanguage: string | null = null;
  let codeLines: string[] = [];
  const flushNormal = () => { if (normalLines.length) { blocks.push(<MarkdownBlocks lines={normalLines} Icon={Icon} onNotify={onNotify} key={`markdown-${blocks.length}`} />); normalLines = []; } };
  let directionInserted = false;
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex];
    const isDirectionHeading = directionPicker && directionPicker.directions.length > 0 && (directionPicker.kind === "chat" ? isChatDirectionHeading(line) : /(?:下一版|下个版本|后续).{0,24}(?:可尝试|尝试方向|调整方向|方向)/i.test(line));
    if (isDirectionHeading && !directionInserted) {
      flushNormal(); if (!options?.hideDirectionSection) blocks.push(<DirectionSection picker={directionPicker} Icon={Icon} heading={line.replace(/^\s*#{1,6}\s*/, "").trim()} key={`directions-${blocks.length}`} />); directionInserted = true;
      lineIndex += 1; while (lineIndex < lines.length) { if (!lines[lineIndex].trim() || /^\s*(?:(?:[-*+·])\s*|\d+[.)、]\s*)/.test(lines[lineIndex])) { lineIndex += 1; continue; } break; } lineIndex -= 1; continue;
    }
    const fence = line.match(/^\s*```\s*([^\s]*)\s*$/);
    if (fence) { if (codeLanguage === null) { flushNormal(); codeLanguage = fence[1] || "text"; codeLines = []; } else { blocks.push(<AssistantCodeBlock language={codeLanguage} code={codeLines.join("\n")} Icon={Icon} onNotify={onNotify} key={`code-${blocks.length}`} />); codeLanguage = null; codeLines = []; } }
    else if (codeLanguage !== null) codeLines.push(line); else normalLines.push(line);
  }
  if (codeLanguage !== null) blocks.push(<AssistantCodeBlock language={codeLanguage} code={codeLines.join("\n")} Icon={Icon} onNotify={onNotify} key={`code-${blocks.length}`} />);
  flushNormal();
  if (directionPicker && !directionInserted && directionPicker.directions.length > 0 && !options?.hideDirectionSection) blocks.push(<DirectionSection picker={directionPicker} Icon={Icon} key={`directions-${blocks.length}`} />);
  return <>{blocks}</>;
}

function previewLines(lines: string[], directionPicker?: DirectionPicker) {
  const preview: string[] = [];
  let remaining = 760;
  for (const line of lines.slice(0, 16)) {
    const isDirectionHeading = directionPicker && (directionPicker.kind === "chat" ? isChatDirectionHeading(line) : /(?:下一版|下个版本|后续).{0,24}(?:可尝试|尝试方向|调整方向|方向)/i.test(line));
    if (isDirectionHeading) break;
    // A cut-off code sample must not be offered as a full copy or download.
    if (/^\s*```/u.test(line)) break;
    if (line.length > remaining) {
      if (!preview.length) preview.push(`${line.slice(0, remaining).trimEnd()}…`);
      break;
    }
    preview.push(line);
    remaining -= line.length + 1;
  }
  return preview;
}

function readSearchSources(lines: string[]) {
  const starts: { index: number; title: string; summary: string; hasExcerpt: boolean }[] = [];
  const first = lines.findIndex((line) => line.trim());
  let fenced = false;
  for (let index = first; index >= 0 && index < lines.length; index += 1) {
    if (/^\s*```/u.test(lines[index])) fenced = !fenced;
    if (fenced) continue;
    const title = lines[index].match(/^(\d+)[.)]\s+(.+)$/u);
    const summary = (lines[index + 1]?.trim() ? lines[index + 1] : lines[index + 2])?.match(/^\s*(?:\*\*)?摘要(?:\*\*)?[：:](?:\*\*)?\s*(.*)$/u);
    if (title && summary && (Number(title[1]) === starts.length + 1 || title[1] === "1")) {
      if (!starts.length && index !== first) return [];
      starts.push({ index, title: title[2], summary: summary[1].trim(), hasExcerpt: false });
    } else if (/^\s*(?:\*\*)?正文片段(?:\*\*)?[：:]/u.test(lines[index]) && starts.length) {
      starts[starts.length - 1].hasExcerpt = true;
    }
  }
  // Only group replies that start with a repeated search-result format.
  if (starts.length < 2 || starts.some((source) => !source.hasExcerpt)) return [];
  return starts.map((start, index) => ({
    ...start, lines: lines.slice(start.index + 1, starts[index + 1]?.index),
  }));
}

function SearchSourceList({ sources, open, Icon, onNotify }: Pick<AssistantMarkdownProps, "Icon" | "onNotify"> & { sources: ReturnType<typeof readSearchSources>; open: boolean }) {
  return (
    <div className="assistant-search-sources">
      <div className="assistant-search-sources-label"><strong>检索资料</strong><span>{sources.length} 个来源</span></div>
      <ol>
        {(open ? sources : sources.slice(0, 2)).map(({ index, title, summary, lines }) => (
          <li key={index}>
            <h3>{renderInlineMarkdown(title)}</h3>
            {summary && <p>{renderInlineMarkdown(summary.length > 180 ? `${summary.slice(0, 180).trimEnd()}…` : summary)}</p>}
            <details>
              <summary>原始资料</summary>
              <div className="assistant-search-excerpt assistant-markdown-content">{renderAssistantBlocks(lines, Icon, onNotify)}</div>
            </details>
          </li>
        ))}
      </ol>
    </div>
  );
}

export default function AssistantMarkdown({ content, Icon, onNotify, directionPicker }: AssistantMarkdownProps) {
  const [open, setOpen] = useState(false);
  const fullTextId = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const lines = content.replace(/\r\n?/g, "\n").split("\n");
  const shouldCollapse = content.length > 2400 || lines.length > 36;
  if (!shouldCollapse) return <div className="assistant-markdown"><div className="assistant-markdown-content">{renderAssistantBlocks(lines, Icon, onNotify, directionPicker)}</div></div>;

  const hasDirections = Boolean(directionPicker?.directions.length);
  // Sources and follow-up actions are separate response affordances. Keep
  // both visible when a long, search-backed answer also offers next steps.
  const sources = readSearchSources(lines);
  const preview = open || sources.length ? [] : previewLines(lines, directionPicker);
  function collapse() {
    setOpen(false);
    toggle.current?.focus();
  }
  return (
    <div className="assistant-markdown assistant-markdown-long">
      {preview.some((line) => line.trim()) && (
        <div className="assistant-markdown-preview assistant-markdown-content"><MarkdownBlocks lines={preview} fullLines={lines} Icon={Icon} onNotify={onNotify} /></div>
      )}
      {hasDirections && directionPicker && <DirectionSection picker={directionPicker} Icon={Icon} />}
      {sources.length > 0 ? (
        <section id={fullTextId} aria-label="检索资料">
          <SearchSourceList sources={sources} open={open} Icon={Icon} onNotify={onNotify} />
        </section>
      ) : open && (
        <section id={fullTextId} className="assistant-markdown assistant-markdown-content" aria-label="回复全文">
          {renderAssistantBlocks(lines, Icon, onNotify, directionPicker, { hideDirectionSection: hasDirections })}
        </section>
      )}
      {sources.length !== 2 && <button
        ref={toggle}
        type="button"
        className="assistant-markdown-toggle"
        aria-expanded={open}
        aria-controls={open || sources.length ? fullTextId : undefined}
        onClick={() => open ? collapse() : setOpen(true)}
      >
        {sources.length ? (open ? "收起来源列表" : `查看全部来源 · ${sources.length} 条`) : (open ? "收起全文" : `查看全文 · ${content.length.toLocaleString()} 字`)}
      </button>}
    </div>
  );
}
