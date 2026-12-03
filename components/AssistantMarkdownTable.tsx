"use client";

import { isValidElement, useEffect, useId, useRef, useState, type ComponentType, type ReactNode } from "react";
import { downloadChatFile } from "@/lib/agent/chat-file-download";

type Props = {
  columns: string[];
  rows: string[][];
  visibleRows: number;
  renderCell: (cell: string) => ReactNode[];
  Icon: ComponentType<{ name: string; size?: number }>;
  onNotify: (message: string) => void;
};

function delimitedCell(text: string, separator: string) {
  // Treat model-generated cells as text when opened or pasted into a spreadsheet.
  const value = /^[\s\uFEFF]*[=+\-@＝＋－＠]/u.test(text) ? `'${text}` : text;
  return value.includes(separator) || /["\r\n]/u.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export default function AssistantMarkdownTable({ columns, rows, visibleRows, renderCell, Icon, onNotify }: Props) {
  const [expanded, setExpanded] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const expandButton = useRef<HTMLButtonElement>(null);
  const id = useId();

  useEffect(() => {
    if (expanded && !dialog.current?.open) dialog.current?.showModal();
  }, [expanded]);

  function serialize(separator: string) {
    return [columns, ...rows].map((row) => columns.map((_, index) => {
      const text = renderCell(row[index] ?? "").map((node) => isValidElement<{ children: string }>(node) ? node.props.children : node).join("");
      return delimitedCell(text, separator);
    }).join(separator)).join("\r\n");
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(serialize("\t"));
      onNotify("表格已复制");
    } catch { onNotify("表格复制失败"); }
  }

  async function download() {
    try {
      await downloadChatFile({ id, name: "SANMAO-表格.csv", mimeType: "text/csv;charset=utf-8", content: `\uFEFF${serialize(",")}` });
      onNotify("已开始下载表格");
    } catch { onNotify("表格下载失败"); }
  }

  function renderTable(tableRows: string[][]) {
    return (
      <div className="assistant-markdown-table-wrap" role="region" aria-label="文本表格" tabIndex={0}>
        <table>
          <thead><tr>{columns.map((cell, index) => <th scope="col" key={index}>{renderCell(cell)}</th>)}</tr></thead>
          <tbody>{tableRows.map((row, rowIndex) => (
            <tr key={rowIndex}>{columns.map((_, index) => <td key={index}>{renderCell(row[index] ?? "")}</td>)}</tr>
          ))}</tbody>
        </table>
      </div>
    );
  }

  return (
    <div className="assistant-markdown-table">
      <div className="assistant-markdown-table-bar">
        <span>表格</span>
        <div role="group" aria-label="表格操作">
          <button type="button" title="复制表格" aria-label="复制表格" onClick={copy}><Icon name="copy" size={16} /></button>
          <button type="button" title="下载表格 (CSV)" aria-label="下载表格" onClick={download}><Icon name="download" size={16} /></button>
          <button ref={expandButton} type="button" title="放大查看表格" aria-label="放大查看表格" aria-haspopup="dialog" onClick={() => setExpanded(true)}><Icon name="full" size={16} /></button>
        </div>
      </div>
      {renderTable(rows.slice(0, visibleRows))}
      {expanded && (
        <dialog ref={dialog} className="assistant-markdown-table-dialog" aria-labelledby={id} onClose={() => {
          setExpanded(false);
          expandButton.current?.focus({ preventScroll: true });
        }}>
          <div className="assistant-markdown-table-bar">
            <strong id={id}>表格预览</strong>
            <button type="button" title="关闭预览" aria-label="关闭预览" autoFocus onClick={() => dialog.current?.close()}><Icon name="close" size={16} /></button>
          </div>
          {renderTable(rows)}
        </dialog>
      )}
    </div>
  );
}
