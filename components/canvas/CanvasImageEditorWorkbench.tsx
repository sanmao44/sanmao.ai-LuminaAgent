"use client";

import WorkspaceIcon from "@/components/WorkspaceIcon";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  type CSSProperties,
  type WheelEvent as ReactWheelEvent,
} from "react";
import type { CanvasDocument, CanvasImageOperation, CanvasNode } from "@/lib/canvas/types";
import {
  CANVAS_IMAGE_OPERATION_MAX_EDGE,
  CANVAS_IMAGE_GRID_MAX_LINES,
  clampGridLine,
  clampImageRect,
  cropRectForAspect,
  addGridLine,
  equalGridLines,
  gridRects,
  moveImageRect,
  removeGridLine,
  operationLabel,
  resizeImageRect,
  resizeTargetSize,
  transformImageSize,
  type CropAspect,
  type GridLines,
  type ImageRect,
  type ImageSize,
  type OutpaintMargins,
} from "@/lib/canvas/image-operations";
import { nodeSize } from "@/lib/canvas/model";

export type CanvasImageEditorSaveMode = "new" | "replace";

export type CanvasImageEditorSaveRequest =
  | {
      operation: "outpaint";
      saveMode: CanvasImageEditorSaveMode;
      margins: OutpaintMargins;
      prompt: string;
      inputSize: ImageSize;
    }
  | {
      operation: "resize";
      saveMode: CanvasImageEditorSaveMode;
      target: ImageSize;
      inputSize: ImageSize;
    }
  | {
      operation: "crop";
      saveMode: CanvasImageEditorSaveMode;
      rect: ImageRect;
      inputSize: ImageSize;
      aspect: CropAspect;
    }
  | {
      operation: "grid";
      lines: GridLines;
      inputSize: ImageSize;
    }
  | {
      operation: "transform";
      saveMode: CanvasImageEditorSaveMode;
      rotation: 0 | 90 | 180 | 270;
      flipX: boolean;
      flipY: boolean;
      inputSize: ImageSize;
    };

type Props = {
  node: CanvasNode;
  document: CanvasDocument;
  stageRef: RefObject<HTMLDivElement | null>;
  onClose: () => void;
  onUpscale: () => void;
  onSave: (request: CanvasImageEditorSaveRequest) => Promise<void> | void;
};

type CanvasImageEditorOperation = Exclude<CanvasImageOperation, "grid-compose">;

type Point = { x: number; y: number };
type OutpaintDrag = { side: keyof OutpaintMargins; startX: number; startY: number; start: OutpaintMargins; scale: number };
type CropDrag = { handle: string; startX: number; startY: number; start: ImageRect; scale: number };
type GridDrag = { axis: "vertical" | "horizontal"; index: number };
type GridSelection = GridDrag;
type PreviewView = { zoom: number; offset: Point };
type PreviewPan = { startX: number; startY: number; startOffset: Point };

const PREVIEW_MIN_ZOOM = 1;
const PREVIEW_MAX_ZOOM = 4;

const DEFAULT_OUTPAINT_PROMPT = "把扩展区域补成同一张连续画面，沿原图边缘延续场景、视角、透视、纹理与光线；交界处自然重绘融合，不要左右各拼一块独立场景。原图中央主体保持不变。";
const TABS: Array<{ id: CanvasImageEditorOperation | "upscale"; label: string }> = [
  { id: "upscale", label: "超分" },
  { id: "outpaint", label: "扩图" },
  { id: "resize", label: "缩放" },
  { id: "crop", label: "裁切" },
  { id: "grid", label: "宫格切分" },
  { id: "transform", label: "镜像-旋转" },
];
const CROP_ASPECTS: Array<{ id: CropAspect; label: string }> = [
  { id: "original", label: "原图" },
  { id: "1:1", label: "1:1" },
  { id: "4:3", label: "4:3" },
  { id: "3:4", label: "3:4" },
  { id: "16:9", label: "16:9" },
  { id: "9:16", label: "9:16" },
  { id: "free", label: "自由" },
];

function readImageSize(url: string) {
  return new Promise<ImageSize>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth || image.width, height: image.naturalHeight || image.height });
    image.onerror = () => reject(new Error("无法读取原图尺寸"));
    image.src = url;
  });
}

function clampMargin(value: number, source: ImageSize, margins: OutpaintMargins, side: keyof OutpaintMargins) {
  const other = side === "left" || side === "right"
    ? margins.left + margins.right - margins[side]
    : margins.top + margins.bottom - margins[side];
  const sourceEdge = side === "left" || side === "right" ? source.width : source.height;
  return Math.max(0, Math.min(CANVAS_IMAGE_OPERATION_MAX_EDGE - sourceEdge - other, Math.round(value)));
}

function safeInputSize(node: CanvasNode): ImageSize {
  return {
    width: Math.max(1, Number(node.data.nativeWidth) || 1024),
    height: Math.max(1, Number(node.data.nativeHeight) || 1024),
  };
}

function formatPixels(value: number) {
  return `${Math.round(value).toLocaleString()} px`;
}

function clampPreviewOffset(offset: Point, zoom: number, width: number, height: number): Point {
  const maxX = Math.max(0, width * (zoom - 1));
  const maxY = Math.max(0, height * (zoom - 1));
  return {
    x: Math.min(0, Math.max(-maxX, offset.x)),
    y: Math.min(0, Math.max(-maxY, offset.y)),
  };
}

export default function CanvasImageEditorWorkbench({ node, document, stageRef, onClose, onUpscale, onSave }: Props) {
  const workbenchRef = useRef<HTMLDivElement | null>(null);
  const [position, setPosition] = useState({ left: 20, top: 100, maxHeight: 600 });
  const [operation, setOperation] = useState<CanvasImageEditorOperation>("outpaint");
  const [saveMode, setSaveMode] = useState<CanvasImageEditorSaveMode>("new");
  const [sourceSize, setSourceSize] = useState<ImageSize>(() => safeInputSize(node));
  const [sizeError, setSizeError] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [margins, setMargins] = useState<OutpaintMargins>({ top: 0, right: 0, bottom: 0, left: 0 });
  const [resizeLongEdge, setResizeLongEdge] = useState(() => Math.min(CANVAS_IMAGE_OPERATION_MAX_EDGE, Math.max(safeInputSize(node).width, safeInputSize(node).height)));
  const [cropAspect, setCropAspect] = useState<CropAspect>("original");
  const [cropRect, setCropRect] = useState<ImageRect>(() => cropRectForAspect(safeInputSize(node), "original"));
  const [cropDrag, setCropDrag] = useState<CropDrag | null>(null);
  const [outpaintDrag, setOutpaintDrag] = useState<OutpaintDrag | null>(null);
  const [gridLines, setGridLines] = useState<GridLines>({ vertical: [0.5], horizontal: [0.5] });
  const [gridDrag, setGridDrag] = useState<GridDrag | null>(null);
  const [gridSelection, setGridSelection] = useState<GridSelection | null>(null);
  const [previewView, setPreviewView] = useState<PreviewView>({ zoom: PREVIEW_MIN_ZOOM, offset: { x: 0, y: 0 } });
  const [previewPan, setPreviewPan] = useState<PreviewPan | null>(null);
  const [rotation, setRotation] = useState<0 | 90 | 180 | 270>(0);
  const [flipX, setFlipX] = useState(false);
  const [flipY, setFlipY] = useState(false);
  const [prompt, setPrompt] = useState(DEFAULT_OUTPAINT_PROMPT);
  const spacePressedRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    setSourceSize(safeInputSize(node));
    setSizeError("");
    void readImageSize(String(node.data.url || "")).then((size) => {
      if (!cancelled) setSourceSize(size);
    }).catch(() => {
      if (!cancelled) setSizeError("原图尺寸读取失败，将按预览尺寸处理");
    });
    return () => { cancelled = true; };
  }, [node.data.url, node.id]);

  useEffect(() => {
    setCropRect(cropRectForAspect(sourceSize, cropAspect));
    setResizeLongEdge(Math.min(CANVAS_IMAGE_OPERATION_MAX_EDGE, Math.max(sourceSize.width, sourceSize.height)));
  }, [sourceSize.width, sourceSize.height]);

  useEffect(() => {
    setCropRect((current) => cropAspect === "original" ? cropRectForAspect(sourceSize, "original") : cropAspect === "free" ? clampImageRect(current, sourceSize) : cropRectForAspect(sourceSize, cropAspect));
  }, [cropAspect, sourceSize]);

  useEffect(() => {
    const keyDown = (event: KeyboardEvent) => {
      if (event.code === "Space") spacePressedRef.current = true;
    };
    const keyUp = (event: KeyboardEvent) => {
      if (event.code === "Space") spacePressedRef.current = false;
    };
    window.addEventListener("keydown", keyDown);
    window.addEventListener("keyup", keyUp);
    return () => {
      window.removeEventListener("keydown", keyDown);
      window.removeEventListener("keyup", keyUp);
    };
  }, []);

  useEffect(() => {
    setPreviewView({ zoom: PREVIEW_MIN_ZOOM, offset: { x: 0, y: 0 } });
    setPreviewPan(null);
  }, [node.data.url, node.id, operation, sourceSize.height, sourceSize.width]);

  useEffect(() => {
    const closeOnOutside = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      const nodeElement = target?.closest(`[data-canvas-node-id="${node.id}"]`);
      if (!workbenchRef.current?.contains(target) && !nodeElement) onClose();
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      const editingText = Boolean(target?.matches("input, textarea, select, [contenteditable=\"true\"]") || target?.isContentEditable);
      if ((event.key === "Delete" || event.key === "Backspace") && operation === "grid" && gridSelection && !editingText && !busy) {
        event.preventDefault();
        event.stopPropagation();
        setGridLines((current) => ({
          ...current,
          [gridSelection.axis]: removeGridLine(current[gridSelection.axis], gridSelection.index),
        }));
        setGridSelection(null);
        setGridDrag(null);
        return;
      }
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      if (cropDrag || outpaintDrag || gridDrag) {
        setCropDrag(null);
        setOutpaintDrag(null);
        setGridDrag(null);
      } else onClose();
    };
    window.document.addEventListener("pointerdown", closeOnOutside, true);
    window.document.addEventListener("keydown", closeOnEscape, true);
    return () => {
      window.document.removeEventListener("pointerdown", closeOnOutside, true);
      window.document.removeEventListener("keydown", closeOnEscape, true);
    };
  }, [busy, cropDrag, gridDrag, gridSelection, node.id, onClose, operation, outpaintDrag]);

  const reposition = useCallback(() => {
    const stage = stageRef.current;
    if (!stage) return;
    const stageRect = stage.getBoundingClientRect();
    const nodeElement = Array.from(stage.querySelectorAll<HTMLElement>("[data-canvas-node-id]"))
      .find((element) => element.dataset.canvasNodeId === node.id);
    const zoom = Math.max(0.12, document.camera.zoom || 1);
    const nodeRect = nodeElement?.getBoundingClientRect();
    const anchor = nodeRect
      ? { left: nodeRect.left - stageRect.left, top: nodeRect.top - stageRect.top, width: nodeRect.width, height: nodeRect.height }
      : { left: node.x * zoom + document.camera.x, top: node.y * zoom + document.camera.y, width: nodeSize(node).w * zoom, height: nodeSize(node).h * zoom };
    const viewport = { width: Math.max(1, stage.clientWidth), height: Math.max(1, stage.clientHeight) };
    const width = workbenchRef.current?.offsetWidth || Math.min(620, viewport.width - 24);
    const height = workbenchRef.current?.offsetHeight || Math.min(610, viewport.height - 24);
    const preferredLeft = Math.max(12, Math.min(viewport.width - width - 12, anchor.left + anchor.width + 16));
    const left = preferredLeft + width <= viewport.width - 12 ? preferredLeft : Math.max(12, anchor.left - width - 16);
    const preferredTop = Math.max(12, Math.min(viewport.height - height - 12, anchor.top));
    setPosition((current) => current.left === left && current.top === preferredTop ? current : { left, top: preferredTop, maxHeight: Math.max(260, viewport.height - 24) });
  }, [document.camera.x, document.camera.y, document.camera.zoom, node, stageRef]);

  useLayoutEffect(() => {
    reposition();
    let frame = 0;
    const schedule = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => { frame = 0; reposition(); });
    };
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(schedule) : null;
    if (observer && workbenchRef.current) observer.observe(workbenchRef.current);
    if (observer && stageRef.current) observer.observe(stageRef.current);
    window.addEventListener("resize", schedule);
    return () => { if (frame) cancelAnimationFrame(frame); observer?.disconnect(); window.removeEventListener("resize", schedule); };
  }, [operation, reposition, stageRef]);

  const preview = useMemo(() => {
    if (operation === "outpaint") {
      return { width: sourceSize.width + margins.left + margins.right, height: sourceSize.height + margins.top + margins.bottom };
    }
    if (operation === "resize") return resizeTargetSize(sourceSize, resizeLongEdge);
    if (operation === "crop") return { width: cropRect.width, height: cropRect.height };
    if (operation === "transform") return transformImageSize(sourceSize, rotation);
    return sourceSize;
  }, [cropRect.height, cropRect.width, margins.bottom, margins.left, margins.right, margins.top, operation, resizeLongEdge, rotation, sourceSize]);

  const sizeLimitWarning = useMemo(() => {
    const reached = preview.width >= CANVAS_IMAGE_OPERATION_MAX_EDGE || preview.height >= CANVAS_IMAGE_OPERATION_MAX_EDGE;
    if (operation === "outpaint" && reached && Object.values(margins).some((value) => value > 0)) {
      return `已达到画布单边上限 ${CANVAS_IMAGE_OPERATION_MAX_EDGE.toLocaleString()} px，继续拖拽会自动限制`;
    }
    if (operation === "resize" && resizeLongEdge >= CANVAS_IMAGE_OPERATION_MAX_EDGE) {
      return `目标长边已限制为 ${CANVAS_IMAGE_OPERATION_MAX_EDGE.toLocaleString()} px`;
    }
    return "";
  }, [margins, operation, preview.height, preview.width, resizeLongEdge]);

  const isZoomablePreview = operation === "crop" || operation === "grid";
  const previewScale = useMemo(() => {
    const fitSize = isZoomablePreview ? sourceSize : preview;
    return Math.min(1, 520 / Math.max(1, fitSize.width), 310 / Math.max(1, fitSize.height));
  }, [isZoomablePreview, preview.height, preview.width, sourceSize.height, sourceSize.width]);
  const previewSize = { width: Math.max(1, Math.round(preview.width * previewScale)), height: Math.max(1, Math.round(preview.height * previewScale)) };
  const sourceDisplay = { width: Math.max(1, Math.round(sourceSize.width * previewScale)), height: Math.max(1, Math.round(sourceSize.height * previewScale)) };
  const sourcePreviewViewport = { width: sourceDisplay.width + 2, height: sourceDisplay.height + 2 };

  const handlePreviewWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    if (!isZoomablePreview) return;
    event.preventDefault();
    event.stopPropagation();
    const viewport = event.currentTarget;
    const rect = viewport.getBoundingClientRect();
    const width = Math.max(1, viewport.clientWidth);
    const height = Math.max(1, viewport.clientHeight);
    const localX = Math.max(0, Math.min(width, event.clientX - rect.left - viewport.clientLeft));
    const localY = Math.max(0, Math.min(height, event.clientY - rect.top - viewport.clientTop));
    setPreviewView((current) => {
      const nextZoom = Math.min(PREVIEW_MAX_ZOOM, Math.max(PREVIEW_MIN_ZOOM, current.zoom * Math.exp(-event.deltaY * 0.0015)));
      if (nextZoom === current.zoom) return current;
      const ratio = nextZoom / current.zoom;
      return {
        zoom: nextZoom,
        offset: clampPreviewOffset({
          x: localX - (localX - current.offset.x) * ratio,
          y: localY - (localY - current.offset.y) * ratio,
        }, nextZoom, width, height),
      };
    });
  };

  const beginPreviewPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!isZoomablePreview || (event.button !== 0 && event.button !== 1)) return;
    const target = event.target instanceof Element ? event.target : null;
    const modifierPressed = spacePressedRef.current || event.altKey || event.shiftKey;
    if (operation === "crop" && event.button === 0 && !modifierPressed && target?.closest(".image-editor-crop-frame")) return;
    event.preventDefault();
    event.stopPropagation();
    setPreviewPan({ startX: event.clientX, startY: event.clientY, startOffset: previewView.offset });
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch {}
  };

  useEffect(() => {
    if (!previewPan) return;
    const move = (event: PointerEvent) => {
      const viewport = workbenchRef.current?.querySelector<HTMLElement>("[data-image-editor-preview-viewport]");
      if (!viewport) return;
      setPreviewView((current) => ({
        ...current,
        offset: clampPreviewOffset({
          x: previewPan.startOffset.x + event.clientX - previewPan.startX,
          y: previewPan.startOffset.y + event.clientY - previewPan.startY,
        }, current.zoom, Math.max(1, viewport.clientWidth), Math.max(1, viewport.clientHeight)),
      }));
    };
    const up = () => setPreviewPan(null);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up, { once: true });
    window.addEventListener("pointercancel", up, { once: true });
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  }, [previewPan]);

  useEffect(() => {
    if (!outpaintDrag) return;
    const move = (event: PointerEvent) => {
      const delta = outpaintDrag.side === "left" || outpaintDrag.side === "right"
        ? (event.clientX - outpaintDrag.startX) / outpaintDrag.scale
        : (event.clientY - outpaintDrag.startY) / outpaintDrag.scale;
      const signed = outpaintDrag.side === "left" || outpaintDrag.side === "top" ? -delta : delta;
      setMargins((current) => ({ ...current, [outpaintDrag.side]: clampMargin(outpaintDrag.start[outpaintDrag.side] + signed, sourceSize, current, outpaintDrag.side) }));
    };
    const up = () => setOutpaintDrag(null);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up, { once: true });
    return () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
  }, [outpaintDrag, sourceSize]);

  useEffect(() => {
    if (!cropDrag) return;
    const move = (event: PointerEvent) => {
      const dx = (event.clientX - cropDrag.startX) / cropDrag.scale;
      const dy = (event.clientY - cropDrag.startY) / cropDrag.scale;
      setCropRect(resizeImageRect(cropDrag.start, cropDrag.handle, dx, dy, sourceSize, cropAspect));
    };
    const up = () => setCropDrag(null);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up, { once: true });
    return () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
  }, [cropAspect, cropDrag, sourceSize]);

  useEffect(() => {
    if (!gridDrag) return;
    const move = (event: PointerEvent) => {
      const viewport = workbenchRef.current?.querySelector<HTMLElement>("[data-image-editor-preview-viewport]");
      const previewTransform = workbenchRef.current?.querySelector<HTMLElement>("[data-image-editor-preview-transform]");
      if (!viewport || !previewTransform) return;
      const rect = previewTransform.getBoundingClientRect();
      const nextValue = gridDrag.axis === "vertical" ? (event.clientX - rect.left) / rect.width : (event.clientY - rect.top) / rect.height;
      setGridLines((current) => ({
        ...current,
        [gridDrag.axis]: current[gridDrag.axis].map((value, index) => index === gridDrag.index ? clampGridLine(nextValue, index + 1, [0, ...current[gridDrag.axis], 1]) : value),
      }));
    };
    const up = () => setGridDrag(null);
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up, { once: true });
    return () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
  }, [document, gridDrag]);

  const setGridPreset = (count: number) => {
    const lines = equalGridLines(count).slice(1, -1);
    setGridLines({ vertical: [...lines], horizontal: [...lines] });
    setGridSelection(null);
    setGridDrag(null);
  };

  const addCustomGridLine = (axis: "vertical" | "horizontal") => {
    const current = gridLines[axis];
    if (current.length >= CANVAS_IMAGE_GRID_MAX_LINES) return;
    const next = addGridLine(current);
    const insertedIndex = next.findIndex((value) => !current.some((currentValue) => currentValue === value));
    if (insertedIndex < 0) return;
    setGridLines((value) => ({ ...value, [axis]: next }));
    setGridSelection({ axis, index: insertedIndex });
    setGridDrag(null);
  };

  const removeCustomGridLine = (axis: "vertical" | "horizontal", index: number) => {
    setGridLines((current) => ({ ...current, [axis]: removeGridLine(current[axis], index) }));
    setGridSelection(null);
    setGridDrag(null);
  };

  const beginOutpaintDrag = (event: ReactPointerEvent<HTMLButtonElement>, side: keyof OutpaintMargins) => {
    event.preventDefault();
    event.stopPropagation();
    setOutpaintDrag({ side, startX: event.clientX, startY: event.clientY, start: margins, scale: previewScale });
  };

  const beginCropDrag = (event: ReactPointerEvent<HTMLElement>, handle: string) => {
    if (event.button !== 0 || spacePressedRef.current || event.altKey || event.shiftKey) return;
    event.preventDefault();
    event.stopPropagation();
    setCropDrag({ handle, startX: event.clientX, startY: event.clientY, start: cropRect, scale: previewScale * previewView.zoom });
  };

  const beginGridDrag = (event: ReactPointerEvent<HTMLButtonElement>, axis: "vertical" | "horizontal", index: number) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    setGridSelection({ axis, index });
    setGridDrag({ axis, index });
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch {}
  };

  const save = async () => {
    if (busy || (operation === "grid" && gridPreviewRects.length < 2)) return;
    setBusy(true);
    setError("");
    try {
      if (operation === "outpaint") await onSave({ operation, saveMode, margins, prompt: prompt.trim() || DEFAULT_OUTPAINT_PROMPT, inputSize: sourceSize });
      else if (operation === "resize") await onSave({ operation, saveMode, target: resizeTargetSize(sourceSize, resizeLongEdge), inputSize: sourceSize });
      else if (operation === "crop") await onSave({ operation, saveMode, rect: clampImageRect(cropRect, sourceSize, cropAspect), inputSize: sourceSize, aspect: cropAspect });
      else if (operation === "grid") await onSave({ operation, lines: gridLines, inputSize: sourceSize });
      else await onSave({ operation, saveMode, rotation, flipX, flipY, inputSize: sourceSize });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "图片处理失败");
    } finally {
      setBusy(false);
    }
  };

  const renderImage = (className = "", style?: CSSProperties) => (
    <img className={className} style={style} src={String(node.data.url || "")} alt={String(node.data.name || "原图")} draggable={false} />
  );

  const cropFrame = {
    left: cropRect.x * previewScale,
    top: cropRect.y * previewScale,
    width: cropRect.width * previewScale,
    height: cropRect.height * previewScale,
  };

  const gridPreviewRects = gridRects(sourceSize, gridLines);
  const gridColumns = gridLines.vertical.length + 1;
  const gridRows = gridLines.horizontal.length + 1;
  const gridSaveWarning = gridPreviewRects.length < 2 ? "至少添加一条横线或竖线才能切分" : "";
  const isGridPresetActive = (count: number) => {
    const lines = equalGridLines(count).slice(1, -1);
    return lines.length === gridLines.vertical.length && lines.every((value, index) => value === gridLines.vertical[index])
      && lines.length === gridLines.horizontal.length && lines.every((value, index) => value === gridLines.horizontal[index]);
  };
  const operationHint = operation === "outpaint"
    ? "拖动四边扩大白色画布，保存后可在节点编辑器中生成"
    : operation === "resize"
      ? "保持原图比例，输出为指定长边分辨率"
      : operation === "crop"
        ? "滚轮缩放预览；拖动选框裁切，按住空格可平移"
      : operation === "grid"
          ? "滚轮缩放并拖动预览；拖动分割线调整范围"
          : "本地处理，不消耗模型额度";

  const renderGridLine = (axis: "vertical" | "horizontal", value: number, index: number) => {
    const selected = gridSelection?.axis === axis && gridSelection.index === index;
    const dragging = gridDrag?.axis === axis && gridDrag.index === index;
    const directionLabel = axis === "vertical" ? "竖向" : "横向";
    return (
      <div
        key={`${axis}-${index}`}
        className={`image-editor-grid-line ${axis} ${selected ? "is-selected" : ""} ${dragging ? "is-dragging" : ""}`}
        style={axis === "vertical" ? { left: `${value * 100}%` } : { top: `${value * 100}%` }}
      >
        <button
          type="button"
          className="image-editor-grid-line-hit"
          onPointerDown={(event) => beginGridDrag(event, axis, index)}
          onFocus={() => setGridSelection({ axis, index })}
          aria-label={`拖动第${index + 1}条${directionLabel}分割线`}
        />
        <button
          type="button"
          className="image-editor-grid-line-remove"
          onPointerDown={(event) => { event.stopPropagation(); setGridSelection({ axis, index }); }}
          onFocus={() => setGridSelection({ axis, index })}
          onClick={() => removeCustomGridLine(axis, index)}
          aria-label={`删除第${index + 1}条${directionLabel}分割线`}
          title="删除分割线"
        ><WorkspaceIcon name="close" size={15} /></button>
      </div>
    );
  };

  return (
    <div
      ref={workbenchRef}
      className="canvas-image-editor-workbench"
      data-canvas-wheel-isolate
      data-node-id={node.id}
      style={{ left: position.left, top: position.top, maxHeight: position.maxHeight }}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
    >
      <div className="canvas-image-editor-head">
        <div>
          <b>图片编辑</b>
          <small>{operation === "grid" ? "原图保留 · 输出多个节点" : "节点内就地处理"}</small>
        </div>
        <button type="button" className="canvas-image-editor-close" onClick={onClose} aria-label="关闭图片编辑"><WorkspaceIcon name="close" size={15} /></button>
      </div>
      <nav className="canvas-image-editor-tabs" aria-label="图片编辑操作">
        {TABS.map((tab) => (
          <button
            type="button"
            key={tab.id}
            className={tab.id === operation ? "active" : ""}
            aria-pressed={tab.id === "upscale" ? undefined : tab.id === operation}
            onClick={() => tab.id === "upscale" ? onUpscale() : setOperation(tab.id)}
            title={tab.id === "upscale" ? "创建独立超分节点" : tab.label}
          >
            <span aria-hidden="true"><WorkspaceIcon name={tab.id === "transform" ? "rotate" : tab.id} size={18} /></span><em>{tab.label}</em>
          </button>
        ))}
      </nav>
      <div className="canvas-image-editor-body">
        <div className="canvas-image-editor-preview-card">
          <div className="canvas-image-editor-preview-label"><span>{operationLabel(operation)}</span><small>{formatPixels(sourceSize.width)} × {formatPixels(sourceSize.height)}</small></div>
          {operation === "outpaint" && (
            <div className="canvas-image-editor-preview-area outpaint" style={{ width: previewSize.width, height: previewSize.height }}>
              <div className="canvas-image-editor-outpaint-frame" style={{ width: previewSize.width, height: previewSize.height }}>
                <div className="canvas-image-editor-outpaint-source" style={{ left: margins.left * previewScale, top: margins.top * previewScale, width: sourceDisplay.width, height: sourceDisplay.height }}>{renderImage()}</div>
                {(["top", "right", "bottom", "left"] as const).map((side) => <button type="button" key={side} className={`image-editor-outpaint-handle ${side}`} onPointerDown={(event) => beginOutpaintDrag(event, side)} aria-label={`拖动${side === "top" ? "上" : side === "right" ? "右" : side === "bottom" ? "下" : "左"}边扩图`} />)}
              </div>
            </div>
          )}
          {operation === "resize" && (
            <div className="canvas-image-editor-preview-area contain" style={{ width: previewSize.width, height: previewSize.height }}>{renderImage()}</div>
          )}
          {operation === "crop" && (
            <div className={`canvas-image-editor-preview-area crop is-pan-enabled ${previewPan ? "is-panning" : ""}`} data-image-editor-preview-viewport style={{ width: sourcePreviewViewport.width, height: sourcePreviewViewport.height }} onPointerDown={beginPreviewPan} onWheel={handlePreviewWheel} aria-label="裁切预览区域，可滚轮缩放">
              <div className="canvas-image-editor-preview-transform" data-image-editor-preview-transform style={{ transform: `translate3d(${previewView.offset.x}px, ${previewView.offset.y}px, 0) scale(${previewView.zoom})` }}>
                {renderImage("image-editor-preview-image")}
                <div className="image-editor-crop-dim top" style={{ height: cropFrame.top }} />
                <div className="image-editor-crop-dim bottom" style={{ top: cropFrame.top + cropFrame.height, height: Math.max(0, sourceDisplay.height - cropFrame.top - cropFrame.height) }} />
                <div className="image-editor-crop-dim left" style={{ top: cropFrame.top, width: cropFrame.left, height: cropFrame.height }} />
                <div className="image-editor-crop-dim right" style={{ left: cropFrame.left + cropFrame.width, top: cropFrame.top, width: Math.max(0, sourceDisplay.width - cropFrame.left - cropFrame.width), height: cropFrame.height }} />
                <div className="image-editor-crop-frame" style={cropFrame} onPointerDown={(event) => beginCropDrag(event, "move")}>
                  <span className="image-editor-rule horizontal" /><span className="image-editor-rule horizontal two" /><span className="image-editor-rule vertical" /><span className="image-editor-rule vertical two" />
                  {["top-left", "top", "top-right", "left", "right", "bottom-left", "bottom", "bottom-right"].map((handle) => <button type="button" key={handle} className={`image-editor-crop-handle ${handle}`} onPointerDown={(event) => beginCropDrag(event, handle)} aria-label={`调整裁切${handle}`} />)}
                </div>
              </div>
              <span className="canvas-image-editor-preview-zoom" aria-live="polite">{Math.round(previewView.zoom * 100)}%</span>
            </div>
          )}
          {operation === "grid" && (
            <div className={`canvas-image-editor-preview-area grid is-pan-enabled ${previewPan ? "is-panning" : ""}`} data-image-editor-preview-viewport data-image-editor-grid-preview style={{ width: sourcePreviewViewport.width, height: sourcePreviewViewport.height }} onPointerDown={beginPreviewPan} onWheel={handlePreviewWheel} aria-label="宫格预览区域，可滚轮缩放和拖动平移">
              <div className="canvas-image-editor-preview-transform" data-image-editor-preview-transform style={{ transform: `translate3d(${previewView.offset.x}px, ${previewView.offset.y}px, 0) scale(${previewView.zoom})` }}>
                {renderImage("image-editor-preview-image")}
                <div className="image-editor-grid-cells">{gridPreviewRects.map((rect, index) => <span key={`${rect.x}-${rect.y}`} style={{ left: `${(rect.x / sourceSize.width) * 100}%`, top: `${(rect.y / sourceSize.height) * 100}%`, width: `${(rect.width / sourceSize.width) * 100}%`, height: `${(rect.height / sourceSize.height) * 100}%` }}><b>{index + 1}</b></span>)}</div>
                {gridLines.vertical.map((value, index) => renderGridLine("vertical", value, index))}
                {gridLines.horizontal.map((value, index) => renderGridLine("horizontal", value, index))}
              </div>
              <span className="canvas-image-editor-preview-zoom" aria-live="polite">{Math.round(previewView.zoom * 100)}%</span>
            </div>
          )}
          {operation === "transform" && (
            <div className="canvas-image-editor-preview-area transform" style={{ width: previewSize.width, height: previewSize.height }}>{renderImage("image-editor-transform-image", { transform: `rotate(${rotation}deg) scale(${flipX ? -1 : 1}, ${flipY ? -1 : 1})` })}</div>
          )}
          <div className="canvas-image-editor-preview-caption"><span>{operationHint}</span><b>{operation === "grid" ? `${gridColumns} × ${gridRows} · ${gridPreviewRects.length} 张` : `${formatPixels(preview.width)} × ${formatPixels(preview.height)}`}</b></div>
        </div>

        {operation === "outpaint" && <div className="canvas-image-editor-controls">
          <div className="canvas-image-editor-section-title"><b>扩展范围</b><small>新增区域为白色画布</small></div>
          <div className="canvas-image-editor-margin-grid">{(["top", "right", "bottom", "left"] as const).map((side) => <label key={side}><span>{side === "top" ? "上" : side === "right" ? "右" : side === "bottom" ? "下" : "左"}</span><input type="number" min={0} max={CANVAS_IMAGE_OPERATION_MAX_EDGE} value={margins[side]} onChange={(event) => setMargins((current) => ({ ...current, [side]: clampMargin(Number(event.target.value), sourceSize, current, side) }))} /><em>px</em></label>)}</div>
          <label className="canvas-image-editor-prompt"><span>默认扩图提示词</span><textarea value={prompt} onChange={(event) => setPrompt(event.target.value)} rows={2} /></label>
        </div>}
        {operation === "resize" && <div className="canvas-image-editor-controls">
          <div className="canvas-image-editor-section-title"><b>目标长边</b><strong>{formatPixels(resizeLongEdge)}</strong></div>
          <input className="canvas-image-editor-range" type="range" min={256} max={CANVAS_IMAGE_OPERATION_MAX_EDGE} step={1} value={resizeLongEdge} onChange={(event) => setResizeLongEdge(Number(event.target.value))} aria-label="目标长边像素" />
          <div className="canvas-image-editor-range-scale"><span>256</span><span>2K</span><span>4K / 最大</span></div>
          <div className="canvas-image-editor-preset-row">{[1024, 2048, 4096].map((value) => <button type="button" key={value} className={resizeLongEdge === value ? "active" : ""} onClick={() => setResizeLongEdge(Math.min(CANVAS_IMAGE_OPERATION_MAX_EDGE, value))}>{value === 1024 ? "1K" : value === 2048 ? "2K" : "4K"}</button>)}</div>
          <div className="canvas-image-editor-readout"><span>原图<strong>{formatPixels(Math.max(sourceSize.width, sourceSize.height))}</strong></span><i>→</i><span>输出<strong>{formatPixels(Math.max(preview.width, preview.height))}</strong></span></div>
        </div>}
        {operation === "crop" && <div className="canvas-image-editor-controls">
          <div className="canvas-image-editor-section-title"><b>裁切比例</b><small>可继续拖动范围框</small></div>
          <div className="canvas-image-editor-preset-row crop-presets">{CROP_ASPECTS.map((item) => <button type="button" key={item.id} className={cropAspect === item.id ? "active" : ""} onClick={() => setCropAspect(item.id)}>{item.label}</button>)}</div>
          <div className="canvas-image-editor-readout"><span>裁切范围<strong>{formatPixels(cropRect.width)} × {formatPixels(cropRect.height)}</strong></span><i>·</i><span>位置<strong>{Math.round(cropRect.x)}, {Math.round(cropRect.y)}</strong></span></div>
        </div>}
        {operation === "grid" && <div className="canvas-image-editor-controls">
          <div className="canvas-image-editor-section-title"><b>宫格预设</b><small>分割线可直接拖动</small></div>
          <div className="canvas-image-editor-preset-row grid-presets">{[2, 3, 4, 5].map((value) => <button type="button" key={value} className={isGridPresetActive(value) ? "active" : ""} onClick={() => setGridPreset(value)}>{value} × {value}</button>)}</div>
          <div className="canvas-image-editor-grid-custom">
            <div className="canvas-image-editor-grid-custom-head"><b>自定义分割线</b><small>最多 8 条 / 方向</small></div>
            <div className="canvas-image-editor-grid-custom-actions">
              <button type="button" className="canvas-image-editor-grid-custom-add vertical" onClick={() => addCustomGridLine("vertical")} disabled={gridLines.vertical.length >= CANVAS_IMAGE_GRID_MAX_LINES} aria-label="添加竖线" title="添加竖线到当前最大分格"><span aria-hidden="true"><WorkspaceIcon name="vertical" size={16} /></span><strong>＋竖线</strong><em>{gridLines.vertical.length}/{CANVAS_IMAGE_GRID_MAX_LINES}</em></button>
              <button type="button" className="canvas-image-editor-grid-custom-add horizontal" onClick={() => addCustomGridLine("horizontal")} disabled={gridLines.horizontal.length >= CANVAS_IMAGE_GRID_MAX_LINES} aria-label="添加横线" title="添加横线到当前最大分格"><span aria-hidden="true"><WorkspaceIcon name="horizontal" size={16} /></span><strong>＋横线</strong><em>{gridLines.horizontal.length}/{CANVAS_IMAGE_GRID_MAX_LINES}</em></button>
            </div>
          </div>
          <div className="canvas-image-editor-readout"><span>输出切片<strong>{gridColumns} × {gridRows} · {gridPreviewRects.length} 张</strong></span><i>·</i><span>原图保留<strong>自动成组</strong></span></div>
        </div>}
        {operation === "transform" && <div className="canvas-image-editor-controls">
          <div className="canvas-image-editor-section-title"><b>镜像-旋转</b><small>实时预览，保持原图清晰度</small></div>
          <div className="canvas-image-editor-transform-row"><button type="button" onClick={() => setRotation((value) => ((value + 270) % 360) as 0 | 90 | 180 | 270)}><WorkspaceIcon name="undo" size={16} /> 左转</button><button type="button" onClick={() => setRotation((value) => ((value + 90) % 360) as 0 | 90 | 180 | 270)}><WorkspaceIcon name="redo" size={16} /> 右转</button><span>{rotation}°</span><button type="button" aria-pressed={flipX} className={flipX ? "active" : ""} onClick={() => setFlipX((value) => !value)}><WorkspaceIcon name="horizontal" size={16} /> 水平</button><button type="button" aria-pressed={flipY} className={flipY ? "active" : ""} onClick={() => setFlipY((value) => !value)}><WorkspaceIcon name="vertical" size={16} /> 垂直</button></div>
        </div>}
        {(sizeError || sizeLimitWarning || gridSaveWarning) && <small className="canvas-image-editor-warning">{sizeError || sizeLimitWarning || gridSaveWarning}</small>}
        {error && <div className="canvas-image-editor-error">{error}</div>}
      </div>
      <div className="canvas-image-editor-footer">
        {operation !== "grid" ? <div className="canvas-image-editor-save-mode" role="group" aria-label="保存方式"><button type="button" className={saveMode === "new" ? "active" : ""} onClick={() => setSaveMode("new")}>生成新节点</button><button type="button" className={saveMode === "replace" ? "active" : ""} onClick={() => setSaveMode("replace")}>覆盖当前</button></div> : <span className="canvas-image-editor-grid-note">原图保留 · 生成并自动成组</span>}
        <div className="canvas-image-editor-footer-actions"><button type="button" className="canvas-image-editor-cancel" onClick={onClose}>取消</button><button type="button" className="canvas-image-editor-save" disabled={busy || (operation === "grid" && gridPreviewRects.length < 2)} onClick={() => void save()}>{busy ? "处理中…" : operation === "grid" ? "切分并成组" : saveMode === "replace" ? "覆盖当前节点" : "生成新节点"}</button></div>
      </div>
    </div>
  );
}
