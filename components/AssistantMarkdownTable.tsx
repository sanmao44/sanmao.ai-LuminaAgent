"use client";

import { isValidElement, useEffect, useId, useRef, useState, type ComponentType, type ReactNode } from "react";
import { downloadChatBlob, downloadChatFile } from "@/lib/agent/chat-file-download";
import { CHAT_TABLE_XLSX_FILENAME, type ChatTableExportInput } from "@/packages/contracts/artifact";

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
  const [downloading, setDownloading] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const expandButton = useRef<HTMLButtonElement>(null);
  const id = useId();

  useEffect(() => {
    if (expanded && !dialog.current?.open) dialog.current?.showModal();
  }, [expanded]);

  function plainRow(row: string[]) {
    return columns.map((_, index) => renderCell(row[index] ?? "")
      .map((node) => isValidElement<{ children: string }>(node) ? node.props.children : node).join(""));
  }

  function serialize(separator: string) {
    return [columns, ...rows].map((row) => plainRow(row)
      .map((text) => delimitedCell(text, separator)).join(separator)).join("\r\n");
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(serialize("\t"));
      onNotify("表格已复制");
    } catch { onNotify("表格复制失败"); }
  }

  async function downloadExcel() {
    setDownloading(true);
    try {
      const input: ChatTableExportInput = { columns: plainRow(columns), rows: rows.map(plainRow) };
      const body = new FormData();
      body.set("table", JSON.stringify(input));
      let blob: Blob | null = null;
      for (let attempt = 0; attempt < 2 && !blob; attempt += 1) {
        const response = await fetch("/api/artifacts/chat-table", { method: "POST", body, cache: "no-store" });
        if (!response.ok) throw new Error("Excel export failed");
        const candidate = await response.blob();
        if (candidate.size > 0) blob = candidate;
      }
      if (!blob || blob.size === 0) throw new Error("Excel export returned an empty file");
      downloadChatBlob(blob, CHAT_TABLE_XLSX_FILENAME);
      onNotify("已开始下载 Excel 表格");
    } catch {
      onNotify("Excel 表格下载失败，可改用 CSV 下载");
    } finally {
      setDownloading(false);
    }
  }

  async function downloadCsv() {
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
          <button type="button" title="下载 Excel 表格 (.xlsx)" aria-label="下载 Excel 表格" disabled={downloading} onClick={downloadExcel}><Icon name="download" size={16} /></button>
          <button type="button" title="下载 CSV（无格式）" aria-label="下载 CSV" onClick={downloadCsv}><Icon name="file" size={16} /></button>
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
