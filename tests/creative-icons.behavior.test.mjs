import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createTsRequire } from "./ts-require.mjs";

function expand(node) {
  if (Array.isArray(node)) return node.map(expand).flat().filter((item) => item !== null && item !== undefined);
  if (node === null || node === undefined || typeof node === "boolean") return null;
  if (typeof node === "string" || typeof node === "number") return node;
  if (!React.isValidElement(node)) return null;
  if (typeof node.type === "function") return expand(node.type(node.props));
  if (node.type === React.Fragment) return expand(node.props.children);
  return {
    type: node.type,
    props: node.props,
    children: expand(node.props.children),
  };
}

function findAll(node, predicate, rows = []) {
  if (Array.isArray(node)) {
    for (const child of node) findAll(child, predicate, rows);
  } else if (node && typeof node === "object" && "type" in node) {
    if (predicate(node)) rows.push(node);
    findAll(node.children, predicate, rows);
  }
  return rows;
}

function textContent(node) {
  if (Array.isArray(node)) return node.map(textContent).join("");
  if (typeof node === "string" || typeof node === "number") return String(node);
  return node && typeof node === "object" ? textContent(node.children) : "";
}

function buttonWithLabel(tree, label) {
  const button = findAll(tree, (node) => node.type === "button")
    .find((node) => textContent(node).includes(label) || node.props["aria-label"]?.includes(label));
  assert.ok(button, `expected an action button containing ${label}`);
  return button;
}

function iconNames(node) {
  return findAll(node, (item) => item.type === "svg")
    .map((item) => item.props["data-icon"])
    .filter(Boolean);
}

const load = createTsRequire(import.meta.dirname, {
  "next/link": ({ children, ...props }) => React.createElement("a", props, children),
  "@/components/AgentOrb": {
    __esModule: true,
    default: () => React.createElement("span", { "data-agent-orb": "true" }),
    busyOrbState: () => "idle",
  },
  "@/components/canvas/useCanvasMediaPlayback": { useCanvasMediaPlayback: () => ({ mediaUnavailable: false }) },
  "@/components/canvas/CanvasInlineNameEditor": { __esModule: true, default: () => null },
  "@/components/canvas/CanvasContextMenu": {
    CanvasContextMenuFrame: ({ children, className, ariaLabel }) =>
      React.createElement("section", { className, role: "menu", "aria-label": ariaLabel }, children),
  },
});
const { default: Icon, workspaceSymbols } = load("@/components/WorkspaceIcon");
const Topbar = load("@/components/WorkspaceTopbar").default;
const Sidebar = load("@/components/SidebarNavigation").default;
const CanvasActionIcon = load("@/components/canvas/CanvasActionIcon").default;
const CreateMenu = load("@/components/canvas/CanvasCreateContextMenu").default;
const ToolsMenu = load("@/components/canvas/CanvasToolsContextMenu").default;
const ConnectionOverlay = load("@/components/canvas/CanvasConnectionOverlay").default;
const Selection = load("@/components/canvas/CanvasSelectionToolbar").default;
const AgentWelcome = load("@/components/AgentWelcome").default;
const ProviderPlatformPicker = load("@/components/ProviderPlatformPicker").default;

test("provider picker renders logos, a fallback icon, key links and selected state", () => {
  const selected = [];
  const TestIcon = ({ name, size }) => React.createElement("svg", { "data-icon": name, width: size, height: size });
  const presets = [
    { value: "openai", label: "OpenAI", description: "官方平台", logo: "/brand/providers/openai.svg", recommended: true, needsBaseUrl: false, apiKeyUrl: "https://example.test/key" },
    { value: "custom", label: "其他兼容平台", description: "自定义地址", recommended: false, needsBaseUrl: true },
  ];
  const tree = expand(React.createElement(ProviderPlatformPicker, {
    presets, selectedPlatform: "custom", Icon: TestIcon, onSelect: value => selected.push(value),
  }));
  const [openAi, custom] = findAll(tree, node => node.type === "button");
  assert.equal(openAi.props["aria-pressed"], false);
  assert.equal(custom.props["aria-pressed"], true);
  assert.deepEqual(findAll(openAi, node => node.type === "img").map(node => node.props.src), [presets[0].logo]);
  assert.deepEqual(iconNames(custom), ["plug", "check"]);
  const [keyLink] = findAll(tree, node => node.type === "a");
  assert.equal(keyLink.props.href, presets[0].apiKeyUrl);
  assert.deepEqual(iconNames(keyLink), ["upRight"]);
  openAi.props.onClick();
  assert.deepEqual(selected, ["openai"]);
});

test("desktop vectors inherit the control color, are decorative and have a safe fallback", () => {
  for (const name of Object.keys(workspaceSymbols)) {
    const icon = expand(React.createElement(Icon, { name, size: 20 }));
    assert.equal(icon.type, "svg");
    assert.equal(icon.props["data-icon"], name);
    assert.equal(icon.props.stroke, "currentColor");
    assert.equal(icon.props.width, 20);
    assert.equal(icon.props.height, 20);
    assert.equal(icon.props.viewBox, "0 0 24 24");
    assert.equal(icon.props["aria-hidden"], "true");
    assert.equal(icon.props.focusable, "false");
    assert.ok(findAll(icon, item => ["path", "circle", "rect"].includes(item.type)).length, name);
  }
  assert.deepEqual(iconNames(expand(React.createElement(Icon, { name: "constructor" }))), ["more"]);
});

test("preset badges retain saved keys and use distinct artwork without changing the clear action", () => {
  const { CanvasImagePresetBadge } = load("@/components/canvas/CanvasImagePresetControl");
  const { IMAGE_PRESET_ICONS, BUILTIN_IMAGE_PRESETS } = load("@/lib/creation/image-presets");
  const icons = new Set();
  let clears = 0;
  for (const key of IMAGE_PRESET_ICONS) {
    const preset = BUILTIN_IMAGE_PRESETS.find(item => item.icon === key) ?? { label: "自定义", icon: key };
    const badge = expand(React.createElement(CanvasImagePresetBadge, { preset, onClear: () => clears++ }));
    const [icon, close] = iconNames(badge);
    assert.ok(icon && icon !== "more", key);
    assert.equal(close, "close");
    assert.equal(preset.icon, key);
    assert.ok(textContent(badge).startsWith(preset.label));
    icons.add(icon);
    buttonWithLabel(badge, "移除图片预设引用").props.onClick();
  }
  assert.equal(icons.size, IMAGE_PRESET_ICONS.length);
  assert.equal(clears, IMAGE_PRESET_ICONS.length);
});

test("reference thumbnails preserve media previews and give text a readable tooltip", () => {
  const { ReferenceMentionThumbnail } = load("@/components/ReferenceMentionMenu");
  const render = reference => expand(React.createElement(ReferenceMentionThumbnail, { reference }));
  const reference = { kind: "text", text: "分镜  \n  第三场" };
  const file = render(reference);
  assert.deepEqual(iconNames(file), ["file"]);
  assert.equal(file.props.title, "分镜 第三场");
  for (const kind of ["image", "video"]) {
    assert.deepEqual(iconNames(render({ kind })), [kind]);
    const media = render({ ...reference, thumbnailKind: kind, thumbnailUrl: "/example" });
    assert.equal(media.type, kind === "video" ? "video" : "img");
    assert.equal(media.props.src, "/example");
  }
});

test("empty views have distinct non-interactive illustrations, with node media in canvas guidance", () => {
  const Art = load("@/components/WorkspaceEmptyArt").default;
  for (const kind of ["image", "video", "audio", "microphone", "transcript", "music", "cube", "history", "logs", "canvas"]) {
    const art = expand(React.createElement(Art, { kind }));
    assert.equal(art.type, "svg");
    assert.equal(art.props["aria-hidden"], "true");
    assert.equal(art.props.focusable, "false");
    assert.equal(art.props["data-art"], kind);
    assert.equal(findAll(art, node => node.props.onClick || node.props.tabIndex !== undefined).length, 0);
    const shapes = findAll(art, node => node.type === "path");
    for (const key of kind === "canvas" ? ["image", "video", "audio"] : [kind]) {
      const main = expand(React.createElement(Icon, { name: key }));
      const identity = findAll(main, node => node.type === "path")[0];
      assert.ok(shapes.some(node => node.props.d === identity.props.d), key);
    }
  }
});

test("clone reference import keeps its label, plus icon and callback in both reference states", () => {
  const { CloneReferenceImport } = load("@/components/canvas/CanvasCloneDialog");
  for (const [hasReferences, label] of [[false, "导入参考素材"], [true, "导入新的参考素材"]]) {
    let calls = 0;
    const tree = expand(React.createElement(CloneReferenceImport, { hasReferences, onImport: () => calls++ }));
    const button = buttonWithLabel(tree, label);
    assert.equal(textContent(button), label);
    assert.deepEqual(iconNames(button), ["plus"]);
    button.props.onClick();
    assert.equal(calls, 1);
    assert.equal(expand(React.createElement(CloneReferenceImport, { hasReferences })), null);
  }
});

test("video editor identifies track sources without changing clip names or open action", () => {
  const Editor = load("@/components/VideoEditorNode").default;
  let opened = 0;
  const tree = expand(React.createElement(Editor, {
    node: { data: { name: "剪辑" } }, onOpen: () => opened++,
    inputs: ["audio", "video", "image"].map(kind => ({ id: kind, data: { kind, name: kind + " 文件" } })),
  }));
  assert.deepEqual(iconNames(tree), ["cut", "audio", "video", "image"]);
  assert.match(textContent(tree), /audio 文件video 文件image 文件/);
  buttonWithLabel(tree, "打开编辑器").props.onClick({ stopPropagation() {} });
  assert.equal(opened, 1);
});

test("navigation keeps its active mode, accessible names and callbacks independent of artwork", () => {
  const events = [];
  const nav = expand(React.createElement(Topbar, {
    Icon, section: "audio", theme: "dark", syncStatus: "synced",
    taskSummary: { total: 3, pending: 1, error: 0 }, onGoVideo: () => events.push("video"),
  }));
  for (const [label, name] of [["图片", "image"], ["视频工作台", "video"], ["音频", "audio"], ["Agent", "agent"]]) {
    const button = buttonWithLabel(nav, label);
    assert.deepEqual(iconNames(button), [name]);
    assert.equal(button.props["aria-pressed"], name === "audio");
  }
  assert.deepEqual(iconNames(buttonWithLabel(nav, "切换浅色主题")), ["sun"]);
  assert.deepEqual(iconNames(findAll(nav, item => item.props.href === "/canvas")[0]), ["canvas"]);
  buttonWithLabel(nav, "视频工作台").props.onClick();
  const rail = expand(React.createElement(Sidebar, {
    Icon, section: "settings", sidebarOpen: false, managementNavOpen: false,
    historyNotice: false, logErrorNotice: false,
    onSection: id => events.push(id), onRecordClick: () => events.push("history"),
    onToggleManagement: () => events.push("management"),
  }));
  assert.equal(findAll(rail, item => item.props["aria-label"] === "设置")[0].props["aria-current"], "page");
  assert.deepEqual(iconNames(buttonWithLabel(rail, "接口服务商")), ["plug"]);
  assert.deepEqual(iconNames(buttonWithLabel(rail, "创作记录")), ["history"]);
  assert.deepEqual(iconNames(buttonWithLabel(rail, "智能体定时任务")), ["calendar"]);
  buttonWithLabel(rail, "接口服务商").props.onClick();
  assert.deepEqual(events, ["video", "providers"]);
});

test("multi-selection arranges via the grid control and shows disabled download progress", () => {
  let calls = 0;
  const render = batchDownloading => expand(React.createElement(Selection, {
    selectedCount: 2, selectedImageCount: 2, selectedVideoCount: 0, alignmentOptions: [],
    distributionOptions: [], batchDownloading, onArrange: () => calls++,
  }));
  const arrange = buttonWithLabel(render(false), "整理选中");
  assert.equal(arrange.props.title, "按节点父子关系整理选中对象");
  assert.deepEqual(iconNames(arrange), ["grid"]);
  arrange.props.onClick();
  assert.equal(calls, 1);
  for (const busy of [false, true]) {
    const download = buttonWithLabel(render(busy), "批量下载 2 张图片");
    assert.equal(download.props.disabled, busy);
    assert.deepEqual(iconNames(download), [busy ? "waiting" : "download"]);
  }
});

test("Agent nodes show the role and model once, including during a failed request", () => {
  const cardLoad = createTsRequire(import.meta.dirname, {
    "@/components/AgentOrb": { __esModule: true, default: () => null },
    "@/components/canvas/CanvasContextMenu": { canvasPromptOrbState: () => "idle" },
  });
  const Card = cardLoad("@/components/canvas/CanvasAgentNodeCard").default;
  for (const name of [undefined, "Agent 输入", "片头构思"]) {
    for (const status of ["idle", "failed"]) {
      const html = renderToStaticMarkup(React.createElement(Card, {
        node: { id: "prompt", type: "prompt", data: { name } },
        role: "Agent 输入", model: "对话示例", status, statusLabel: "请更换模型", onRename() {},
      }));
      assert.equal(html.split("Agent 输入").length - 1, 1);
      assert.equal(html.split("对话示例").length - 1, 1);
      if (name) assert.ok(html.includes(name));
      if (status === "failed") assert.ok(html.includes("请更换模型"));
    }
  }
});

test("draft media cards keep one editable name and explain what to do next", () => {
  const realLoad = createTsRequire(import.meta.dirname);
  const Card = realLoad("@/components/canvas/CanvasMediaNodeCard").default;
  const { defaultDraftMediaLabel, nodeLabel } = realLoad("@/lib/canvas/menu-labels");
  for (const [kind, label, hint] of [
    ["image", "图片", "输入提示词，或添加参考图"],
    ["video", "视频", "描述镜头动作，或添加参考素材"],
    ["audio", "音频", "导入音频，或输入文字配音"],
  ]) {
    const name = `空${label}节点`;
    const node = { id: kind, type: "media", data: { kind, name, status: "draft" } };
    const html = renderToStaticMarkup(React.createElement(Card, { node, onRename() {} }));
    assert.ok(html.includes(hint));
    assert.ok(html.includes('aria-label="节点名称"'));
    assert.equal(html.split(name).length - 1, 1);
    assert.ok(!html.includes(`<small>${label}</small>`));
    assert.equal(defaultDraftMediaLabel(node), label);
    assert.equal(nodeLabel(node), name);
    for (const change of [{ name: "第一幕" }, { status: "failed" }, { url: "/result" }]) {
      assert.equal(defaultDraftMediaLabel({ ...node, data: { ...node.data, ...change } }), null);
    }
    const failed = renderToStaticMarkup(React.createElement(Card, { node, failed: true }));
    assert.ok(failed.includes("生成失败"));
    assert.ok(!failed.includes(hint));
  }
});

test("image cards show one status and retain the selected model name when available", () => {
  const Card = load("@/components/canvas/CanvasMediaNodeCard").default;
  for (const model of [undefined, "测试模型"]) {
    const card = expand(React.createElement(Card, {
      node: { id: "image", data: { kind: "image", model } }, mediaFooterStatus: "等待生成图片",
    }));
    const [footer] = findAll(card, el => el.props.className === "canvas-node-footer");
    assert.equal(textContent(footer), (model ?? "") + "等待生成图片");
  }
});

test("video nodes keep an accessible duration and a separate visual marker", () => {
  const Card = load("@/components/canvas/CanvasMediaNodeCard").default;
  for (const videoDuration of ["1:30", ""]) {
    const card = expand(React.createElement(Card, {
      node: { id: "clip", data: { kind: "video", url: "/clip.mp4" } }, videoDuration,
    }));
    const badge = findAll(card, el => el.props.className === "canvas-video-mark")[0];
    assert.equal(textContent(badge).trim(), videoDuration ? "视频 · 1:30" : "视频");
    assert.equal(badge.props["aria-label"], videoDuration ? "视频，时长 1:30" : "视频");
    assert.deepEqual(iconNames(badge), ["video"]);
  }
});

test("canvas action icons render as labeled, decorative vector paths", () => {
  const names = [
    "image-node", "video-node", "audio-node", "video-editor", "clone", "text-node", "three-d",
    "workflow-image", "workflow-video", "upload", "add-node", "paste", "undo", "redo",
    "arrange-grid", "fit", "clean", "chevron-right", "close",
  ];
  for (const name of names) {
    const tree = expand(React.createElement(CanvasActionIcon, { name }));
    const svg = findAll(tree, (node) => node.type === "svg")[0];
    assert.ok(svg, `${name} should render as SVG, not a font glyph`);
    assert.equal(svg.props["data-icon"], name);
    assert.equal(svg.props["aria-hidden"], "true");
    assert.ok(findAll(svg, (node) => node.type === "path" || node.type === "rect" || node.type === "circle").length > 0);
  }
  for (const legacyGlyph of ["⧉", "⌘", "＋", "⇈", "⇊", "↑", "↓", "↶", "↷", "⌗", "⛶", "⌫", "↗", "×"]) {
    const tree = expand(React.createElement(CanvasActionIcon, { name: legacyGlyph }));
    assert.ok(findAll(tree, (node) => node.type === "svg").length, `${legacyGlyph} legacy actions must normalize to SVG`);
  }
});

test("canvas creation menu pairs each creation action with its semantic icon and preserves callbacks", () => {
  const events = [];
  const tree = expand(React.createElement(CreateMenu, {
    position: { x: 80, y: 90, world: { x: 12, y: 34 } },
    onClose: () => events.push("close"),
    onCreateNode: (...args) => events.push(["create", ...args]),
    onOpenClone: () => events.push("clone"),
  }));
  const expected = [
    ["空图片节点", "image-node"], ["空视频节点", "video-node"], ["音频节点", "audio-node"],
    ["视频编辑节点", "video-editor"], ["克隆出片", "clone"], ["三维模型节点", "three-d"],
    ["超分节点", "upscale"], ["图片变体生成器", "workflow-image"], ["视频变体生成器", "workflow-video"],
  ];
  for (const [label, icon] of expected) {
    const button = buttonWithLabel(tree, label);
    assert.ok(iconNames(button).includes(icon), `${label} should use ${icon}`);
  }
  assert.ok(findAll(buttonWithLabel(tree, "Agent 节点"), (node) => node.props?.["data-agent-orb"] === "true").length);
  buttonWithLabel(tree, "空图片节点").props.onClick();
  assert.deepEqual(events, ["close", ["create", "image", { x: 12, y: 34 }]]);
  events.length = 0;
  buttonWithLabel(tree, "克隆出片").props.onClick();
  assert.deepEqual(events, ["close", "clone"]);
});

test("canvas tools menu uses the same vector family without changing action behavior", () => {
  const events = [];
  const tree = expand(React.createElement(ToolsMenu, {
    position: { x: 20, y: 30, world: { x: 5, y: 7 } },
    canUndo: true,
    canRedo: true,
    emptyContentCount: 2,
    onClose: () => events.push("close"),
    onAskAgent: () => events.push("agent"),
    onUpload: (point) => events.push(["upload", point]),
    onOpenCreate: () => events.push("create"),
    onPaste: (point) => events.push(["paste", point]),
    onUndo: () => events.push("undo"),
    onRedo: () => events.push("redo"),
    onArrange: () => events.push("arrange"),
    onFit: () => events.push("fit"),
    onClean: () => events.push("clean"),
  }));
  const expected = [
    ["上传", "upload"], ["添加节点", "add-node"], ["粘贴", "paste"], ["撤销", "undo"],
    ["重做", "redo"], ["一键整理", "arrange-grid"], ["适应视图", "fit"], ["清理空内容", "clean"],
  ];
  for (const [label, icon] of expected) {
    const button = buttonWithLabel(tree, label);
    assert.ok(iconNames(button).includes(icon), `${label} should use ${icon}`);
  }
  buttonWithLabel(tree, "上传").props.onClick();
  assert.deepEqual(events, ["close", ["upload", { x: 5, y: 7 }]]);
  events.length = 0;
  buttonWithLabel(tree, "撤销").props.onClick();
  assert.deepEqual(events, ["close", "undo"]);
});

test("connection picker uses the same vector node icons and preserves the selected node kind", () => {
  const selected = [];
  const picker = { x: 8, y: 9, world: { x: 21, y: 34 }, sourceId: "source", sourcePort: "right" };
  const tree = expand(React.createElement(ConnectionOverlay, {
    target: null,
    cancel: null,
    picker: { value: picker, screen: { x: 40, y: 50 } },
    onCancelPointerEnter() {},
    onCancelPointerLeave() {},
    onCancelPointerDown() {},
    onClosePicker() {},
    onSelectNode: (...args) => selected.push(args),
  }));
  const expected = [
    ["图片节点", "image-node"], ["视频节点", "video-node"], ["音频节点", "audio-node"],
    ["三维模型节点", "three-d"], ["Agent 节点", "text-node"], ["超分节点", "upscale"],
    ["图片变体生成器", "workflow-image"], ["视频变体生成器", "workflow-video"], ["视频编辑节点", "video-editor"],
  ];
  for (const [label, icon] of expected) {
    const button = buttonWithLabel(tree, label);
    assert.ok(iconNames(button).includes(icon), `${label} should use ${icon}`);
  }
  buttonWithLabel(tree, "图片节点").props.onClick();
  assert.deepEqual(selected, [["image", picker]]);
});

test("Agent welcome routes gain distinct desktop illustrations and keep their selected prompts", () => {
  const selected = [];
  const tree = expand(React.createElement(AgentWelcome, {
    orbState: "idle",
    examples: [],
    onSelectExample: (...args) => selected.push(args),
  }));
  const expected = [
    ["选择规划短片工作流", "film"], ["选择产品视觉工作流", "visual"],
    ["选择角色一致性工作流", "character"], ["选择继续创作工作流", "iterate"],
  ];
  for (const [label, icon] of expected) {
    const button = buttonWithLabel(tree, label);
    assert.ok(iconNames(button).includes(icon), `${label} should have its own ${icon} illustration`);
  }
  buttonWithLabel(tree, "选择规划短片工作流").props.onClick();
  assert.equal(selected.length, 1);
  assert.match(selected[0][0], /完整的短视频/);
  assert.equal(selected[0][1], "规划短片");
});

test("reference strip keeps picking and file upload independent, including the empty state", () => {
  const loadStrip = createTsRequire(import.meta.dirname, {
    react: { ...React, useRef: current => ({ current }), useState: value => [value, () => {}] },
  });
  const Strip = loadStrip("@/components/CanvasReferenceDraftStrip").default;
  const events = [];
  const render = onPickFromCanvas => {
    const tree = expand(React.createElement(Strip, { references: [], onPickFromCanvas, onFiles: files => events.push(files) }));
    const [input] = findAll(tree, node => node.type === "input" && node.props.type === "file");
    input.props.ref.current = { click: () => events.push("upload") };
    return { tree, input };
  };
  const { tree, input } = render(() => events.push("pick"));
  const pick = buttonWithLabel(tree, "画布点选");
  assert.deepEqual(iconNames(pick), ["pointer"]);
  pick.props.onClick();
  buttonWithLabel(tree, "从画布选择").props.onClick();
  buttonWithLabel(tree, "上传").props.onClick();
  const file = { type: "image/png", name: "example.png" };
  input.props.onChange({ target: { files: [file] }, currentTarget: {} });
  buttonWithLabel(render().tree, "添加参考素材").props.onClick();
  assert.deepEqual(events, ["pick", "pick", "upload", [file], "upload"]);
});
