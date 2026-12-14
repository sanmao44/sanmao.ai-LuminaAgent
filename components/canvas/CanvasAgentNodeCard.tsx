import WorkspaceIcon from "@/components/WorkspaceIcon";
import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent as ReactClipboardEvent,
  type FocusEvent,
  type PointerEvent,
} from "react";
import type { CanvasGenerationStatus, CanvasNode } from "@/lib/canvas/types";
import AgentOrb from "@/components/AgentOrb";
import CanvasProcessingIndicator, {
  type CanvasProcessingKind,
} from "@/components/canvas/CanvasProcessingIndicator";
import ReferenceMentionEditor from "@/components/ReferenceMentionEditor";
import type { ReferenceMentionOption } from "@/components/ReferenceMentionMenu";
import { canvasPromptOrbState } from "@/components/canvas/CanvasContextMenu";
import CanvasInlineNameEditor from "@/components/canvas/CanvasInlineNameEditor";

export type CanvasAgentNodeCardProps = {
  node: CanvasNode;
  status: CanvasGenerationStatus;
  pending: boolean;
  role?: string;
  model?: string;
  statusLabel?: string;
  agentInput: string;
  agentResponse: string;
  processingLabel: string;
  processingProgress?: number;
  processingKind: CanvasProcessingKind;
  processingStartedAt?: number;
  editing: boolean;
  references: ReferenceMentionOption[];
  onPaste: (event: ReactClipboardEvent<HTMLDivElement>) => void;
  onPromptChange: (value: string) => void;
  onEdit: (value: boolean) => void;
  onUseAsImagePrompt: () => void;
  onTextPreview: () => void;
  onRename?: (value: string) => void;
  renaming?: boolean;
  onRenamingChange?: (editing: boolean) => void;
};

export default function CanvasAgentNodeCard({
  node,
  status,
  pending,
  role,
  model,
  statusLabel,
  agentInput,
  agentResponse,
  processingLabel,
  processingProgress,
  processingKind,
  processingStartedAt,
  editing,
  references,
  onPaste,
  onPromptChange,
  onEdit,
  onUseAsImagePrompt,
  onTextPreview,
  onRename,
  renaming,
  onRenamingChange,
}: CanvasAgentNodeCardProps) {
  const [selectingResponseText, setSelectingResponseText] = useState(false);
  const [selectedText, setSelectedText] = useState("");
  const [copyFeedback, setCopyFeedback] = useState("");
  const copyRevisionRef = useRef(0);
  const canSelectResponseText = Boolean(agentResponse && status === "completed" && !editing);
  const fallbackName = role || "Agent 节点";
  const showRole = node.data.name && node.data.name !== fallbackName;
  const showModelInHeader = model && (status === "failed" || status === "running");

  useEffect(() => {
    copyRevisionRef.current += 1;
    setSelectingResponseText(false);
    setSelectedText("");
    setCopyFeedback("");
  }, [node.id, agentResponse, status, editing]);

  const copySelectedText = async () => {
    if (!selectedText) return;
    const revision = copyRevisionRef.current;
    try {
      await navigator.clipboard.writeText(selectedText);
      if (revision === copyRevisionRef.current) setCopyFeedback("已复制选段");
    } catch {
      if (revision === copyRevisionRef.current) setCopyFeedback("复制失败，请按 Ctrl+C / ⌘C");
    }
  };

  return (
    <div className="canvas-prompt-card">
      <div className="canvas-node-kicker">
        <span><AgentOrb state={canvasPromptOrbState(status)} size={16} label="" /></span>
        <CanvasInlineNameEditor
          value={node.data.name}
          fallback={fallbackName}
          ariaLabel="Agent 节点名称"
          onCommit={onRename}
          editing={renaming}
          onEditingChange={onRenamingChange}
          className="canvas-inline-name-editor canvas-agent-node-name"
          inputClassName="canvas-inline-name-editor-input canvas-agent-node-name-input"
        />
      </div>
      {(showRole || showModelInHeader) && (
        <small className="canvas-agent-node-kind-label">
          {[showRole && fallbackName, showModelInHeader && model].filter(Boolean).join(" · ")}
        </small>
      )}
      {pending && (
        <CanvasProcessingIndicator
          label={processingLabel}
          progress={processingProgress}
          kind={processingKind}
          startedAt={processingStartedAt}
          waiting={status === "queued"}
        />
      )}
      {editing ? (
        <ReferenceMentionEditor
          value={agentInput}
          references={references}
          className="canvas-card-agent-editor"
          menuClassName="canvas-node-mention-menu"
          allowRichPaste={false}
          onPaste={onPaste}
          ariaLabel="Agent 任务"
          placeholder="输入要交给 Agent 的任务…"
          autoFocus
          onChange={onPromptChange}
          onBlur={(event: FocusEvent<HTMLDivElement>) => {
            const next = event.relatedTarget;
            if (next instanceof HTMLElement && next.closest(".canvas-node-editor-popover")) return;
            onEdit(false);
          }}
          onPointerDown={(event: PointerEvent<HTMLDivElement>) => event.stopPropagation()}
        />
      ) : selectingResponseText && canSelectResponseText ? (
        <textarea
          className="canvas-agent-response-selection"
          aria-label="选择 Agent 回复文字"
          value={agentResponse}
          readOnly
          autoFocus
          spellCheck={false}
          onPointerDown={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onContextMenu={(event) => event.stopPropagation()}
          onSelect={(event) => {
            const field = event.currentTarget;
            copyRevisionRef.current += 1;
            setSelectedText(field.value.slice(field.selectionStart, field.selectionEnd));
            setCopyFeedback("");
          }}
        />
      ) : (
        <div className="canvas-prompt-preview">{String(node.data.text || "双击输入 Agent 任务")}</div>
      )}
      <small>
        {status === "running"
          ? "Agent 正在思考…"
          : status === "failed"
            ? String(statusLabel || "Agent 请求失败，可在下方重试")
            : model
              ? `对话模型 · ${String(model)}`
              : "连到其他节点，作为上下文或提示词"}
      </small>
      {canSelectResponseText && (
        <>
          <div className="canvas-agent-response-select-action">
            <button
              type="button"
              className={selectingResponseText ? "active" : ""}
              aria-pressed={selectingResponseText}
              title="开启后可以在回复内容上拖选文字并按 Ctrl+C 或 ⌘C 复制"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                copyRevisionRef.current += 1;
                setSelectingResponseText((active) => !active);
                setSelectedText("");
                setCopyFeedback("");
              }}
            >
              {selectingResponseText ? "退出选字" : "选择文字"}
            </button>
            {selectingResponseText && (
              <button
                type="button"
                disabled={!selectedText}
                onPointerDown={(event) => {
                  event.stopPropagation();
                  event.preventDefault();
                }}
                onClick={(event) => {
                  event.stopPropagation();
                  void copySelectedText();
                }}
              >
                复制选段
              </button>
            )}
            <span role="status" aria-live="polite">
              {copyFeedback || (selectingResponseText ? "拖选后复制 · Ctrl+C / ⌘C" : "开启后可鼠标框选复制")}
            </span>
          </div>
          <div className="canvas-agent-response-tools">
            <span>{agentResponse.length.toLocaleString()} 字</span>
            <button
              type="button"
              title="将 Agent 回复填入图片提示词"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                onUseAsImagePrompt();
              }}
            >
              <WorkspaceIcon name="image" size={15} /> 转图片
            </button>
            <button
              type="button"
              title="放大查看 Agent 回复"
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                onTextPreview();
              }}
            >
              ⛶ 放大查看
            </button>
          </div>
        </>
      )}
    </div>
  );
}
