import type { CanvasNode } from "@/lib/canvas/types";

// Only shorten the automatic name in tool surfaces. The card keeps the editable name.
export function defaultDraftMediaLabel(node: CanvasNode) {
  const { kind, name, status, url } = node.data;
  if (node.type !== "media" || url || status !== "draft") return null;
  const label = kind === "image" ? "图片" : kind === "video" ? "视频" : kind === "audio" ? "音频" : null;
  return label && (!name?.trim() || name.trim() === `空${label}节点`) ? label : null;
}

export function nodeLabel(node: CanvasNode) {
  const customName = typeof node.data.name === "string" ? node.data.name.trim() : "";
  if (customName) return customName;
  if (node.data.depthVideo) return "视频深度图";
  if (node.type === "video-editor") return "视频编辑节点";
  if (node.type === "angle") return "角度控制节点";
  if (node.type === "upscale") return "图片超分";
  if (node.type === "prompt") return "Agent 节点";
  if (node.type === "generator")
    return node.data.kind === "video" ? "视频变体生成器" : "图片变体生成器";
  return node.data.kind === "video" ? "视频卡片" : node.data.kind === "audio" ? "音频节点" : node.data.kind === "3d" ? "三维节点" : "图片卡片";
}
