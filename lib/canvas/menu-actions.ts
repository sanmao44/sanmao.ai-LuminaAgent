import { canAddCanvasAsset } from "./asset-library";
import { canvasMaskStatusLabel } from "./mask";
import { isCanvasReadyImageSource } from "./model";
import type { CanvasNode } from "./types";

export type CanvasQuickAction = {
  id: string;
  icon: string;
  label: string;
  title?: string;
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
};

export type CanvasQuickActionGroup = {
  id: string;
  icon: string;
  label: string;
  title?: string;
  actions: CanvasQuickAction[];
};

export type CanvasQuickToolbarActions = {
  primaryActions: CanvasQuickAction[];
  menuGroups: CanvasQuickActionGroup[];
  dangerAction?: CanvasQuickAction;
};

export type CanvasContextMenuGroup = {
  label: string;
  actions: CanvasQuickAction[];
};

type CanvasMediaActionHandlers = {
  onReference: (node: CanvasNode) => void;
  onDownload: (node: CanvasNode) => void;
  onAddAsset: (node: CanvasNode) => void;
};

export function projectCanvasMediaSupportingActions(
  node: CanvasNode,
  handlers: CanvasMediaActionHandlers,
  hasMedia = Boolean(node.data.url),
): CanvasQuickAction[] {
  return [
    { id: "reference", icon: "reference", label: "作为参考", disabled: !hasMedia, onClick: () => handlers.onReference(node) },
    { id: "download", icon: "download", label: "下载", disabled: !hasMedia, onClick: () => handlers.onDownload(node) },
    { id: "asset", icon: "asset", label: "加入资产", disabled: !hasMedia || !canAddCanvasAsset(node), onClick: () => handlers.onAddAsset(node) },
  ];
}

export function projectCanvasImageQuickActions(
  node: CanvasNode,
  handlers: CanvasMediaActionHandlers & {
    onCinematic: (nodeId: string) => void;
    onAngle: (nodeId: string) => void;
    onMask: (nodeId: string) => void;
    onImageOperations: (node: CanvasNode) => void;
    onDelete: () => void;
  },
): CanvasQuickToolbarActions | null {
  if ((node.type !== "media" && node.type !== "upscale") || node.data.kind !== "image") return null;
  const ready = isCanvasReadyImageSource(node);
  return {
    primaryActions: [
      {
        id: "one-click-cinematic",
        icon: "cinematic",
        label: "一键成片",
        title: "打开设置并选择服务商与视频模型",
        disabled: !ready,
        onClick: () => handlers.onCinematic(node.id),
      },
      {
        id: "angle-view",
        icon: "angle",
        label: "生成新视角",
        title: "基于当前图片打开视角与光影工作台",
        disabled: !ready,
        onClick: () => handlers.onAngle(node.id),
      },
      {
        id: "mask",
        icon: "mask",
        label: node.data.mask ? "查看局部编辑" : "局部编辑",
        title: node.data.mask
          ? `局部编辑 · ${canvasMaskStatusLabel(node.data.mask.status)}`
          : "为当前图片指定局部编辑范围",
        disabled: !ready,
        onClick: () => handlers.onMask(node.id),
      },
      {
        id: "image-operations",
        icon: "image-operations",
        label: "图片编辑",
        disabled: !ready,
        onClick: () => handlers.onImageOperations(node),
      },
      ...projectCanvasMediaSupportingActions(node, handlers, ready),
    ],
    menuGroups: [],
    dangerAction: { id: "delete", icon: "delete", label: "删除", danger: true, onClick: handlers.onDelete },
  };
}

export function createCanvasCopyImageAction(
  node: CanvasNode,
  onCopy: (url: string) => void,
): CanvasQuickAction | null {
  if ((node.type !== "media" && node.type !== "upscale") || node.data.kind !== "image") return null;
  const url = isCanvasReadyImageSource(node) ? node.data.url : undefined;
  return {
    id: "copy-image",
    icon: "▣",
    label: "复制图片",
    title: "将图片复制到系统图片剪贴板",
    disabled: !url,
    onClick: () => { if (url) onCopy(url); },
  };
}

export function createCanvasAgentAction(
  onClick: () => void,
  title: string,
): CanvasQuickAction {
  return {
    id: "ask-agent",
    icon: "agent",
    label: "问 Agent",
    title,
    onClick,
  };
}

export function appendCanvasAgentAction(
  actions: CanvasQuickToolbarActions,
  onClick: () => void,
  title: string,
): CanvasQuickToolbarActions {
  return {
    ...actions,
    primaryActions: [
      ...actions.primaryActions,
      createCanvasAgentAction(onClick, title),
    ],
  };
}

export function projectCanvasGroupContextMenuGroups(
  actions: CanvasQuickToolbarActions,
  options: {
    onCopy: () => void;
    closeAction: (action: () => void) => () => void;
  },
): CanvasContextMenuGroup[] {
  const layer = actions.menuGroups.find((group) => group.id === "layer");
  const wrapActions = (items: CanvasQuickAction[]) =>
    items.map((action) => ({ ...action, onClick: options.closeAction(action.onClick) }));

  return [
    {
      label: "组操作",
      actions: [
        {
          id: "copy-group",
          icon: "copy",
          label: "复制组内容",
          title: "复制组到剪贴板",
          onClick: options.closeAction(options.onCopy),
        },
      ],
    },
    { label: "层级", actions: wrapActions(layer?.actions || []) },
    {
      label: "删除",
      actions: actions.dangerAction
        ? [{ ...actions.dangerAction, onClick: options.closeAction(actions.dangerAction.onClick) }]
        : [],
    },
  ].filter((group) => group.actions.length > 0);
}
