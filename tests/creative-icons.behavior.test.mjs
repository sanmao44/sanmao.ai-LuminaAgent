import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import test from "node:test";
import React from "react";
import ts from "typescript";

const require = createRequire(import.meta.url);
const jsxRuntime = require("react/jsx-runtime");
const agentOrb = () => React.createElement("span", { "data-agent-orb": "true" });

async function loadDefaultTsx(path, aliases = {}) {
  const source = await readFile(new URL(path, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      jsx: ts.JsxEmit.ReactJSX,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: path,
  }).outputText;
  const module = { exports: {} };
  const localRequire = (specifier) => {
    if (specifier === "react/jsx-runtime") return jsxRuntime;
    if (Object.hasOwn(aliases, specifier)) return aliases[specifier];
    return require(specifier);
  };
  new Function("require", "module", "exports", compiled)(localRequire, module, module.exports);
  return module.exports.default;
}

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

const CanvasActionIcon = await loadDefaultTsx("../components/canvas/CanvasActionIcon.tsx", {
  "@/components/AgentOrb": { __esModule: true, default: agentOrb },
});
const contextMenuFrame = {
  CanvasContextMenuFrame: ({ children, className, ariaLabel }) =>
    React.createElement("section", { className, role: "menu", "aria-label": ariaLabel }, children),
};
const menuAliases = {
  "@/components/AgentOrb": { __esModule: true, default: agentOrb },
  "@/components/canvas/CanvasActionIcon": { __esModule: true, default: CanvasActionIcon },
  "@/components/canvas/CanvasContextMenu": contextMenuFrame,
};
const CreateMenu = await loadDefaultTsx("../components/canvas/CanvasCreateContextMenu.tsx", menuAliases);
const ToolsMenu = await loadDefaultTsx("../components/canvas/CanvasToolsContextMenu.tsx", menuAliases);
const ConnectionOverlay = await loadDefaultTsx("../components/canvas/CanvasConnectionOverlay.tsx", {
  "@/components/canvas/CanvasActionIcon": { __esModule: true, default: CanvasActionIcon },
});
const AgentWelcome = await loadDefaultTsx("../components/AgentWelcome.tsx", {
  "@/components/AgentOrb": { __esModule: true, default: agentOrb },
  "@/components/AgentCreativeFlowIcon": {
    __esModule: true,
    default: await loadDefaultTsx("../components/AgentCreativeFlowIcon.tsx"),
  },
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
