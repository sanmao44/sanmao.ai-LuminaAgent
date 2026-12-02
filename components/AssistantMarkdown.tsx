"use client";

import { Fragment, useId, useRef, useState, type ComponentType, type ElementType, type ReactNode } from "react";
import AssistantCodeBlock from "./AssistantCodeBlock";
import AgentLongTextDialog from "./AgentLongTextDialog";
import { isChatDirectionHeading } from "@/lib/agent-web";

type DirectionPicker = { kind: "chat" | "image"; directions: string[]; disabled?: boolean; onSelect?: (direction: string) => void };
type AssistantMarkdownProps = { content: string; Icon: ComponentType<{ name: string; size?: number }>; onNotify: (message: string) => void; directionPicker?: DirectionPicker };

function renderInlineMarkdown(text: string): ReactNode[] {
  const pattern = /(\*\*[^*]+\*\*|__[^_]+__|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)\s]+\)|\*[^*]+\*|_[^_]+_)/g;
  const nodes: ReactNode[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    if (match.index > cursor) nodes.push(text.slice(cursor, match.index));
    const token = match[0];
    if (token.startsWith("**") || token.startsWith("__")) nodes.push(<strong key={`${match.index}-b`}>{token.slice(2, -2)}</strong>);
    else if (token.startsWith("`")) nodes.push(<code className="inline-code" key={`${match.index}-c`}>{token.slice(1, -1)}</code>);
    else if (token.startsWith("[")) {
      const link = token.match(/^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/);
      nodes.push(link ? <a href={link[2]} target="_blank" rel="noreferrer" key={`${match.index}-a`}>{link[1]}</a> : token);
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

function MarkdownBlocks({ lines }: { lines: string[] }) {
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
    if (index === 0 && isArtifactTitle(line) && lines.length > 1) {
      flushParagraph();
      blocks.push(<h2 key={`title-${index}`}>{renderInlineMarkdown(line.trim())}</h2>);
      index += 1;
      continue;
    }
    const heading = line.match(/^(#{1,6})\s+(.+)$/);
    if (heading) { flushParagraph(); const Tag = `h${heading[1].length}` as ElementType; blocks.push(<Tag key={`h-${index}`}>{renderInlineMarkdown(heading[2])}</Tag>); index += 1; continue; }
    const unordered = line.match(/^\s*[-*+]\s+(.+)$/);
    const ordered = line.match(/^\s*\d+[.)]\s+(.+)$/);
    if (unordered || ordered) {
      flushParagraph(); const listItems: string[] = []; const orderedList = Boolean(ordered);
      while (index < lines.length) { const item = lines[index].match(orderedList ? /^\s*\d+[.)]\s+(.+)$/ : /^\s*[-*+]\s+(.+)$/); if (!item) break; listItems.push(item[1]); index += 1; }
      const ListTag = (orderedList ? "ol" : "ul") as ElementType; blocks.push(<ListTag key={`list-${index}`}>{listItems.map((item, itemIndex) => <li key={itemIndex}>{renderInlineMarkdown(item)}</li>)}</ListTag>); continue;
    }
    if (/^>\s?/.test(line)) { flushParagraph(); const quote: string[] = []; while (index < lines.length && /^>\s?/.test(lines[index])) { quote.push(lines[index].replace(/^>\s?/, "")); index += 1; } blocks.push(<blockquote key={`quote-${index}`}>{quote.map((item, quoteIndex) => <Fragment key={quoteIndex}>{quoteIndex > 0 && <br />}{renderInlineMarkdown(item)}</Fragment>)}</blockquote>); continue; }
    const divider = lines[index + 1] || "";
    const columns = line.includes("|") && isTableSeparator(divider) ? splitTableRow(line) : [];
    if (columns.length >= 2 && columns.length === splitTableRow(divider).length) {
      flushParagraph();
      const rows: string[][] = [];
      index += 2;
      while (index < lines.length && lines[index].includes("|")) {
        const row = splitTableRow(lines[index]);
        if (row.length < 2 || row.length > columns.length || /^\s*(?:#{1,6}\s|>)/u.test(lines[index])) break;
        rows.push(row);
        index += 1;
      }
      blocks.push(
        <div className="assistant-markdown-table-wrap" role="region" aria-label="文本表格" tabIndex={0} key={`table-${index}`}>
          <table>
            <thead><tr>{columns.map((cell, cellIndex) => <th scope="col" key={cellIndex}>{renderInlineMarkdown(cell)}</th>)}</tr></thead>
            <tbody>{rows.map((row, rowIndex) => <tr key={rowIndex}>{columns.map((_, cellIndex) => <td key={cellIndex}>{renderInlineMarkdown(row[cellIndex] || "")}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      );
      continue;
    }
    paragraph.push(line); index += 1;
  }
  flushParagraph();
  return <>{blocks}</>;
}

function DirectionPicker({ picker }: { picker: DirectionPicker }) {
  if (!picker.directions.length) return null;
  return <div className="agent-direction-options">{picker.directions.map((direction, index) => <button type="button" className="agent-direction-option" disabled={picker.disabled} title={direction} aria-label={`第${index + 1}项：${direction}`} onClick={() => picker.onSelect?.(direction)} key={`${index}-${direction}`}><span className="agent-direction-option-number">{index + 1}</span><span className="agent-direction-option-copy">{direction}</span><span className="agent-direction-option-arrow" aria-hidden="true">→</span></button>)}</div>;
}

function renderAssistantBlocks(lines: string[], Icon: AssistantMarkdownProps["Icon"], onNotify: AssistantMarkdownProps["onNotify"], directionPicker?: DirectionPicker) {
  const blocks: ReactNode[] = [];
  let normalLines: string[] = [];
  let codeLanguage: string | null = null;
  let codeLines: string[] = [];
  const flushNormal = () => { if (normalLines.length) { blocks.push(<MarkdownBlocks lines={normalLines} key={`markdown-${blocks.length}`} />); normalLines = []; } };
  let directionInserted = false;
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex];
    const isDirectionHeading = directionPicker && directionPicker.directions.length > 0 && (directionPicker.kind === "chat" ? isChatDirectionHeading(line) : /(?:下一版|下个版本|后续).{0,24}(?:可尝试|尝试方向|调整方向|方向)/i.test(line));
    if (isDirectionHeading && !directionInserted) {
      flushNormal(); blocks.push(<section className="agent-direction-section" key={`directions-${blocks.length}`}><h3>{line.replace(/^\s*#{1,6}\s*/, "").trim()}</h3><DirectionPicker picker={directionPicker} /></section>); directionInserted = true;
      lineIndex += 1; while (lineIndex < lines.length) { if (!lines[lineIndex].trim() || /^\s*(?:(?:[-*+·])\s*|\d+[.)、]\s*)/.test(lines[lineIndex])) { lineIndex += 1; continue; } break; } lineIndex -= 1; continue;
    }
    const fence = line.match(/^\s*```\s*([^\s]*)\s*$/);
    if (fence) { if (codeLanguage === null) { flushNormal(); codeLanguage = fence[1] || "text"; codeLines = []; } else { blocks.push(<AssistantCodeBlock language={codeLanguage} code={codeLines.join("\n")} Icon={Icon} onNotify={onNotify} key={`code-${blocks.length}`} />); codeLanguage = null; codeLines = []; } }
    else if (codeLanguage !== null) codeLines.push(line); else normalLines.push(line);
  }
  if (codeLanguage !== null) blocks.push(<AssistantCodeBlock language={codeLanguage} code={codeLines.join("\n")} Icon={Icon} onNotify={onNotify} key={`code-${blocks.length}`} />);
  flushNormal();
  if (directionPicker?.kind === "chat" && !directionInserted && directionPicker.directions.length > 0) blocks.push(<section className="agent-direction-section chat-direction-section" key={`directions-${blocks.length}`}><h3>你还可以继续</h3><DirectionPicker picker={directionPicker} /></section>);
  return <>{blocks}</>;
}

function previewLines(lines: string[]) {
  const preview: string[] = [];
  let remaining = 760;
  for (const line of lines.slice(0, 16)) {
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

export default function AssistantMarkdown({ content, Icon, onNotify, directionPicker }: AssistantMarkdownProps) {
  const [open, setOpen] = useState(false);
  const fullTextId = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const lines = content.replace(/\r\n?/g, "\n").split("\n");
  const shouldCollapse = content.length > 2400 || lines.length > 36;
  if (!shouldCollapse) return <div className="assistant-markdown"><div className="assistant-markdown-content">{renderAssistantBlocks(lines, Icon, onNotify, directionPicker)}</div></div>;

  const preview = open ? [] : previewLines(lines);
  function collapse() {
    setOpen(false);
    toggle.current?.focus();
  }
  return (
    <div className="assistant-markdown assistant-markdown-long">
      {preview.some((line) => line.trim()) && (
        <div className="assistant-markdown-preview assistant-markdown-content">{renderAssistantBlocks(preview, Icon, onNotify)}</div>
      )}
      <button
        ref={toggle}
        type="button"
        className="assistant-markdown-toggle"
        aria-expanded={open}
        aria-controls={open ? fullTextId : undefined}
        onClick={() => open ? collapse() : setOpen(true)}
      >
        {open ? "收起全文" : `查看全文 · ${content.length.toLocaleString()} 字`}
      </button>
      {open && (
        <AgentLongTextDialog id={fullTextId} title="回复全文" content={content} onClose={collapse} onNotify={onNotify}>
          <div className="assistant-markdown assistant-markdown-content">{renderAssistantBlocks(lines, Icon, onNotify, directionPicker)}</div>
        </AgentLongTextDialog>
      )}
    </div>
  );
}
