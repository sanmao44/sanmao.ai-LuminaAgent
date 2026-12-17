import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { createTsRequire } from './ts-require.mjs';
import ts from 'typescript';

const panels = await readFile(new URL("../components/canvas/CanvasPanels.tsx", import.meta.url), "utf8");
const menuLayout = await readFile(new URL("../lib/canvas/menu-layout.ts", import.meta.url), "utf8");
const viewport = await readFile(new URL("../lib/canvas/viewport.ts", import.meta.url), "utf8");
const quickToolbar = await readFile(new URL("../components/canvas/CanvasQuickToolbar.tsx", import.meta.url), "utf8");
const contextMenu = await readFile(new URL("../components/canvas/CanvasContextMenu.tsx", import.meta.url), "utf8");
const actionIcon = await readFile(new URL("../components/canvas/CanvasActionIcon.tsx", import.meta.url), "utf8");
const menuActions = await readFile(new URL("../lib/canvas/menu-actions.ts", import.meta.url), "utf8");
const selectionToolbar = await readFile(new URL("../components/canvas/CanvasSelectionToolbar.tsx", import.meta.url), "utf8");
const nodeEditor = await readFile(new URL("../components/canvas/CanvasNodeEditorPopover.tsx", import.meta.url), "utf8");
const workspaceHeader = await readFile(new URL("../components/canvas/CanvasWorkspaceHeader.tsx", import.meta.url), "utf8");
const viewportOverlay = await readFile(new URL("../components/canvas/CanvasViewportOverlay.tsx", import.meta.url), "utf8");
const toolsMenuSource = await readFile(new URL("../components/canvas/CanvasToolsContextMenu.tsx", import.meta.url), "utf8");
const interactionTargets = createTsRequire(process.cwd())("./lib/canvas/interaction-targets");
const agentDock = createTsRequire(process.cwd())("./lib/canvas/agent-dock");
const interactionTargetsSource = await readFile(new URL("../lib/canvas/interaction-targets.ts", import.meta.url), "utf8");

const [component, canvasSource, styles, context, canvasApi, markdown] = await Promise.all([
  readFile(new URL("../components/CanvasAgentDock.tsx", import.meta.url), "utf8"),
  readFile(new URL("../components/canvas/CanvasWorkspace.tsx", import.meta.url), "utf8"),
  readFile(new URL("../app/canvas.css", import.meta.url), "utf8"),
  readFile(new URL("../lib/canvas/agent-dock.ts", import.meta.url), "utf8"),
  readFile(new URL("../lib/canvas/api.ts", import.meta.url), "utf8"),
  readFile(new URL("../components/AgentMarkdown.tsx", import.meta.url), "utf8"),
]);
const panelStyles = await readFile(new URL("../app/canvas-panels.css", import.meta.url), "utf8");

const canvas = `${canvasSource}\n${workspaceHeader}\n${viewportOverlay}\n${nodeEditor}`;

// Execute the real UI callbacks with the existing Core and persistence adapter.
function canvasCallback(name, bindings) {
  const source = ts.createSourceFile('CanvasWorkspace.tsx', canvasSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let callback;
  const visit = (node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === name && node.initializer && ts.isCallExpression(node.initializer)) {
      callback = node.initializer.arguments[0].getText(source);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  assert.ok(callback, `Missing callback ${name}`);
  const compiled = ts.transpileModule(`const callback = ${callback};`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  return new Function(...Object.keys(bindings), `${compiled}; return callback;`)(...Object.values(bindings));
}

async function writebackFixture(t) {
  const memory = () => {
    const entries = new Map();
    return { getItem: (key) => entries.get(key) ?? null, setItem: (key, value) => entries.set(key, String(value)), removeItem: (key) => entries.delete(key) };
  };
  const previousWindow = globalThis.window;
  const previousChannel = globalThis.BroadcastChannel;
  globalThis.window = Object.assign(new EventTarget(), { localStorage: memory(), sessionStorage: memory() });
  globalThis.BroadcastChannel = undefined;
  t.after(() => {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
    if (previousChannel === undefined) delete globalThis.BroadcastChannel;
    else globalThis.BroadcastChannel = previousChannel;
  });
  const records = new Map();
  let transactions = Promise.resolve();
  const clientHistory = {
    publishCanvasStorageChange() {},
    async listCanvasStorageEntries(prefix = '') {
      await transactions;
      return [...records].filter(([key]) => key.startsWith(prefix))
        .map(([key, value]) => ({ key, value: structuredClone(value) }));
    },
    transactCanvasStorage(keys, transition) {
      const transaction = transactions.then(() => {
        const current = new Map(keys.flatMap((key) => records.has(key)
          ? [[key, structuredClone(records.get(key))]] : []));
        const update = transition(current);
        for (const mutation of update.mutations) {
          if (mutation.type === 'delete') records.delete(mutation.key);
          else records.set(mutation.key, structuredClone(mutation.value));
        }
        return update.result;
      });
      transactions = transaction.then(() => {}, () => {});
      return transaction;
    },
  };
  const load = createTsRequire(process.cwd(), {
    './client-history': clientHistory,
    '../client-history': clientHistory,
  });
  const model = load('./lib/canvas/model');
  const storage = load('./lib/canvas/storage');
  const creativeProjects = load('./lib/creative-projects');
  const { CanvasProjectSession } = load('./lib/canvas/project-session');
  const { CanvasCore } = load('./packages/canvas-core/runtime');
  const project = (id) => ({ id, name: id, createdAt: 1, updatedAt: 1 });
  window.localStorage.setItem(storage.CANVAS_PROJECTS_KEY, JSON.stringify([project('a')]));
  window.localStorage.setItem(storage.CANVAS_ACTIVE_KEY, JSON.stringify('a'));
  window.localStorage.setItem(`${storage.CANVAS_PROJECT_PREFIX}a`, JSON.stringify(model.normalizeDocument(null)));
  await storage.ensureCanvasStorage();
  const reconciled = creativeProjects.reconcileCreativeProjects(storage.readCanvasProjects(), []);
  assert.equal(await creativeProjects.saveCreativeProjects(reconciled.creativeProjects), true);
  const creativeProjectId = reconciled.canvasProjects.find((item) => item.id === 'a').projectId;
  const session = new CanvasProjectSession();
  const core = new CanvasCore(session.open('a'));
  const focused = [];
  const queuedCheckpoints = [];
  const noop = () => {};
  const bindings = {
    ...model,
    ...load('./lib/canvas/node-placement'),
    ...load('./lib/canvas/patch'),
    saveCreativeProjectsWithQuotaRecovery: creativeProjects.saveCreativeProjectsWithQuotaRecovery,
    canvasProjectSessionRef: { current: session }, canvasCoreRef: { current: core }, mountedRef: { current: true },
    updateDoc: (updater) => core.replace(updater(core.document())),
    commit: (updater) => core.apply({ id: 'writeback', label: 'writeback', apply: updater }),
    setSaveError: () => assert.fail('Unexpected save error'), describeCanvasSaveFailure: storage.describeCanvasSaveFailure,
    notify: noop, setSelectedIds: noop, setSelectedGroupId: noop, setReuseDraft: noop, setContextMenu: noop,
    agentWorkspaceContext: { creativeProjectId, canvasId: 'a' },
    queueAgentProjectCheckpoint: (...args) => queuedCheckpoints.push(args),
    selectedSingle: null, selectedNodes: [], stageSize: { width: 900, height: 600 }, screenToWorld: (x, y) => ({ x, y }),
    fitView: (ids) => focused.push(ids),
  };
  bindings.captureProjectTask = canvasCallback('captureProjectTask', bindings);
  const flushPersistence = async () => {
    await transactions;
  };
  return { bindings, core, session, storage, model, creativeProjects, creativeProjectId, project, focused, queuedCheckpoints, flushPersistence };
}

function enableAutomaticCheckpoints(h, intervalMinutes = 0) {
  let nextTimerId = 0;
  const timers = new Map();
  window.setTimeout = (callback) => {
    const id = ++nextTimerId;
    timers.set(id, callback);
    return id;
  };
  window.clearTimeout = (id) => timers.delete(id);
  Object.assign(h.bindings, {
    autoCheckpointQueueRef: { current: new Map() },
    autoCheckpointTimerRef: { current: null },
    autoCheckpointFlushRef: { current: () => {} },
    autoCheckpointIntervalMinutesRef: { current: intervalMinutes },
    automaticProjectCheckpointDelay: createTsRequire(process.cwd())('./lib/canvas/auto-project-checkpoint').automaticProjectCheckpointDelay,
    appendAutomaticCreativeProjectVersion: h.creativeProjects.appendAutomaticCreativeProjectVersion,
    readCreativeProjects: h.creativeProjects.readCreativeProjects,
    readCanvasProjects: h.storage.readCanvasProjects,
    loadCanvasDocument: h.storage.loadCanvasDocument,
    saveCreativeProjects: h.creativeProjects.saveCreativeProjects,
    snapshot: h.model.snapshot,
    emitWorkspaceChange: () => {},
    mountedRef: { current: true },
    setCreativeProjects: () => {},
    setProjectVersions: () => {},
  });
  const checkpointHelpers = createTsRequire(process.cwd())('./lib/canvas/auto-project-checkpoint');
  h.bindings.agentCheckpointTriggerId = checkpointHelpers.agentCheckpointTriggerId;
  h.bindings.flushAutomaticProjectCheckpoints = canvasCallback('flushAutomaticProjectCheckpoints', h.bindings);
  h.bindings.autoCheckpointFlushRef.current = h.bindings.flushAutomaticProjectCheckpoints;
  h.bindings.queueAutomaticProjectCheckpoint = canvasCallback('queueAutomaticProjectCheckpoint', h.bindings);
  const enqueueAgentCheckpoint = canvasCallback('queueAgentProjectCheckpoint', h.bindings);
  h.bindings.queueAgentProjectCheckpoint = (...args) => {
    h.queuedCheckpoints.push(args);
    enqueueAgentCheckpoint(...args);
  };
  return async () => {
    const callback = [...timers.values()].at(-1);
    timers.clear();
    await callback?.();
  };
}

test("the canvas agent dock mounts in SuperCanvas and is bound to the selection", () => {
  assert.match(canvas, /<CanvasAgentDock[\s\S]*?contextBlock=\{agentDockContext\.text\}/);
  assert.match(canvas, /references=\{agentDockReferences\}/);
  assert.match(canvas, /onApplyImages=\{applyAgentDockImages\}/);
  assert.match(canvas, /onApplyText=\{applyAgentDockText\}/);
  assert.match(canvas, /buildCanvasAgentDockContext\(document, selectedIds, currentProject\?\.name/);
});

test("closing the dock leaves a rail entry point and the open state is remembered", () => {
  assert.match(component, /canvas-agent-dock-rail\$\{busy \? " is-busy" : ""\}/);
  assert.match(component, /onClick=\{\(\) => onToggle\(true\)\}/);
  assert.match(component, /onClick=\{\(\) => onToggle\(false\)\}/);
  assert.match(canvas, /localStorage\.setItem\(CANVAS_AGENT_DOCK_OPEN_KEY/);
  assert.match(canvas, /localStorage\.getItem\(CANVAS_AGENT_DOCK_OPEN_KEY\) === "1"/);
});

test("the right-hand slot hosts one panel at a time", () => {
  assert.match(canvas, /const applyAgentDockOpen = useCallback\(/);
  assert.match(canvas, /if \(open\) closeCanvasOverlayConflicts\(\);/);
  assert.match(canvas, /closeCanvasOverlayConflicts\(\);\s*setAgentDockOpen\(false\);\s*setActivePanel\(panel\);/);
  assert.match(canvas, /onToggle=\{applyAgentDockOpen\}/);
  assert.match(workspaceHeader, /onClick=\{onToggleAgentDock\}/);
});

test("the right-hand slot reads as one dock instead of separate overlays", () => {
  // One geometry token set drives the drawer, the dock and the shell panels.
  const panelPresentation = `${styles}\n${panelStyles}`;
  assert.match(panelPresentation, /\.canvas-panel-backdrop\{[^}]*padding:var\(--canvas-panel-top\) var\(--canvas-panel-right\) var\(--canvas-panel-bottom\)/);
  assert.match(panelPresentation, /\.canvas-side-panel\{pointer-events:auto;width:var\(--canvas-panel-width\)/);
  assert.match(panelPresentation, /@media\(max-width:1280px\)\{:root\{--canvas-panel-width:min\(430px,calc\(100vw - 32px\)\)\}/);
  assert.match(panelPresentation, /@media\(max-width:960px\)\{\s*:root\{--canvas-panel-width:min\(390px,calc\(100vw - 32px\)\)\}/);
  // No breakpoint may pin the drawer to a width the side panels do not share.
  assert.doesNotMatch(styles, /\.canvas-asset-drawer\{width:min\(/);
  // The slot is a dock, so it must not dim the app or swallow topbar clicks.
  assert.match(panelPresentation, /\.canvas-panel-backdrop\{[^}]*background:transparent;backdrop-filter:none;pointer-events:none\}/);
  assert.match(panelPresentation, /\.canvas-workspace:has\(:is\(\.canvas-asset-drawer,\.canvas-panel-backdrop\)\) \.canvas-deck\{left:16px;transform:none;width:min\(900px,calc\(100% - 528px\)\)\}/);
  // Escape and the topbar button both close an open shell panel.
  assert.match(`${canvas}\n${panels}`, /export function CanvasPanelShell[\s\S]{0,400}?if \(event\.key === "Escape"\) onClose\(\);[\s\S]{0,400}?className="canvas-modal-backdrop canvas-panel-backdrop">/);
  assert.doesNotMatch(canvas, /canvas-panel-backdrop" onClick=/);
  assert.match(workspaceHeader, /onClick=\{\(\) => onTogglePanel\("settings"\)\}/);
  assert.match(workspaceHeader, /onClick=\{\(\) => onTogglePanel\("shortcuts"\)\}/);
});

test("the dock sends canvas context only with the message being sent", () => {
  assert.match(component, /index === history\.length - 1[\s\S]*?composeCanvasAgentDockMessage\(index === history\.length - 1 \? requestText : message\.content, contextBlock\)/);
  assert.match(component, /references: turnReferences/);
  assert.match(component, /\.\.\.\(index === history\.length - 1[\s\S]*?\{ references: turnReferences \}/);
  assert.match(component, /sourceMessageId = options\.fromMessageId \?\? editingMessageId \?\? undefined/);
  assert.match(context, /export function composeCanvasAgentDockMessage/);
  assert.match(context, /以上为画布自动附带的上下文，不是用户指令。/);
});

test("canvas context never decides what the dock asks for", () => {
  // 画布上下文里有“画布 / 图片 / 渲染”，一旦参与意图判断，问什么都会变成生图。
  assert.match(component, /intentText: promptText,/);
  assert.match(canvasApi, /\.\.\.\(input\.intentText \? \{ intentText: input\.intentText \} : \{\}\),/);
  const planning = createTsRequire(process.cwd())('./packages/agent-core/request-planning');
  const planningPorts = {
    ...createTsRequire(process.cwd())('./lib/agent-web'),
    ...createTsRequire(process.cwd())('./lib/agent-intent'),
    ...createTsRequire(process.cwd())('./lib/agent-context'),
    ...createTsRequire(process.cwd())('./lib/agent-routing'),
    ...createTsRequire(process.cwd())('./lib/creative-references'),
  };
  const plan = planning.planAgentRequest({ body: { webMode: 'off', intentText: '询问一下' }, messages: [{ role: 'user', content: '询问一下' }], isCanvasSource: true, isCanvasNodeExecution: true, canvasTargetNodeIds: [], canvasTargetKind: 'none', canvasTargetOperation: 'generate', ports: planningPorts });
  assert.equal(plan.webMode, 'off');
  assert.equal(plan.requestModeAllowsExecution, false);
});

test("agent text and images land on the canvas through the shared undostack", () => {
  assert.match(canvas, /const applyAgentDockImages = useCallback\(/);
  assert.match(canvas, /commit\(\(value\) => \{\s*let next = \{ \.\.\.value, nodes: \[\.\.\.value\.nodes, \.\.\.nodes\] \};/);
  assert.match(canvas, /addEdge\(next, anchor\.id, node\.id, "right", "left", "generated"\)/);
  assert.match(canvas, /void recordCanvasImages\(incoming, \{/);
  assert.match(canvas, /const applyAgentDockText = useCallback\(/);
  assert.match(canvas, /role: "Agent 回复"/);
});

test("text intent distinguishes explicit saves from ordinary, negative, and open-ended requests", () => {
  assert.equal(agentDock.canvasAgentDockHasVisualReferences([
    { id: "copy", kind: "text", name: "原文", text: "原始文案" },
  ]), false);
  assert.equal(agentDock.canvasAgentDockHasVisualReferences([
    { id: "image", kind: "image", name: "参考图", url: "/image.png" },
  ]), true);
  assert.equal(agentDock.canvasAgentDockShouldAutoApplyText("请优化选中文案的排版"), false);
  assert.equal(agentDock.canvasAgentDockShouldAutoApplyText("请把结果存为节点"), true);
  for (const request of [
    "不要把结果存为节点",
    "别把结果加入画布",
    "能不能把结果存为节点？",
    "请不要保存到画布",
    "这个结果不应该写入节点",
  ]) {
    assert.equal(agentDock.canvasAgentDockShouldAutoApplyText(request), false, request);
  }
  assert.doesNotMatch(canvas, /已按选中文字节点更新内容/);

  const runContext = { canvasId: "canvas-a", creativeProjectId: "project-a", runId: "run-a" };
  assert.deepEqual(agentDock.canvasAgentDockTextWritebackRequest({
    enabled: true,
    sourceText: "请把结果存为节点",
    responseText: "优化后的结果",
    prompt: "请把结果存为节点",
    runContext,
  }), {
    text: "优化后的结果",
    meta: { prompt: "请把结果存为节点", runContext },
  });
  assert.equal(agentDock.canvasAgentDockTextWritebackRequest({
    enabled: false,
    sourceText: "请把结果存为节点",
    responseText: "优化后的结果",
    prompt: "请把结果存为节点",
    runContext,
  }), null);
  assert.equal(agentDock.canvasAgentDockResponseNeedsInput({ deliverable: "CLARIFY" }), true);
  assert.equal(agentDock.canvasAgentDockResponseNeedsInput({ needsInput: true, deliverable: "TEXT" }), true);
  assert.equal(agentDock.canvasAgentDockResponseNeedsInput({ deliverable: "TEXT" }), false);
});

test("Canvas Patch auto-apply pauses for deletions and ignores empty operations", () => {
  const safePatch = { version: 1, operations: [{ op: "update_node", id: "node-a", patch: { text: "Updated" } }] };
  const deletionPatch = { version: 1, operations: [{ op: "remove_nodes", ids: ["node-a"] }] };
  const emptyPatch = { version: 1, operations: [] };

  assert.equal(agentDock.canvasAgentDockShouldAutoApplyPatch(true, safePatch), true);
  assert.equal(agentDock.canvasAgentDockShouldAutoApplyPatch(false, safePatch), false);
  assert.equal(agentDock.canvasAgentDockPatchRequiresConfirmation(deletionPatch), true);
  assert.equal(agentDock.canvasAgentDockShouldAutoApplyPatch(true, deletionPatch), false);
  assert.equal(agentDock.canvasAgentDockShouldAutoApplyPatch(true, emptyPatch), false);
});

test("smart canvas apply only promotes explicit canvas-directed replies", () => {
  assert.equal(agentDock.canvasAgentDockTextWritebackRequest({
    enabled: true,
    sourceText: "请把优化结果存为节点",
    responseText: "优化结果",
    prompt: "请把优化结果存为节点",
  })?.text, "优化结果");
  assert.equal(agentDock.canvasAgentDockTextWritebackRequest({
    enabled: true,
    sourceText: "请优化这段文案",
    responseText: "优化结果",
    prompt: "请优化这段文案",
  }), null);
  assert.ok(component.includes("开启后，图片和不含删除的 Patch 会自动写入；删除操作与复杂画布计划始终需要确认。明确要求保存时，文字回复也会创建节点。"));
});

test("explicit reuse commands stay local and do not call the model again", () => {
  assert.match(context, /export function canvasAgentDockRequestsPreviousImageApply/);
  assert.match(component, /canvasAgentDockRequestsPreviousImageApply\(text\)/);
  assert.match(component, /previousImageMessage\.imageNodeIds/);
  assert.ok(component.includes("上一轮图片已经在画布中，已为你定位结果。"));
});

test("canvas workflows expose a reviewable plan and apply through one canvas transaction", () => {
  assert.match(context, /export type CanvasAgentDockPlan/);
  assert.match(context, /export function buildCanvasAgentDockPlan/);
  assert.match(context, /kind: "batch-image-layout"/);
  assert.match(component, /onApplyPlan: \(plan: CanvasAgentDockPlan/);
  assert.match(component, /画布操作计划/);
  assert.match(component, /确认并应用/);
  assert.match(canvas, /const applyAgentDockPlan = useCallback/);
  assert.match(canvas, /Apply a complete Agent canvas plan as one undoable transaction/);
  assert.match(canvas, /const result = arrangeCanvas\(next/);
  assert.match(canvas, /commit\(\(\) => next\)/);
  assert.match(styles, /\.canvas-agent-dock-plan\{/);
});

test("layout words do not hijack ordinary Agent prompts", () => {
  const selected = { targetNodeIds: ["node-1"], selectedTotal: 1 };
  for (const input of [
    "排版",
    "还有更好的设计吗？出新图，顶尖设计排版，不一样的排版，出图！",
    "帮我排版这段文字",
    "请给我一个排版方案",
    "排版一下这张海报",
    "请根据我选中的文案优化排版和表达层次",
    "请润色选中的文本，改善排版与表达",
  ]) {
    assert.equal(agentDock.buildCanvasAgentDockPlan(input, selected), null, input);
  }

  const selectedPlan = agentDock.buildCanvasAgentDockPlan("把选中的节点按网格重新排列", selected);
  assert.equal(selectedPlan?.kind, "layout-selection");
  assert.equal(selectedPlan?.layout, "grid");

  const canvasPlan = agentDock.buildCanvasAgentDockPlan("把整张画布按横向重新排列");
  assert.equal(canvasPlan?.kind, "layout-selection");
  assert.equal(canvasPlan?.layout, "horizontal");
});

test("selection canvas commands stay reviewable and reuse safe model operations", () => {
  assert.match(context, /CanvasAgentDockSelectionCommand/);
  assert.match(context, /kind: "selection-command"/);
  assert.match(context, /selectionCommand === "connect-selection"/);
  assert.match(canvas, /plan\.kind === "selection-command" && plan\.command/);
  assert.match(canvas, /connectCanvasNodesInDocument\(/);
  assert.match(canvas, /distributeCanvasNodes\(/);
  assert.match(canvas, /alignCanvasNodes\(/);
  assert.match(canvas, /无法按顺序连接选中节点/);
  assert.match(context, /mentionedNodeIds/);
  assert.match(component, /nodeIdsForReferenceMentions\(text, turnNodeReferences\)/);
  assert.match(component, /targetNodeIds: turnNodeIds/);
  assert.match(context, /selectionCommand === "connect-selection" \|\| selectionCommand === "duplicate-selection"/);
  assert.match(canvas, /const layoutIds = command === "duplicate-selection" \? duplicatedIds : selected;/);
  assert.match(canvas, /const result = arrangeCanvas\(next, layoutIds, plan\.layout/);
  assert.match(canvas, /画布内容已经变化，请重新选择节点并生成操作计划/);
  assert.match(component, /failureReason: result\.error \|\| "画布没有发生变更，计划未应用"/);
});

test("the Agent can group or duplicate a selected workflow as one undoable plan", () => {
  assert.match(context, /\| "group-selection"/);
  assert.match(context, /\| "duplicate-selection"/);
  assert.match(context, /function canvasAgentDockGroupName\(input: string\)/);
  assert.match(context, /\(\?:命名为\|名为\|叫\)/);
  assert.match(context, /\.{3}\(groupName \? \{ groupName \} : \{\}\)/);
  assert.match(canvas, /if \(command === "duplicate-selection"\)/);
  assert.match(canvas, /const branchOffsetX = selectedForCopy\.length/);
  assert.match(canvas, /\{ x: branchOffsetX, y: 0 \}/);
  assert.match(canvas, /nodes: \[\.\.\.next\.nodes, \.\.\.copies\.nodes\]/);
  assert.match(canvas, /else if \(command === "group-selection"\)/);
  assert.match(canvas, /const exactGroup = next\.groups\.find\(/);
  assert.match(canvas, /const splitsGroupToSingleton = next\.groups\.some\(/);
  assert.match(canvas, /const grouped = createGroup\(next, selected, requestedName\)/);
  assert.match(canvas, /setSelectedGroupId\(createdGroupId\)/);
  assert.match(component, /label: "复制为分支"/);
  assert.match(component, /disabled: needsSelection/);
});

test("an empty selection still gives the Agent a bounded whole-canvas overview", () => {
  assert.match(context, /以下仅是整张画布概况，不能当作用户明确指定的操作目标/);
  assert.match(context, /document\.nodes\s*\.slice\(0, CANVAS_AGENT_DOCK_CONTEXT_MAX_NODES\)/);
  assert.match(context, /概况内连接关系/);
  assert.match(context, /请他先选中或用 @ 引用节点/);
});

test("canvas status and node summaries are capped before they reach the model", () => {
  assert.match(context, /export const CANVAS_AGENT_DOCK_CONTEXT_MAX_CHARS = 1600/);
  assert.match(context, /export const CANVAS_AGENT_DOCK_CONTEXT_MAX_NODES = 12/);
  // 按行裁剪：硬切 slice 会把某条节点摘要截成半句，模型会照着半句话下判断。
  assert.doesNotMatch(context, /lines\.join\("\\n"\)\.slice\(0, CANVAS_AGENT_DOCK_CONTEXT_MAX_CHARS\)/);
  assert.match(context, /function clipCanvasAgentDockLines\(lines: readonly string\[\]\)/);
  assert.match(context, /if \(used \+ line\.length \+ 1 > CANVAS_AGENT_DOCK_CONTEXT_MAX_CHARS\) \{/);
  assert.match(context, /（节点信息过长，已省略后续 \$\{lines\.length - index\} 行）/);
  assert.match(context, /export const CANVAS_AGENT_DOCK_MAX_REFERENCES = 8/);
});

test("audio nodes are never sent as agent references", () => {
  assert.match(canvas, /\.flatMap\(\(reference\) =>\s*reference\.kind === "audio"/);
  assert.match(component, /kind: "text" \| "image" \| "video"|CanvasAgentDockReference/);
});

test("the dock keeps a right-hand dock layout and shifts the composer aside", () => {
  assert.match(styles, /\.canvas-agent-dock\{[^}]*position:fixed[^}]*right:var\(--canvas-panel-right\)[^}]*top:var\(--canvas-panel-top\)/);
  assert.match(styles, /\.canvas-agent-dock-rail\{[^}]*position:fixed[^}]*right:18px/);
  // Every right-hand panel shares one slot, so the dock reads the slot tokens.
  assert.match(styles, /--canvas-panel-width:min\(480px,calc\(100vw - 32px\)\)/);
  assert.match(styles, /\.canvas-agent-dock\{[^}]*width:var\(--canvas-panel-width\)/);
  assert.match(styles, /\.canvas-workspace:has\(\.canvas-agent-dock\) \.canvas-deck:not\(\.collapsed\)\{left:calc\(50% - 230px\)/);
  // The drawer and the dock take turns in the slot, so the dock never parks beside it.
  assert.doesNotMatch(styles, /canvas-asset-drawer\) \.canvas-agent-dock\{right:/);
});

test("the dock never deletes canvas content on its own", () => {
  assert.doesNotMatch(component, /removeNode|deleteNode|removeCanvasNode/);
  assert.doesNotMatch(canvas.slice(canvas.indexOf("const applyAgentDockImages = useCallback(")), /commit\(\(value\) => \(\{[^}]*nodes: value\.nodes\.filter/);
});

test("the stage keeps the dock interactive so the panel never clears the selection", () => {
  assert.match(interactionTargets.CANVAS_CREATE_MENU_INTERACTIVE_SELECTOR, /\.canvas-agent-dock/);
  assert.match(interactionTargets.CANVAS_CREATE_MENU_INTERACTIVE_SELECTOR, /\.canvas-agent-dock-rail/);
  assert.match(
    interactionTargetsSource,
    /"\.canvas-agent-dock",\s*\n\s*"\.canvas-agent-dock-rail",\s*\n\s*"\.canvas-workbench",/,
  );
  assert.match(canvas, /\.canvas-node-editor-popover\.is-prompt-expanded,\.canvas-agent-dock,\[data-canvas-interaction-isolate\]",/);
});

test("the dock session is persisted only after hydration so reloads keep the conversation", () => {
  assert.match(component, /const \[hydrated, setHydrated\] = useState\(false\);/);
  assert.match(component, /if \(!hydrated \|\| typeof window === "undefined"\) return;/);
  assert.match(component, /\}, \[hydrated, messages, model, webMode, autoApply\]\);/);
  assert.doesNotMatch(component, /hydratedRef/);
});

test("the dock reuses the shared skill manager so canvas chats install skills too", () => {
  assert.match(component, /import SkillManager from "@\/components\/SkillManager";/);
  assert.match(component, /canvas-agent-dock-head-actions[\s\S]*?<SkillManager disabled=\{busy\} icon=\{<SkillIcon size=\{14\} \/>\} \/>/);
  assert.match(styles, /\.canvas-agent-dock-head-actions>button\[data-tooltip\]::after\{left:auto;right:0;top:calc\(100% \+ 8px\)/);
});

test("the dock guide explains the canvas workflow and inserts usable examples", () => {
  assert.match(component, /const \[helpOpen, setHelpOpen\] = useState\(false\);/);
  assert.match(component, /aria-label="Agent 使用指南"/);
  assert.match(component, /id="canvas-agent-dock-help"/);
  assert.ok(component.includes("选择对象"));
  assert.ok(component.includes("输入 @1、@2 精确引用"));
  assert.ok(component.includes("删除类 Patch 始终需要确认；其他图片和 Patch 可按本轮设置自动写回。"));
  assert.ok(component.includes("删除类 Patch 会等待你确认后应用"));
  assert.match(component, /HELP_EXAMPLES\.map\(\(example\) =>/);
  assert.match(component, /const disabled = selectedNodeTotal < example\.minimumSelection/);
  assert.match(component, /onClick=\{\(\) => useHelpExample\(example\.prompt\)\}/);
  assert.match(component, /setInput\(prompt\);\s*setHelpOpen\(false\);\s*focusEditorEnd\(\);/);
  assert.match(component, /window\.addEventListener\("keydown", closeOnEscape\)/);
  assert.match(styles, /\.canvas-agent-dock-help\{/);
  assert.match(styles, /\.canvas-agent-dock-help\{[^}]*position:absolute[^}]*z-index:var\(--canvas-z-local-overlay\)[^}]*top:62px[^}]*bottom:10px/);
  assert.match(styles, /\.canvas-agent-dock-help-steps\{[^}]*grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
});

test("the collapsed rail yields to the expanded topbar and reads horizontally", () => {
  // Wide screens already expose the Agent button in the topbar; the floating rail is
  // only the entry point once the topbar is collapsed or the viewport is small.
  assert.match(styles, /@media\(min-width:1001px\)\{\.canvas-workspace:has\(\.canvas-topbar:not\(\.collapsed\)\) \.canvas-agent-dock-rail\{display:none\}\}/);
  assert.doesNotMatch(styles, /\.canvas-agent-dock-rail em\{[^}]*writing-mode/);
  assert.match(styles, /\.canvas-agent-dock-rail\{[^}]*display:inline-flex[^}]*gap:7px/);
});

test("the composer keeps its controls on one row and moves optional modes into settings", () => {
  assert.match(styles, /\.canvas-agent-dock-composer-row\{display:flex/);
  assert.match(styles, /\.canvas-agent-dock-composer-actions\{[^}]*flex-wrap:nowrap/);
  assert.match(component, /aria-label=\{`运行设置，当前联网/);
  assert.match(component, /className="canvas-agent-dock-composer-popover canvas-agent-dock-settings-popover"/);
  assert.match(component, /className=\{`canvas-agent-dock-web \$\{webMode\}`\}/);
  assert.match(component, /off: "[\s\S]*?auto: "[\s\S]*?always: "/);
});

test("dock toolbar button sizing never leaks into the skill dialog", () => {
  assert.doesNotMatch(styles, /\.canvas-agent-dock-head-actions button/);
});

test("opening the dock never shifts the compact canvas topbar", () => {
  assert.doesNotMatch(styles, /with-agent-dock/);
  assert.doesNotMatch(canvas, /with-agent-dock/);
  assert.match(styles, /\.canvas-topbar-main\{width:max-content;max-width:min\(1360px,calc\(100% - 28px\)\)/);
});

test("the save and sync badges keep the max-content topbar at a stable width", () => {
  // The bar hugs its content on wide screens, so every status label change used to
  // resize the whole bar. Both badges reserve room for their longest label.
  assert.match(styles, /\.canvas-topbar-main>\.canvas-save-state\{min-width:calc\(29px \+ 4\.5em\)\}/);
  assert.match(styles, /\.canvas-topbar-main>\.canvas-workspace-sync-state\{min-width:calc\(26px \+ 8em\)\}/);
});

test("the dock composer calls the shared skill picker with slash and a toolbar button", () => {
  assert.match(component, /import AgentSkillMenu from "@\/components\/AgentSkillMenu";/);
  assert.match(component, /const slashQuery = skillSlashQuery\(value\);/);
  assert.match(component, /aria-label="添加附件或技能"/);
  assert.match(component, /className="canvas-agent-dock-composer-popover" role="menu" aria-label="添加到本轮"/);
  assert.match(component, /openSkillMenu\(""\)/);
  assert.match(component, /setInput\(\(value\) => skillMessageValue\(value, skill\.name, skill\.selectionKind\)\)/);
  assert.match(component, /<AgentSkillMenu[\s\S]*?emptyHint="还没有启用中的技能。请先到技能面板安装或启用。"/);
  assert.match(styles, /\.canvas-agent-dock-menu-trigger\{/);
  assert.match(styles, /\.canvas-agent-dock-composer \.agent-skill-menu\{/);
});

test("the floating rail and minimap restore use the shared control shadow", () => {
  assert.match(styles, /\.canvas-agent-dock-rail\{[^}]*box-shadow:var\(--shadow-control\)/);
  assert.match(styles, /\.canvas-minimap-restore\{[^}]*box-shadow:var\(--shadow-control\)/);
  assert.doesNotMatch(styles, /0 10px 28px rgba\(0,0,0,\.22\)/);
});

test("the dock picks the agent model with the shared model picker", () => {
  // 全站选模型都是同一套 ModelPicker（推荐 / 最近调用 / 收藏 / 搜索 / 按服务商筛选），
  // 面板之前用普通下拉，几十个对话模型只能一行行翻，也没有收藏。
  assert.match(component, /import ModelPicker from "@\/components\/ModelPicker"/);
  assert.match(component, /<ModelPicker[\s\S]*?capability="chat"/);
  assert.match(component, /models=\{runtime\?\.models \|\| \[\]\}/);
  assert.match(component, /defaultModelId=\{runtime\?\.settings\.agentModelId\}/);
  assert.match(component, /dialogPortalZIndex=\{CANVAS_Z_INDEX\.modelDialog\}/);
  assert.doesNotMatch(component, /<SelectMenu/);
  // 生成中不给换模型：ModelPicker 没有 disabled，用 inert 把整块挡住。
  assert.match(component, /canvas-agent-dock-model-wrap\$\{busy \? " is-busy" : ""\}`\} inert=\{busy \? true : undefined\}/);
  assert.match(styles, /\.canvas-agent-dock-model \.model-picker-trigger\{height:30px/);
});

test("the dock composer is the same @ reference editor as the rest of the app", () => {
  // 全项目输入框都是 ReferenceMentionEditor，面板不能自己再留一个 textarea。
  assert.match(component, /import ReferenceMentionEditor from "@\/components\/ReferenceMentionEditor";/);
  assert.match(component, /<ReferenceMentionEditor[\s\S]*?references=\{mentionOptions\}/);
  assert.doesNotMatch(component, /<textarea/);
  assert.match(component, /const mentionOptions = useMemo<ReferenceMentionOption\[\]>/);
  assert.match(component, /transformPastedText=\{\(value\) => replaceNaturalReferenceLabels\(value, mentionOptions\)\.value\}/);
  // Enter 发送 / Shift+Enter 换行，以及 / 技能菜单的回车选中都必须保留。
  assert.match(component, /if \(shouldSubmitCanvasAgentDockEnter\(event\.nativeEvent\)\)/);
  // 生成中回车不能既不发也不说：先提示怎么停。
  assert.ok(component.includes('if (busy) notify("Agent 正在生成，按 Esc 可以停止当前回答");'));
  assert.match(component, /else void send\(\);/);
  // 高度还是自适应到上限后才在内部滚动。
  assert.match(styles, /\.canvas-agent-dock \.canvas-agent-dock-mention-editor \.reference-mention-editor-content\{[^}]*min-height:56px;max-height:190px;/);
  assert.match(styles, /\.canvas-agent-dock \.canvas-agent-dock-mention-editor \.reference-mention-editor-content\{[^}]*overflow-y:auto/);
  // 面板贴在屏幕底部，@ 菜单只能向上展开。
  assert.match(component, /menuClassName="canvas-mention-menu canvas-agent-dock-mention-menu"/);
  assert.match(styles, /\.canvas-agent-dock-composer \.canvas-mention-menu\{left:0;right:0;width:auto/);
  assert.match(styles, /\.canvas-mention-menu\{[^}]*bottom:calc\(100% \+ 7px\)/);
});

test("dock chips carry the @ number and can be dragged into order", () => {
  // 编号必须就是 @编号：芯片和引用列表共用一份顺序，拖动改的是同一份。
  assert.match(component, /const orderedReferences = useMemo\([\s\S]*?orderByReferenceIds\(references, chipOrder, referenceOrderKey\)/);
  assert.match(component, /const chipMentionIndexes = useMemo\(/);
  assert.match(component, /const mentionIndex = chipMentionIndexes\.get\(chip\.id\);/);
  assert.match(component, /className="canvas-agent-dock-chip-index"/);
  assert.match(component, /function reorderReferenceIds\(/);
  // 画布 stage 会吃掉原生 HTML5 拖拽（缩略图还带 -webkit-user-drag:none），所以芯片改用指针事件拖；
  // 只有面板里的图片允许用原生 draggable 拖出去落到画布。
  const chipOpening = component.slice(
    component.indexOf("className={`canvas-agent-dock-chip"),
    component.indexOf("onPointerDown={(event) => beginChipDrag"),
  );
  assert.doesNotMatch(chipOpening, /draggable/);
  assert.match(component, /data-chip-id=\{chip\.id\}/);
  assert.match(component, /onPointerDown=\{\(event\) => beginChipDrag\(event, chip\.id\)\}/);
  assert.match(component, /onPointerMove=\{\(event\) => trackChipDrag\(event, chip\.id\)\}/);
  assert.match(component, /event\.currentTarget\.setPointerCapture\(event\.pointerId\);/);
  assert.match(component, /const moveChip = useCallback\(/);
  assert.match(component, /reorderReferenceIds\(order, order\.indexOf\(draggedId\), order\.indexOf\(targetId\)\)/);
  assert.match(component, /const targetId = chipIdUnderPoint\(contextRef\.current, chipId, event\.clientX, event\.clientY\);/);
  // 落点用命中判定：指针压在哪枚芯片上就换到哪枚的位置，折行时也准。
  assert.match(component, /function chipIdUnderPoint\(container: HTMLElement \| null, draggedId: string, clientX: number, clientY: number\)/);
  assert.match(component, /if \(clientX >= rect\.left && clientX <= rect\.right && clientY >= rect\.top && clientY <= rect\.bottom\) return id;/);
  // 拖完浏览器补的 click 不能把视口带跑。
  assert.match(component, /chipClickBlockedRef\.current/);
  assert.match(component, /className=\{`canvas-agent-dock-chip\$\{dragChipId === chip\.id \? " dragging" : ""\}`\}/);
  // 拖动只改面板里的顺序，不能反过来改画布选中顺序（选中顺序由画布 useMemo 决定）。
  assert.doesNotMatch(component, /setSelectedIds|onReorderSelection/);
  assert.match(styles, /\.canvas-agent-dock-chip\.dragging\{/);
  // 触摸拖动不能被滚动抢走手势。
  assert.match(styles, /\.canvas-agent-dock-chip\{cursor:grab;touch-action:none\}/);
  // 芯片按等宽列排满整行，标签自己吃掉列里剩下的宽度，不再留半行的空白。
  assert.match(styles, /\.canvas-agent-dock-context\{display:grid;grid-template-columns:repeat\(auto-fill,minmax\(136px,1fr\)\)/);
  assert.match(styles, /\.canvas-agent-dock-chip span\{flex:1;min-width:0;/);
  // 芯片折行后能滚，但不要把滚动条露出来（和主界面 .canvas-input-semantics 一个做法）。
  assert.match(styles, /\.canvas-agent-dock-context\{[^}]*scrollbar-width:none\}/);
  assert.match(styles, /\.canvas-agent-dock-context::-webkit-scrollbar\{display:none\}/);
  assert.match(styles, /\.canvas-agent-dock-chip-index\{/);
});

test("dock @ mentions resolve against the ordered references before sending", () => {
  // @1 只是面板里的编号，发给模型前要还原成它指向的那张图，否则模型对不上。
  assert.match(component, /function resolveReferenceMentions\(text: string, references: readonly CanvasAgentDockReference\[\]\)/);
  assert.match(component, /invalidReferenceMentionNumbers\(text, mentionReferences\)/);
  assert.match(component, /const mentionText = resolveReferenceMentions\(promptText, turnNodeReferences\);/);
  assert.match(component, /onApplyImages\(images, \{ prompt: mentionText, model: response\.model, runContext \}\);/);
});

test("both sides of the conversation can copy their text", () => {
  // 用户常要把自己刚写的那句提示词拿去别处复用，所以自己的消息也要能复制。
  assert.match(component, /const copyMessage = useCallback\(/);
  assert.match(component, /message\.role === "user" \? \(\s*<>\s*<button type="button" disabled=\{busy\} onClick=\{\(\) => beginEditMessage\(message\)\}>/);
  assert.match(component, /message\.role === "assistant" && !message\.error \? \([\s\S]{0,400}?copyMessage\(message\.content\)/);
  // 放在气泡左侧，避免在自己的消息里被挤成第二行。
  assert.match(styles, /\.canvas-agent-dock-message\.user>\.canvas-agent-dock-message-tools\{position:absolute;right:100%;bottom:2px;margin-right:5px/);
  assert.match(styles, /\.canvas-agent-dock-message\.user\{position:relative;align-self:flex-end;max-width:calc\(100% - 128px\)/);
  // 绝对定位 + right:100% 会把宽度塌成 min-content，按钮文字被挤成竖排，必须钉住宽度。
  assert.match(styles, /\.canvas-agent-dock-message\.user>\.canvas-agent-dock-message-tools\{[^}]*width:max-content\}/);
  // 带图片的消息按钮更多，左侧空隙不够，回到气泡内部右对齐。
  assert.match(component, /message\.role === "user" && \(message\.images\?\.length \|\| message\.pastedReferences\?\.length\) \? "has-media"/);
  assert.match(styles, /\.canvas-agent-dock-message\.user\.has-media>\.canvas-agent-dock-message-tools\{position:static/);
});

test("the dock reply offers the same select-text toolbar as the node text viewer", () => {
  // 节点文本里已经有选段工具栏，面板里的回复直接复用同一套按钮和样式。
  assert.match(component, /onMouseUp=\{updateSelection\}/);
  assert.match(component, /canvas-text-selection-toolbar canvas-agent-dock-selection-toolbar \$\{selection\.placement\}/);
  assert.match(component, /复制选段/);
  assert.match(component, /创建 Agent 节点/);
  assert.match(component, /转图片/);
  assert.match(component, /转视频/);
  // 工具栏不能被 portal 出去：画布用 DOM 祖先判断 UI 覆盖层，否则会把这一按
  // 当成平移起手（setPointerCapture），按钮永远收不到 click。
  assert.doesNotMatch(component, /createPortal/);
  assert.match(component, /log\?\.closest\("\.canvas-agent-dock"\)/);
  assert.match(styles, /\.canvas-agent-dock>\.canvas-agent-dock-selection-toolbar\{position:absolute\}/);
  assert.match(styles, /\.canvas-text-selection-toolbar\{position:fixed/);
  // 画布把 user-select 关了，面板里的回复必须重新打开才选得中。
  assert.match(styles, /\.canvas-agent-dock-message\{user-select:text;-webkit-user-select:text\}/);
  assert.match(canvas, /onCreateAgentNode=\{applyAgentDockAgentNode\}/);
  assert.match(canvas, /onUseAsImagePrompt=\{applyAgentDockImageBranch\}/);
  assert.match(canvas, /onUseAsVideoPrompt=\{applyAgentDockVideoBranch\}/);
});

test("dock select-text actions fall back to the viewport centre without a selection", () => {
  // 没选中节点时不能连线，节点落在视口中心，anchor 必须可空。
  assert.match(canvas, /\(anchor: CanvasNode \| null, value: string\) => \{\s*if \(anchor && anchor\.type !== "prompt"\) return;/);
  assert.match(canvas, /canvasAgentDockPromptAnchor\(selectedSingle, selectedNodes\)/);
  assert.match(canvas, /return anchor\s*\?\s*addEdge\(withNode, anchor\.id, nextImageNode\.id/);
});

test("dock select-text actions do not silently no-op when a media node is selected", () => {
  const media = { type: "media" };
  const prompt = { type: "prompt" };
  assert.equal(agentDock.canvasAgentDockPromptAnchor(media, [media]), null);
  assert.equal(agentDock.canvasAgentDockPromptAnchor(null, [media, prompt]), prompt);
  assert.equal(agentDock.canvasAgentDockPromptAnchor(media, [media, prompt]), prompt);
});

test("the dock header counts the tasks of the selected nodes", () => {
  // 头部曾经拿整张画布的任务数当“你的任务”：选中的节点明明是好的，也会显示“3 个失败”。
  assert.match(context, /status\?: CanvasGenerationStatus;/);
  assert.match(canvas, /\.\.\.\(node\.data\.status \? \{ status: node\.data\.status \} : \{\}\),/);
  assert.match(canvas, /selectedTotal=\{agentDockContext\.nodeIds\.length\}/);
  assert.match(component, /function countSelectedTaskStatus\(chips: readonly CanvasAgentDockChip\[\]\)/);
  assert.match(component, /const selectedTaskText = useMemo\(\(\) => taskStatusText\(countSelectedTaskStatus\(orderedChips\)\), \[orderedChips\]\);/);
  assert.match(component, /已选中 \$\{selectedNodeTotal\} 个节点/);
  assert.match(component, /const selectedNodeTotal = selectedTotal \?\? chips\.length;/);
  // 选中里没有任务时才提整张画布，而且必须写明是“画布上”，不能混进选中数字里。
  assert.match(component, /\{!selectedTaskText && canvasTaskLinks\.length \? \(/);
  assert.match(component, /canvasTaskLinks\.map\(\(link, index\) => \(/);
  assert.doesNotMatch(component, /status\.failed > 0 \? ` · \$\{status\.failed\} 个失败`/);
});

test("the dock tells the user when the selection is larger than the reference limit", () => {
  // 引用有上限，超出的节点不会发给模型，面板必须说出来。
  assert.match(canvas, /agentDockContext\.nodeIds\.slice\(0, CANVAS_AGENT_DOCK_MAX_REFERENCES\)/);
  assert.match(canvas, /\.slice\(0, CANVAS_AGENT_DOCK_MAX_REFERENCES\),\s*\n\s*\[agentDockContext\.nodeIds, document\],/);
  assert.doesNotMatch(canvas, /agentDockContext[\s\S]{0,60}?\.slice\(0, 8\)/);
  // @ 编号和真正发出去的引用共用一份夹过上限的列表。
  assert.match(component, /orderByReferenceIds\(references, chipOrder, referenceOrderKey\) : references\)\.slice\(\s*\n\s*0,\s*\n\s*CANVAS_AGENT_DOCK_MAX_REFERENCES,/);
  assert.match(component, /引用最多带 \$\{CANVAS_AGENT_DOCK_MAX_REFERENCES\} 个/);
});

test("a failed agent turn explains itself and can be retried", () => {
  // 原文（Failed to fetch / 401 / 超时…）对用户没有可操作性。
  assert.match(component, /function describeAgentError\(message: string, online: boolean\)/);
  assert.match(component, /网络已断开，连上后重试这一句。/);
  assert.match(component, /模型密钥无效或没配置，去设置里检查模型连接。/);
  assert.match(component, /模型服务暂时不可用/);
  assert.match(component, /const friendly = describeAgentError\(message, typeof navigator === "undefined" \? true : navigator\.onLine\);/);
  assert.match(component, /notify\(friendly, "error"\);/);
  // 重试要用用户原话，不用重新打字；刷新后也要还在。
  assert.match(component, /const lastUserTextRef = useRef\(""\);/);
  assert.match(component, /lastUserTextRef\.current = promptText;/);
  assert.match(component, /retryText: lastUserTextRef\.current,/);
  assert.match(component, /message\.error && message\.retryText \? \([\s\S]*?retry: true/);
  assert.match(component, /\.\.\.\(message\.retryText \? \{ retryText: String\(message\.retryText\) \} : \{\}\),/);
});

test("the dock stops announcing every streamed token to screen readers", () => {
  assert.match(component, /aria-live=\{busy \? "off" : "polite"\}/);
  assert.match(component, /role="log"/);
});

test("the dock keeps a long conversation readable", () => {
  // 之前每次 messages/streamText 变化都无条件跳到底部：上滑看历史会被拽回去。
  assert.match(component, /const trackLogScroll = useCallback\(\(\) => \{/);
  assert.match(component, /stickToBottomRef\.current = next;/);
  assert.match(component, /if \(node && stickToBottomRef\.current\) node\.scrollTop = node\.scrollHeight;/);
  assert.match(component, /onScroll=\{trackLogScroll\}/);
  assert.match(component, /className="canvas-agent-dock-jump"/);
  assert.match(component, /onClick=\{jumpToBottom\} aria-label="回到最新消息"/);
  assert.match(styles, /\.canvas-agent-dock-log\{flex:1;min-height:0;overflow:auto;/);
  // sticky 而不是 absolute：滚动容器里的 absolute 会跟着内容一起滚走。
  assert.match(styles, /\.canvas-agent-dock-jump\{position:sticky;bottom:4px;align-self:flex-end/);
  // 几千字的回复默认折叠，展开按钮给全文入口；折叠不动真实内容。
  assert.match(component, /const MESSAGE_COLLAPSE_CHARS = 900;/);
  assert.match(component, /const collapsedMessages = useMemo\(\(\) => \{/);
  assert.match(component, /collapsedMessages\.has\(message\.id\) \? messagePreview\(message\.content\) : message\.content/);
  assert.match(component, /function messagePreview\(content: string\)/);
  assert.match(component, /展开全文（\$\{message\.content\.length\.toLocaleString\(\)\} 字）/);
  assert.match(styles, /\.canvas-agent-dock-more\{justify-self:start/);
});

test("a turn can be re-run, continued or stopped from the keyboard", () => {
  // 答偏了只能重新打字太笨，所以给重新生成；停止时已经流回来的半截要留下才能续写。
  assert.match(component, /const regenerate = useCallback\(/);
  assert.match(component, /void send\(messages\[cursor\]\.content, \{\s*fromMessageId: messages\[cursor\]\.id,\s*references: messages\[cursor\]\.canvasReferences/);
  assert.match(component, /const base = fromMessageId/);
  assert.match(component, /retry\?: boolean/);
  assert.match(component, /const partial = streamTextRef\.current\.trim\(\);/);
  assert.match(component, /已经流回来的那半截是继续写的上下文/);
  assert.match(component, /message\.interrupted && message\.id === lastAssistantId/);
  assert.match(component, /onClick=\{\(\) => void send\("继续"\)\}/);
  // Markdown 渲染后一段消息会有多个块，所以「已停止」是元素而不是 p::after。
  assert.ok(component.includes('<span className="canvas-agent-dock-stopped">（已停止）</span>'));
  assert.match(styles, /\.canvas-agent-dock-stopped\{color:var\(--muted\)/);
  // 停止也要能用键盘：Esc。
  assert.match(component, /if \(event\.key === "Escape" && busy\) \{/);
  assert.match(component, /生成中按 Esc 停止/);
  // 新建对话会清掉整段记录，先问一句。
  assert.match(component, /!window\.confirm\("清空当前对话？画布内容不受影响。"\)/);
  // 历史消息里的 @1 落成名字，回看不歧义。
  assert.match(component, /function labelReferenceMentions\(text: string, references: readonly CanvasAgentDockReference\[\]\)/);
  assert.match(component, /content: labelReferenceMentions\(promptText, turnNodeReferences\),/);
  // 上下文条数上限要对用户可见，而不是只写给模型。
  assert.match(component, /节点信息最多带 \$\{CANVAS_AGENT_DOCK_CONTEXT_MAX_NODES\} 个/);
});
test("the dock keeps reporting a run and previews its images", () => {
  // 收起面板不等于停：rail 和工具栏都要显示「生成中」。
  assert.match(component, /canvas-agent-dock-rail\$\{busy \? " is-busy" : ""\}/);
  // 收起后的悬浮入口不再重复写「Agent」：球自己就是标识，有动静才展开成带字的胶囊。
  assert.match(component, /<AgentOrb state=\{dockOrbState\} size=\{30\} label="" \/>/);
  assert.match(component, /!busy && !status\.failed && !unreadReply \? " is-quiet" : ""/);
  assert.match(component, /busy \|\| status\.failed \|\| unreadReply \? <em>\{busy \? "生成中" : status\.failed \? `\$\{status\.failed\} 个失败` : "有新回答"\}<\/em> : null/);
  assert.match(component, /onBusyChange\?\.\(busy\);/);
  assert.match(canvas, /onBusyChange=\{setAgentDockBusy\}/);
  assert.match(canvas, /const \[agentDockBusy, setAgentDockBusy\] = useState\(false\)/);
  assert.match(workspaceHeader, /canvas-agent-button \$\{agentDockOpen \? "active" : ""\}\$\{agentDockBusy \? " is-busy" : ""\}/);
  assert.match(styles, /\.canvas-agent-button\.is-busy i\{animation:canvas-pulse/);
  // 收起后的入口改用光球报忙：旧的字形脉冲规则不能顺手扫到球体内部的 span。
  assert.doesNotMatch(styles, /\.canvas-agent-dock-rail\.is-busy span/);
  // 画布上几条「任意后代 span」的规则要收紧到直接子元素，否则会把球体内部压成方块。
  assert.match(styles, /\.canvas-selection-toolbar>span\{width:1px/);
  assert.match(styles, /\.canvas-node \.canvas-node-kicker>span,/);
  assert.match(styles, /\.canvas-node\.status-running \.canvas-node-kicker>span,/);
  // 停止留下的半截要能撑过刷新，否则「继续」和「（已停止）」都会丢。
  assert.ok(component.includes("...(message.interrupted ? { interrupted: true } : {}),"));
  // Agent 返回的图点开用画布同一套预览器（挂在画布层，和节点预览是同一个），面板不自己再造一个。
  assert.match(component, /className="canvas-agent-dock-media-item"/);
  assert.match(component, /onClick=\{\(\) => onPreviewImages\(message\.images \|\| \[\], index\)\}/);
  assert.match(component, /onPreviewImages: \(images: Array<\{ url: string; revisedPrompt\?: string \}>, index: number\) => void;/);
  assert.doesNotMatch(component, /MediaViewer/);
  assert.match(canvas, /onPreviewImages=\{\(images, index\) => setAgentDockPreview\(\{ images, index \}\)\}/);
  assert.match(canvas, /const \[agentDockPreview, setAgentDockPreview\] = useState<\{/);
  assert.match(styles, /\.canvas-agent-dock-media-item\{position:relative;display:block;width:100%;/);
  // 生成中按回车不再无声无息。
  assert.ok(component.includes('if (busy) notify("Agent 正在生成，按 Esc 可以停止当前回答");'));
});

test("image tools support ordered prompt batches while preserving single-prompt compatibility", () => {
  assert.match(component, /batchPrompt/);
  assert.match(component, /canvas-agent-dock-batch-items/);
  assert.match(component, /已完成/);
  assert.match(component, /batchItems\.filter\(\(item\) => item\.status === "failed"\)/);
  assert.match(canvas, /image\.batchPrompt \|\| meta\.prompt/);
  assert.match(canvas, /batchTotal: image\.batchTotal/);
  assert.match(styles, /\.canvas-agent-dock-batch-summary\{/);
});

test("replies render as markdown and a long run streams in one frame", () => {
  // 回复里的标题、粗体、列表、代码块要按结构显示，而不是把 ## 和 ** 原样摊开。
  assert.match(component, /<AgentMarkdown/);
  assert.match(component, /onCopyCode=\{copyMessage\}/);
  assert.match(markdown, /export function parseAgentMarkdown\(value: string\)/);
  assert.ok(markdown.includes("className=\"canvas-agent-dock-code\""));
  assert.match(markdown, /onClick=\{\(\) => onCopyCode\(block\.code\)\}/);
  // 只渲染 React 元素，绝不注入 HTML；模型给的链接也只放行安全协议。
  assert.ok(!markdown.includes("dangerouslySetInnerHTML"));
  assert.match(markdown, /const SAFE_LINK_PATTERN = \/\^\(\?:https\?:/);
  assert.match(styles, /\.canvas-agent-dock-code pre\{margin:0;padding:8px 9px\}/);
  // 用户自己打的那句照原样显示，不做 Markdown 解释（渲染层可以是纯 <p>，也可以是透传文本的 SkillInlineText）。
  assert.match(component, /\) : \(\r?\n\s+(?:<p>\{message\.content\}<\/p>|<SkillInlineText text=\{message\.content\} \/>)/);
  // 流式文本按帧合并，长回复不再一个 token 一次重排；收尾时把挂起的帧取消。
  assert.match(component, /streamFrameRef\.current = window\.requestAnimationFrame/);
  assert.match(component, /window\.cancelAnimationFrame\(streamFrameRef\.current\)/);
  // 自己那条提问可以改完再问一次：发送时从那一轮重新开始。
  assert.match(component, /const beginEditMessage = useCallback\(/);
  assert.match(component, /const cancelEditMessage = useCallback\(\(\) => \{/);
  assert.ok(component.includes("setInput(inputBeforeEditRef.current);"));
  assert.match(component, /const sourceMessageId = options\.fromMessageId \?\? editingMessageId \?\? undefined/);
  assert.ok(component.includes("正在编辑这条提问 · 发送后会替换它之后的回答"));
  assert.match(styles, /\.canvas-agent-dock-editing\{display:flex;align-items:center/);
});

test("the dock header drills from the canvas task counts to the real nodes", () => {
  // 画布上的「进行中 / 失败」不只是数字：点一下就把选中和视口拉过去。
  assert.match(context, /activeIds: string\[\];/);
  assert.match(context, /failedIds: string\[\];/);
  assert.match(context, /status\.activeIds\.push\(node\.id\);/);
  assert.match(context, /status\.failedIds\.push\(node\.id\);/);
  assert.match(component, /className="canvas-agent-dock-head-task"/);
  assert.match(component, /onClick=\{\(\) => onFocusNodes\(link\.ids\)\}/);
  assert.match(styles, /\.canvas-agent-dock-head-task\{/);
  // 「排查失败」先把失败的节点选中，模型才拿得到失败原因。
  assert.match(component, /label: status\.failedIds\.length \? `排查失败（\$\{status\.failedIds\.length\}）` : "排查失败"/);
  assert.match(component, /if \(action\.ids\.length\) onFocusNodes\(action\.ids\);/);
  // 落到画布上的结果回传节点 id，消息按钮变成定位入口。
  assert.match(canvas, /return nodes\.map\(\(node\) => node\.id\);/);
  assert.match(canvas, /return \[node\.id\];/);
  assert.match(component, /imageNodeIds: appliedIds/);
  assert.match(component, /onClick=\{\(\) => onFocusNodes\(message\.imageNodeIds \|\| \[\]\)\}/);
  assert.match(component, /onClick=\{\(\) => onFocusNodes\(message\.textNodeId \? \[message\.textNodeId\] : \[\]\)\}/);
  // 刷新后这些定位入口要还在：节点 id 跟着会话一起存。
  assert.match(component, /imageNodeIds: message\.imageNodeIds\.map\(\(id\) => String\(id \|\| ""\)\)\.filter\(Boolean\)/);
  assert.match(component, /\.\.\.\(message\.textNodeId \? \{ textNodeId: String\(message\.textNodeId\) \} : \{\}\),/);
});

test("an agent image can be dragged out of the dock and dropped where the pointer is", () => {
  // 面板里的图可以直接拖到画布上落点：和拖入文件、拖入资产是同一种手感。
  assert.match(context, /export const CANVAS_AGENT_DOCK_IMAGE_DRAG_TYPE = "application\/x-sanmao-agent-image";/);
  assert.match(component, /event\.dataTransfer\.setData\(\s*CANVAS_AGENT_DOCK_IMAGE_DRAG_TYPE,/);
  assert.match(component, /draggable/);
  assert.match(canvas, /const dropAgentDockImage = useCallback\(/);
  assert.match(canvas, /dropAgentDockImage\(\s*event\.dataTransfer\.getData\(CANVAS_AGENT_DOCK_IMAGE_DRAG_TYPE\),\s*screenToWorld\(event\.clientX, event\.clientY\),\s*\);/);
  assert.match(canvas, /event\.dataTransfer\.types\.includes\(CANVAS_AGENT_DOCK_IMAGE_DRAG_TYPE\)/);
  // 拖回面板自己身上不算落点。
  assert.match(canvas, /closest\("\.canvas-agent-dock"\),/);
  assert.ok(canvas.includes("松开以把这张图放到画布上"));
  assert.ok(canvas.includes("已把这张图放到画布上"));
});

test("agent results land in free space instead of on top of existing nodes", async (t) => {
  const h = await writebackFixture(t);
  const first = h.model.createMedia('image', '/first.png', 'first', { x: 10, y: 20 });
  h.core.replace({ ...h.core.document(), nodes: [first] });
  const scope = h.bindings.captureProjectTask();
  const draft = h.model.createMedia('image', '/second.png', 'second', { x: 10, y: 20 });
  const point = scope.placeNode({ x: 10, y: 20 }, draft);
  const second = { ...draft, ...point };
  const third = { ...h.model.createMedia('image', '/third.png', 'third', point) };
  const thirdPoint = scope.placeNode(point, third, [second]);
  const overlaps = (a, b) => {
    const as = h.model.nodeSize(a), bs = h.model.nodeSize(b);
    return a.x < b.x + bs.w && a.x + as.w > b.x && a.y < b.y + bs.h && a.y + as.h > b.y;
  };
  assert.equal(overlaps(first, second), false);
  assert.equal(overlaps(second, { ...third, ...thirdPoint }), false);
});

test("the collapsed rail reports the failed nodes on the canvas", () => {
  // 收起后只剩一枚 rail：画布上有失败时它要看得出来，否则用户以为一切正常。
  assert.match(component, /\$\{!busy && status\.failed \? " is-failed" : ""\}/);
  assert.match(component, /画布上有 \$\{status\.failed\} 个失败节点，点开面板定位/);
  assert.match(styles, /\.canvas-agent-dock-rail\.is-failed\{[^}]*var\(--danger\)/);
});

test("the canvas hands a selection to the dock with one click", () => {
  // 画布一侧的入口：选中节点后直接开面板并聚焦输入框，选中内容自动成为上下文。
  assert.match(canvas, /const askAgentAboutSelection = useCallback\(\(\) => \{/);
  assert.ok(canvas.includes('notify("先在画布上选中要对 Agent 说的节点", "error")'));
  assert.match(canvas, /applyAgentDockOpen\(true\);\s*\r?\n    setAgentDockFocusSignal\(\(value\) => value \+ 1\);/);
  // 单节点快捷工具栏和多选工具条都接这个入口。
  assert.match(menuActions, /id: "ask-agent"/);
  assert.match(menuActions, /icon: "agent"/);
  assert.match(actionIcon, /case "agent":/);
  assert.ok(selectionToolbar.includes('title="打开 Agent 助手，用这些选中节点作为上下文"'));
  // 信号传给面板：展开后光标落在输入框里，不用再点一次。
  assert.match(canvas, /focusSignal=\{agentDockFocusSignal\}/);
  assert.match(component, /focusSignal\?: number;/);
  assert.match(component, /if \(!open \|\| !focusSignal\) return;\s*\r?\n    focusEditorEnd\(\);/);
});

test("the blank canvas and the keyboard can hand the whole canvas to the dock", () => {
  // 右键空白处没有可选的节点，不能沿用“先选中”的入口：整张画布就是上下文。
  assert.match(canvas, /const askAgentAboutCanvas = useCallback\(\(\) => \{\s*\r?\n    applyAgentDockOpen\(true\);/);
  assert.doesNotMatch(canvas, /const askAgentAboutCanvas = useCallback\(\(\) => \{[\s\S]{0,200}?notify\(/);
  assert.ok(toolsMenuSource.includes("canvas-menu-item canvas-menu-item-agent"));
  // 「画布操作」菜单是紧凑列表：不加描述行，也不多加分隔线。
  const toolsStart = toolsMenuSource.indexOf('className="canvas-tools-context-menu"');
  const toolsMenu = toolsMenuSource.slice(toolsStart, toolsMenuSource.indexOf("</CanvasContextMenuFrame>", toolsStart));
  assert.ok(toolsMenu.includes("<b>问 Agent</b>"));
  assert.ok(toolsMenu.includes("Ctrl/Cmd + K"));
  // 菜单项和快捷键共用这条入口：从哪进去，面板的状态都一样。
  assert.match(canvas, /\} else if \(!event\.repeat && modifier && key === "k"\) \{\s*\r?\n[\s\S]{0,160}?askAgentAboutCanvas\(\);/);
  assert.match(panels, /keys: \["Ctrl", "K"\]/);
  assert.match(canvas, /aria-keyshortcuts="Control\+K"/);
});

test("quick questions about the selection are only offered when there is a selection", () => {
  // 没选中节点时问“总结选中”，模型只能回一句“看不到选中对象”，所以先置灰。
  assert.match(component, /const needsSelection = selectedNodeTotal === 0;/);
  assert.match(component, /disabled: needsSelection/);
  assert.match(component, /disabled=\{busy \|\| action\.disabled\}/);
  assert.match(component, /title=\{action\.title\}/);
  // 空选中区要说清“没有选中时 Agent 读整张画布”。
  assert.ok(component.includes("没有选中时，Agent 读整张画布的概况。"));
});
test("a reply that lands while the dock is collapsed lights up the rail", () => {
  // 收起面板不等于看不到结果：这一轮跑完要在 rail 上留个提示。
  assert.match(component, /const \[unreadReply, setUnreadReply\] = useState\(false\)/);
  assert.match(component, /\$\{!busy && !status\.failed && unreadReply \? " is-unread" : ""\}/);
  assert.match(component, /if \(!openRef\.current\) setUnreadReply\(true\);/);
  assert.match(component, /openRef\.current = open;/);
  assert.ok(component.includes("Agent 答完了，点开面板看新回答"));
  assert.ok(component.includes("Agent 有新回答，展开面板查看"));
  assert.ok(component.includes("画布上有 ${status.failed} 个失败节点，展开面板定位"));
  assert.match(styles, /\.canvas-agent-dock-rail\.is-unread\{/);
});

test("the dock names the web modes the way the rest of the app does", async () => {
  // 同一件事在主对话页、节点参数面板和面板里必须是同一个说法。
  assert.ok(component.includes('off: "关闭联网"'));
  assert.ok(component.includes('auto: "智能联网"'));
  assert.ok(component.includes('always: "始终联网"'));
  assert.doesNotMatch(component, /按需联网|总是联网|不联网/);
  // 这枚按钮是循环切换：提示要写清当前状态，并预告下一档。
  assert.match(component, /const WEB_MODE_ORDER: AgentWebMode\[\] = \["off", "auto", "always"\];/);
  assert.ok(component.includes("title={`${WEB_MODE_HINTS[webMode]}；点击切换到「${WEB_MODE_LABELS[nextWebMode]}」`}"));
  assert.ok(component.includes("aria-label={`联网模式：${WEB_MODE_LABELS[webMode]}`}"));
  assert.match(styles, /\.canvas-agent-dock-web\.always:not\(:disabled\)\{/);
  const params = await readFile(new URL("../components/CreationParameterEditor.tsx", import.meta.url), "utf8");
  assert.ok(params.includes('label: "智能联网"'));
});

test("focusing a node keeps it clear of the open agent panel", () => {
  // 面板是右侧浮层：定位节点、落下结果、适应视图都要按面板左边那块可见区域取景，否则有半边藏在面板后面。
  assert.match(menuLayout, /export function canvasRightOverlayInset\(stage: HTMLElement \| null\) \{/);
  assert.ok(menuLayout.includes('window.document.querySelector(".canvas-agent-dock")'));
  // 默认值就是面板当前占位：所有取景入口都自动让位，不会漏掉哪一处。
  assert.ok(canvas.includes("(ids?: string[], rightInset = canvasRightOverlayInset(stageRef.current)) => {"));
  assert.match(viewport, /export function canvasFitCamera\(/);
  assert.match(viewport, /if \(!bounds\.length\) \{[\s\S]*?zoom: 1/);
  assert.doesNotMatch(canvas, /agentDockRightInset/);
  // 窄屏下面板是横在底部的一条，它没占右半边时不该让位。
  assert.match(menuLayout, /if \(rect\.width <= 0 \|\| rect\.left <= stageRect\.left \+ stageRect\.width \/ 2\) return 0;/);
});

test("canvas overlays step aside for the open agent panel", () => {
  // 节点工具栏和参数面板同样是右侧浮层：面板打开时要贴到面板左边，别被压在面板下面。
  assert.match(menuLayout, /export function canvasVisibleStageWidth\(stage: HTMLElement \| null\) \{/);
  assert.match(menuLayout, /const inset = Math\.min\(canvasRightOverlayInset\(stage\), Math\.max\(0, width - 240\)\);/);
  assert.ok(quickToolbar.includes("const placementStage = { ...stageSize, width: canvasVisibleStageWidth(stage) };"));
  assert.match(quickToolbar, /placeCanvasGroupToolbar\(anchor, placementStage, overlay, 10\)/);
  assert.match(quickToolbar, /placeCanvasNodeToolbar\(anchor, placementStage, overlay, 10\)/);
  assert.match(canvas, /const visibleStage = \{ width: canvasVisibleStageWidth\(stage\), height: stageHeight \};/);
});

test("storing a reply as a node brings it into view", async (t) => {
  const h = await writebackFixture(t);
  const apply = canvasCallback('applyAgentDockText', h.bindings);
  const ids = await apply('reply', { prompt: 'prompt', runContext: { canvasId: 'a', creativeProjectId: 'creative_a', runId: 'run-1' } });
  assert.deepEqual(h.focused, [ids]);
  assert.equal(h.core.document().nodes[0].data.text, 'reply');
  assert.equal(h.queuedCheckpoints.length, 1);
  assert.deepEqual(h.queuedCheckpoints[0].slice(0, 4), [h.creativeProjectId, 'a', 'run-1', 'text']);
  assert.deepEqual(h.queuedCheckpoints[0][4].nodes.map((node) => node.id), ids);
  assert.equal(await h.session.save(h.core.document()), true);
  await h.storage.createCanvasProject(h.project('b'), h.model.normalizeDocument(null));
  h.core.replace(h.session.open('b'));
  const backgroundIds = await apply('background reply', { prompt: 'prompt', runContext: { canvasId: 'a', creativeProjectId: 'creative_a', runId: 'run-2' } });
  await h.flushPersistence();
  assert.equal(backgroundIds.length, 1);
  assert.equal(h.core.document().nodes.length, 0);
  assert.equal(h.storage.loadCanvasDocument('a').nodes.length, 2);
  assert.equal(h.queuedCheckpoints.length, 2);
  assert.deepEqual(h.queuedCheckpoints[1].slice(0, 4), [h.creativeProjectId, 'a', 'run-2', 'text']);
  assert.equal(h.queuedCheckpoints[1][4].nodes.length, 2);
  assert.deepEqual(h.focused, [ids]);
  assert.equal(await h.storage.deleteCanvasProject('a'), true);
  const deletedIds = await apply('late reply', { prompt: 'prompt', runContext: { canvasId: 'a', creativeProjectId: 'creative_a', runId: 'run-3' } });
  assert.deepEqual(deletedIds, []);
  assert.equal(h.queuedCheckpoints.length, 2);
  assert.deepEqual(h.focused, [ids]);
});

test("Agent canvas patches checkpoint successful updates even when they add no nodes", async (t) => {
  const h = await writebackFixture(t);
  const sourceNode = h.model.createPrompt({ x: 1, y: 2 }, 'before');
  h.core.replace({ ...h.core.document(), nodes: [sourceNode] });
  assert.equal(await h.session.save(h.core.document()), true);
  await h.storage.createCanvasProject(h.project('b'), h.model.normalizeDocument(null));
  h.core.replace(h.session.open('b'));

  const apply = canvasCallback('applyAgentCanvasPatch', h.bindings);
  const result = await apply({ version: 1, operations: [{ op: 'update_node', id: sourceNode.id, patch: { x: 42 } }] }, {
    canvasId: 'a', creativeProjectId: 'creative_a', runId: 'run-patch',
  });
  await h.flushPersistence();

  assert.deepEqual(result.ids, []);
  assert.equal(h.core.document().nodes.length, 0);
  assert.equal(h.storage.loadCanvasDocument('a').nodes[0].x, 42);
  assert.equal(h.queuedCheckpoints.length, 1);
  assert.deepEqual(h.queuedCheckpoints[0].slice(0, 4), [h.creativeProjectId, 'a', 'run-patch', 'patch:update_node']);
  assert.equal(h.queuedCheckpoints[0][4].nodes[0].x, 42);

  const failed = await apply({ version: 1, operations: [{ op: 'update_node', id: 'missing-node', patch: { x: 50 } }] }, {
    canvasId: 'a', creativeProjectId: 'creative_a', runId: 'run-failed',
  });
  assert.ok(failed.error);
  assert.equal(h.queuedCheckpoints.length, 1);
});

test("delayed Agent checkpoints preserve the source canvas after switching projects", async (t) => {
  const h = await writebackFixture(t);
  const flushCheckpoints = enableAutomaticCheckpoints(h);
  const apply = canvasCallback('applyAgentDockText', h.bindings);
  const firstIds = await apply('A canvas reply', { prompt: 'prompt', runContext: {
    canvasId: 'a', creativeProjectId: h.creativeProjectId, runId: 'run-active',
  } });
  await flushCheckpoints();

  assert.equal(await h.session.save(h.core.document()), true);
  await h.storage.createCanvasProject(h.project('b'), h.model.normalizeDocument(null));
  h.core.replace(h.session.open('b'));
  const backgroundIds = await apply('A later reply', { prompt: 'prompt', runContext: {
    canvasId: 'a', creativeProjectId: h.creativeProjectId, runId: 'run-background',
  } });
  await h.flushPersistence();
  await flushCheckpoints();

  const savedProject = h.creativeProjects.readCreativeProjects().find((item) => item.id === h.creativeProjectId);
  assert.deepEqual(savedProject.versions.map((version) => version.snapshot.nodes.map((node) => node.id)), [
    firstIds,
    [...firstIds, ...backgroundIds],
  ]);
  assert.equal(savedProject.versions[1].snapshot.nodes.some((node) => node.data.text?.includes('canvas b')), false);
  assert.equal(h.core.document().nodes.length, 0);
});

test("automatic checkpoint interval batches Agent results until the cooldown expires", async (t) => {
  const h = await writebackFixture(t);
  const flushCheckpoints = enableAutomaticCheckpoints(h, 5);
  const initialProjects = h.creativeProjects.readCreativeProjects();
  const initialVersion = h.creativeProjects.appendAutomaticCreativeProjectVersion(
    initialProjects,
    h.creativeProjectId,
    {
      canvasId: 'a',
      label: 'existing checkpoint',
      createdAt: Date.now(),
      snapshot: h.model.snapshot(h.core.document()),
    },
    ['existing-task'],
  );
  assert.ok(initialVersion);
  assert.equal(await h.creativeProjects.saveCreativeProjects(initialVersion), true);

  const apply = canvasCallback('applyAgentDockText', h.bindings);
  await apply('First result', { prompt: 'first', runContext: {
    canvasId: 'a', creativeProjectId: h.creativeProjectId, runId: 'run-first',
  } });
  await apply('Second result', { prompt: 'second', runContext: {
    canvasId: 'a', creativeProjectId: h.creativeProjectId, runId: 'run-second',
  } });
  await flushCheckpoints();

  assert.equal(h.creativeProjects.readCreativeProjects()[0].versions.length, 1);
  assert.equal(h.bindings.autoCheckpointQueueRef.current.size, 1);
  const queued = [...h.bindings.autoCheckpointQueueRef.current.values()][0];
  assert.equal(queued.triggerIds.size, 2);

  const delayedProjects = h.creativeProjects.readCreativeProjects().map((project) => ({
    ...project,
    versions: project.versions?.map((version) => version.id === 'auto_existing-task'
      ? { ...version, createdAt: Date.now() - 6 * 60_000 }
      : version),
  }));
  assert.equal(await h.creativeProjects.saveCreativeProjects(delayedProjects), true);
  await flushCheckpoints();

  const savedProject = h.creativeProjects.readCreativeProjects().find((item) => item.id === h.creativeProjectId);
  assert.equal(savedProject.versions.length, 2);
  assert.equal(savedProject.versions[1].label, '自动检查点 · 2 项生成');
  assert.equal(h.bindings.autoCheckpointQueueRef.current.size, 0);
});

test("canvas Agent exposes explicit guidance when a run is waiting for user input", () => {
  assert.match(component, /assistantRunGuidance as getAssistantRunGuidance/);
  assert.match(component, /runGuidance\?\.kind === "waiting_for_input"/);
  assert.match(component, /runGuidance\.inputPrompt \|\| runGuidance\.detail/);
  assert.match(component, /补充信息后继续/);
  assert.match(styles, /canvas-agent-dock-run-guidance/);
});

test('canvas renders the next approval with a single command history and clears the card at settlement', async () => {
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const Execution = createTsRequire(process.cwd(), {
    './AgentExecutionPlanCard.module.css': { __esModule: true, default: {} },
  })('./components/AgentMessageExecution').default;
  const props = { approvalResult: '检查失败', live: false, verificationGap: 'retest', commandSteps: [
    { id: 'first', label: '检查', directory: 'fixture', executable: 'npm', args: ['test'], state: 'failed', exitCode: 1, durationMs: 80 },
  ] };
  const approval = { id: 'next', message: '修复后请复测', expiresAt: Date.now() + 60000, calls: [] };
  const pending = renderToStaticMarkup(createElement(Execution, { ...props, approval }));
  assert.match(pending, /修复后请复测/);
  assert.match(pending, /允许本次/);
  assert.match(pending, /拒绝/);
  assert.doesNotMatch(pending, /验收未通过/);
  assert.equal(pending.match(/class="agent-command-step"/g)?.length, 1);
  const finished = renderToStaticMarkup(createElement(Execution, props));
  assert.doesNotMatch(finished, /允许本次|拒绝/);
  assert.match(finished, /验收未通过/);
  assert.match(finished, /检查失败/);
  assert.equal(finished.match(/class="agent-command-step"/g)?.length, 1);
});

test('a stored canvas session restores structured approval actions and tool badges from display fields only', () => {
  const { readStoredApproval, readStoredMcpTools } = createTsRequire(process.cwd())('./lib/agent/stored-approval');
  assert.equal(readStoredApproval(null), undefined);
  assert.equal(readStoredApproval({ id: ' ', calls: [] }), undefined);
  const operations = [
    { type: 'project-terminal', command: 'node check.cjs', directory: '/demo' },
    { type: 'project-typecheck', directory: '/demo' },
    { type: 'project-command', directory: '/demo', commandId: 'test' },
    { type: 'install-package', packageId: 'demo', version: '1.0' },
    { type: 'hyperframes-render', project: 'demo', output: 'out.mp4' },
  ];
  const stored = readStoredApproval({ id: 'sample', policy: 'always', calls: [null,
    ...operations.map(operation => ({ operation: { ...operation, extra: 'private' } })),
    { operation: { type: 'project-terminal', command: 4, directory: '/demo' } },
  ] });
  assert.equal(stored.policy, 'always');
  assert.deepEqual(stored.calls.map(call => call.operation), [...operations, undefined]);
  assert.deepEqual(readStoredMcpTools([null, {}, { server: 'mock', name: 'list', readOnly: true, ok: false, extra: 'private' }]),
    [{ server: 'mock', name: 'list', readOnly: true, ok: false }]);
});

test("canvas replies name the external tools they actually used", () => {
  assert.match(component, /canvas-agent-dock-mcp/);
  assert.ok(component.includes("外部工具 · ${tool.server} · ${tool.name}"));
  assert.match(styles, /\.canvas-agent-dock-mcp span\{/);
});

test("canvas artifacts keep download and preview entry points", () => {
  // 以前画布助手把 response.files 丢了：生成的 Word / Excel / PPT 在面板里既看不见也拿不到。
  assert.match(component, /files\?: AgentGeneratedFile\[\];/);
  assert.match(component, /function readStoredFiles\(value: unknown\): AgentGeneratedFile\[\] \{/);
  assert.match(component, /const files = readStoredFiles\(response\.files\);/);
  assert.match(component, /const files = readStoredFiles\(source\.files\);/, "刷新后产物卡片要跟着会话回来");
  assert.match(component, /\.\.\.\(files\.length \? \{ files \} : \{\}\),/);
  assert.match(component, /className="canvas-agent-dock-files"/);
  assert.match(component, /formatAgentFileSize\(file\.size\)/);
  assert.match(component, /onClick=\{\(\) => openCanvasAgentDockFile\(file, notify\)\}/);
  assert.match(component, /\/api\/artifacts\/\$\{encodeURIComponent\(id\)\}\?preview=1&theme=\$\{theme\}/);
  assert.match(component, /async function downloadCanvasAgentDockFile\(file: AgentGeneratedFile\) \{/);
  assert.match(styles, /\.canvas-agent-dock-files\{/);
  assert.match(styles, /\.canvas-agent-dock-file-actions button\{/);
});

test("each remote canvas run carries an immutable context snapshot into write-back", async (t) => {
  assert.match(component, /createCanvasAgentRunContext\(\{[\s\S]*runId: progressRunId/);
  assert.match(component, /references: turnNodeReferences/);
  assert.match(component, /onApplyImages\(images, \{ prompt: mentionText, model: response\.model, runContext \}\)/);
  assert.match(canvas, /runContext\.anchorNodeId/);
  assert.match(canvas, /runContext\?\.operation === "edit" \? "edited_from" : "derived_from"/);
  assert.match(canvas, /taskId: runContext\.runId/);
  const h = await writebackFixture(t);
  const apply = canvasCallback('applyAgentCanvasPatch', h.bindings);
  await h.storage.createCanvasProject(h.project('b'), h.model.normalizeDocument(null));
  h.core.replace(h.session.open('b'));
  const reply = h.model.createPrompt({ x: 1, y: 2 }, 'original canvas reply');
  const result = await apply({ version: 1, operations: [{ op: 'add_node', node: reply }] }, { canvasId: 'a' });
  await h.flushPersistence();
  assert.deepEqual(result.ids, [reply.id]);
  assert.equal(h.core.document().nodes.length, 0);
  assert.equal(h.storage.loadCanvasDocument('a').nodes[0].id, reply.id);
  assert.deepEqual(h.focused, []);
});
