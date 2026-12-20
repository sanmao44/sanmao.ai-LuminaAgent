"use client";

import { useEffect, useMemo, useState } from "react";
import type { ImageLayerAsset, ImageLayerSet } from "@/packages/contracts/creative";
import { buildImageLayerZip, buildLayeredPsdBytes, type ExportableImageLayer } from "@/lib/image-layer-export";

type WorkbenchItem = { id: string; name: string; url: string; layerSet: ImageLayerSet };
type EditableLayer = ImageLayerAsset & { visible: boolean; opacity: number };

function safeFilename(value: string) {
  return value.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").trim() || "Banana 3 分层结果";
}

function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function readImage(url: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("浏览器无法读取该图层。请检查素材是否仍有效，再重试导出。"));
    image.src = url;
  });
}

function canvasBlob(canvas: HTMLCanvasElement, type = "image/png") {
  return new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("浏览器无法编码导出图片。")), type));
}

export default function ImageLayerWorkbench({ item, onClose, onNotify }: {
  item: WorkbenchItem;
  onClose: () => void;
  onNotify: (message: string, kind?: "ok" | "error") => void;
}) {
  const [layers, setLayers] = useState<EditableLayer[]>(() => item.layerSet.layers.map((layer) => ({ ...layer, visible: true, opacity: 100 })));
  const [originalOpacity, setOriginalOpacity] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const layerSignature = useMemo(() => item.layerSet.layers.map((layer) => `${layer.id}:${layer.url}:${layer.name}`).join("|"), [item.layerSet.layers]);

  useEffect(() => {
    setLayers(item.layerSet.layers.map((layer) => ({ ...layer, visible: true, opacity: 100 })));
    setOriginalOpacity(0);
    setError("");
  }, [item.id, layerSignature]);

  const width = Number(item.layerSet.width) || 0;
  const height = Number(item.layerSet.height) || 0;
  const isSvg = item.layerSet.task === "SVG_LAYERING";
  const updateLayer = (id: string, patch: Partial<EditableLayer>) => setLayers((current) => current.map((layer) => layer.id === id ? { ...layer, ...patch } : layer));
  const moveLayer = (index: number, direction: -1 | 1) => setLayers((current) => {
    const next = [...current];
    const target = index + direction;
    if (target < 0 || target >= next.length) return current;
    [next[index], next[target]] = [next[target], next[index]];
    return next;
  });

  async function renderLayers() {
    const firstLayerImage = !width || !height ? await readImage(item.layerSet.layers[0].url) : null;
    const targetWidth = width || firstLayerImage!.naturalWidth;
    const targetHeight = height || firstLayerImage!.naturalHeight;
    if (targetWidth * targetHeight * layers.length > 48_000_000) throw new Error("图层尺寸较大，超出浏览器安全导出范围；请使用 ZIP 下载原始图层。");
    const canvas = document.createElement("canvas");
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("当前浏览器不支持图层合成。");
    const pixelLayers: ExportableImageLayer[] = [];
    for (const layer of layers) {
      const image = await readImage(layer.url);
      const layerCanvas = document.createElement("canvas");
      layerCanvas.width = targetWidth;
      layerCanvas.height = targetHeight;
      const layerContext = layerCanvas.getContext("2d", { willReadFrequently: true });
      if (!layerContext) throw new Error("当前浏览器不支持图层读取。");
      layerContext.clearRect(0, 0, targetWidth, targetHeight);
      layerContext.drawImage(image, 0, 0, targetWidth, targetHeight);
      pixelLayers.push({ ...layer, pixels: layerContext.getImageData(0, 0, targetWidth, targetHeight).data });
      if (layer.visible) {
        context.globalAlpha = Math.max(0, Math.min(100, layer.opacity)) / 100;
        context.drawImage(layerCanvas, 0, 0);
      }
    }
    context.globalAlpha = 1;
    return { canvas, width: targetWidth, height: targetHeight, pixelLayers };
  }

  async function withBusy(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    try { await action(); }
    catch (cause) {
      const message = cause instanceof Error ? cause.message : "分层导出失败。";
      setError(message);
      onNotify(message, "error");
    } finally { setBusy(false); }
  }

  const downloadLayer = (layer: EditableLayer) => withBusy(async () => {
    const response = await fetch(layer.url, { cache: "no-store" });
    if (!response.ok) throw new Error(`下载图层失败：HTTP ${response.status}`);
    const extension = layer.mimeType.includes("svg") ? "svg" : layer.mimeType.includes("jpeg") ? "jpg" : layer.mimeType.includes("webp") ? "webp" : "png";
    saveBlob(await response.blob(), `${safeFilename(layer.name)}.${extension}`);
  });

  const exportPng = () => withBusy(async () => {
    const rendered = await renderLayers();
    saveBlob(await canvasBlob(rendered.canvas), `${safeFilename(item.name)}-合成.png`);
    onNotify("已导出可见图层合成 PNG。", "ok");
  });

  const exportZip = () => withBusy(async () => {
    const bytes = await buildImageLayerZip(item.layerSet.layers);
    saveBlob(new Blob([bytes], { type: "application/zip" }), `${safeFilename(item.name)}-原图层.zip`);
    onNotify("已导出全部原始图层 ZIP。", "ok");
  });

  const exportPsd = () => withBusy(async () => {
    const rendered = await renderLayers();
    const composite = rendered.canvas.getContext("2d", { willReadFrequently: true })?.getImageData(0, 0, rendered.width, rendered.height).data;
    if (!composite) throw new Error("无法读取合成预览像素。");
    const bytes = buildLayeredPsdBytes({ width: rendered.width, height: rendered.height, layers: rendered.pixelLayers, composite });
    saveBlob(new Blob([bytes], { type: "image/vnd.adobe.photoshop" }), `${safeFilename(item.name)}-分层.psd`);
    onNotify(isSvg ? "已导出 PSD；SVG 图层已栅格化，ZIP 保留可编辑 SVG 原件。" : "已导出保留显隐、透明度与排序的分层 PSD。", "ok");
  });

  const reset = () => {
    setLayers(item.layerSet.layers.map((layer) => ({ ...layer, visible: true, opacity: 100 })));
    setOriginalOpacity(0);
    setError("");
  };

  return (
    <div className="image-layer-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="image-layer-workbench" role="dialog" aria-modal="true" aria-label={`${isSvg ? "SVG" : "光栅"}分层工作台`}>
        <header className="image-layer-header">
          <div><span className="image-layer-eyebrow">BANANA 3 · {isSvg ? "SVG LAYERING" : "RASTER LAYERING"}</span><h2>{item.name}</h2><p>{layers.length} 个图层 · {width && height ? `${width} × ${height} px` : "自动尺寸"}</p></div>
          <button type="button" className="image-layer-close" aria-label="关闭分层工作台" onClick={onClose}>×</button>
        </header>
        <div className="image-layer-body">
          <div className="image-layer-stage-wrap">
            <div className="image-layer-stage" style={{ aspectRatio: width && height ? `${width} / ${height}` : "1 / 1" }}>
              {layers.map((layer) => <img key={layer.id} src={layer.url} alt={layer.name} draggable={false} style={{ opacity: layer.visible ? layer.opacity / 100 : 0 }} />)}
              <img className="image-layer-original" src={item.url} alt="原图" draggable={false} style={{ opacity: originalOpacity / 100 }} />
              <span className="image-layer-stage-label">合成预览</span>
            </div>
            <label className="image-layer-compare"><span>原图覆盖</span><input aria-label="原图覆盖比例" type="range" min="0" max="100" value={originalOpacity} onChange={(event) => setOriginalOpacity(Number(event.target.value))} /><b>{originalOpacity}%</b></label>
          </div>
          <aside className="image-layer-sidebar">
            <div className="image-layer-list-heading"><div><b>图层</b><small>{isSvg ? "原始 SVG 保持矢量" : "按背景到前景叠加"}</small></div><button type="button" onClick={reset}>重置</button></div>
            <div className="image-layer-list">
              {[...layers].reverse().map((layer) => {
                const index = layers.findIndex((entry) => entry.id === layer.id);
                return <article className="image-layer-row" key={layer.id}>
                  <label className="image-layer-visible" title={layer.visible ? "隐藏图层" : "显示图层"}><input type="checkbox" checked={layer.visible} onChange={(event) => updateLayer(layer.id, { visible: event.target.checked })} /><span aria-hidden="true">{layer.visible ? "◉" : "○"}</span></label>
                  <img className="image-layer-thumbnail" src={layer.url} alt="" draggable={false} />
                  <div className="image-layer-row-main"><input className="image-layer-name" aria-label="图层名称" value={layer.name} onChange={(event) => updateLayer(layer.id, { name: event.target.value })} /><label className="image-layer-opacity"><input aria-label={`${layer.name}不透明度`} type="range" min="0" max="100" value={layer.opacity} onChange={(event) => updateLayer(layer.id, { opacity: Number(event.target.value) })} /><span>{layer.opacity}%</span></label></div>
                  <div className="image-layer-row-actions"><button type="button" title="上移图层" aria-label={`上移${layer.name}`} disabled={index === layers.length - 1} onClick={() => moveLayer(index, 1)}>↑</button><button type="button" title="下移图层" aria-label={`下移${layer.name}`} disabled={index === 0} onClick={() => moveLayer(index, -1)}>↓</button><button type="button" title={`下载${layer.name}`} aria-label={`下载${layer.name}`} disabled={busy} onClick={() => void downloadLayer(layer)}>↓</button></div>
                </article>;
              })}
            </div>
            <div className="image-layer-export"><b>导出交付</b><div><button type="button" disabled={busy} onClick={() => void exportPng()}>{busy ? "处理中…" : "合成 PNG"}</button><button type="button" disabled={busy} onClick={() => void exportZip()}>原图层 ZIP</button><button type="button" disabled={busy} onClick={() => void exportPsd()}>分层 PSD</button></div><small>{isSvg ? "ZIP 保留原始 SVG；PNG 和 PSD 会栅格化。" : "PNG 合成可见层，ZIP 保留原文件，PSD 保留图层设置。"}</small>{error && <p role="alert">{error}</p>}</div>
          </aside>
        </div>
      </section>
    </div>
  );
}
