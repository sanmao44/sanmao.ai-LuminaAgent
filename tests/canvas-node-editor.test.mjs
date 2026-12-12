import assert from "node:assert/strict";
import { createElement } from "react";
import { readFile } from "node:fs/promises";
import { renderToStaticMarkup } from "react-dom/server";
import test from "node:test";
import ts from "typescript";
import { createTsRequire } from "./ts-require.mjs";

const workspace = await readFile(
  new URL("../components/canvas/CanvasWorkspace.tsx", import.meta.url),
  "utf8",
);
const editorDraftSync = createTsRequire(process.cwd())("./lib/canvas/editor-draft-sync");
const documentDiff = createTsRequire(process.cwd())("./lib/canvas/document-diff");
const localEditPrompt = createTsRequire(process.cwd())("./lib/canvas/local-edit-prompt");
const generationParams = createTsRequire(process.cwd())("./lib/canvas/generation-params");
const continuationModules = createTsRequire(process.cwd());
const continuationModel = continuationModules("./lib/canvas/model");
const continuationReuse = continuationModules("./lib/canvas/reuse");
const continuationRequest = continuationModules("./lib/canvas/image-reference-request");
const continuationOutpaint = continuationModules("./lib/canvas/outpaint-result");
const continuationPresets = continuationModules("./lib/creation/image-presets");
const continuationSettings = continuationModules("./lib/creation/settings");
const layoutOptions = createTsRequire(process.cwd())("./lib/canvas/layout-options");
const interactionTargets = createTsRequire(process.cwd())("./lib/canvas/interaction-targets");
const editorUi = createTsRequire(process.cwd(), {
  "./VideoDurationField.css": {},
  "./ModelPicker": { __esModule: true, default: () => null },
  "./EditableSuggestionField": { __esModule: true, default: () => null },
  "@/components/cangyuan/CangyuanImageModelOptions": { __esModule: true, default: () => null },
  "@/components/cangyuan/CangyuanVideoModelParameters": { __esModule: true, default: () => null },
  "./SelectMenu": {
    __esModule: true,
    default: ({ options, ariaLabel }) => createElement("div", { "aria-label": ariaLabel },
      ...options.map((option) => createElement("span", { key: String(option.value) }, option.label))),
  },
});
const CreationParameterEditor = editorUi("./components/CreationParameterEditor").default;
const defaultImageCreationSettings = createTsRequire(process.cwd())("./lib/creation/settings").defaultImageCreationSettings;
const connectionOverlay = await readFile(
  new URL("../components/canvas/CanvasConnectionOverlay.tsx", import.meta.url),
  "utf8",
);
const nodeEditor = await readFile(
  new URL("../components/canvas/CanvasNodeEditorPopover.tsx", import.meta.url),
  "utf8",
);
const maskSummary = await readFile(
  new URL("../components/canvas/CanvasMaskSummary.tsx", import.meta.url),
  "utf8",
);
const presetControl = await readFile(
  new URL("../components/canvas/CanvasImagePresetControl.tsx", import.meta.url),
  "utf8",
);
const imagePresetDomain = await readFile(
  new URL("../lib/creation/image-presets.ts", import.meta.url),
  "utf8",
);
const imagePresetNodeSupport = await readFile(
  new URL("../lib/canvas/image-presets.ts", import.meta.url),
  "utf8",
);
const upscalePanel = await readFile(
  new URL("../components/canvas/CanvasUpscaleSettingsPanel.tsx", import.meta.url),
  "utf8",
);
const nodeCard = await readFile(new URL("../components/canvas/CanvasNodeCard.tsx", import.meta.url), "utf8");
const component = `${nodeEditor}\n${workspace}\n${connectionOverlay}\n${nodeCard}\n${maskSummary}\n${presetControl}\n${imagePresetDomain}\n${imagePresetNodeSupport}\n${upscalePanel}`;
const mediaCard = await readFile(
  new URL("../components/canvas/CanvasMediaNodeCard.tsx", import.meta.url),
  "utf8",
);
const upscaleCard = await readFile(
  new URL("../components/canvas/CanvasUpscaleNodeCard.tsx", import.meta.url),
  "utf8",
);
const cardContractSource = await readFile(
  new URL("../components/canvas/CanvasNodeCardContract.ts", import.meta.url),
  "utf8",
);
const cardContractCompiled = ts.transpileModule(cardContractSource, {
  compilerOptions: {
    module: ts.ModuleKind.ESNext,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;
const cardContract = await import(
  `data:text/javascript,${encodeURIComponent(cardContractCompiled)}`,
);
const quickToolbar = await readFile(
  new URL("../components/canvas/CanvasQuickToolbar.tsx", import.meta.url),
  "utf8",
);
const selectionToolbar = await readFile(
  new URL("../components/canvas/CanvasSelectionToolbar.tsx", import.meta.url),
  "utf8",
);
const audioPlayer = await readFile(
  new URL("../components/canvas/CanvasAudioPlayer.tsx", import.meta.url),
  "utf8",
);
const audioPanel = await readFile(
  new URL("../components/canvas/CanvasAudioNodePanel.tsx", import.meta.url),
  "utf8",
);
const variantEditors = await readFile(
  new URL("../components/canvas/CanvasVariantEditors.tsx", import.meta.url),
  "utf8",
);
const referenceStrip = await readFile(
  new URL("../components/canvas/CanvasNodeReferenceStrip.tsx", import.meta.url),
  "utf8",
);
const angleCardStateSource = await readFile(
  new URL("../components/canvas/angle-card-state.ts", import.meta.url),
  "utf8",
);
const angleCardState = await import(
  `data:text/javascript,${encodeURIComponent(ts.transpileModule(angleCardStateSource, {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText)}`,
);

function createCardProps(overrides = {}) {
  const node = { id: "node-1" };
  const nodes = [node];
  const callback = () => {};
  return {
    node,
    selected: false,
    dragging: false,
    referencePickerActive: false,
    referencePickerTargetId: null,
    referencePickerHoverNodeId: null,
    referencePickerFlashNodeId: null,
    document: { nodes, edges: [], groups: [] },
    onPointerDown: callback,
    onResize: callback,
    onConnect: callback,
    onSelect: callback,
    onRemoveFromGroup: callback,
    onPreview: callback,
    onOpenVideoClip: callback,
    onOpenVideoEditor: callback,
    onOpenAngle: callback,
    onCancelAngle: callback,
    onTextPreview: callback,
    onLocalEdit: callback,
    onUseAsImagePrompt: callback,
    onRetryVariant: callback,
    onRetryFailedVariants: callback,
    onNaturalSize: callback,
    onPromptChange: callback,
    onEditorPromptChange: callback,
    onEditorParamsChange: callback,
    onVariantRequirementsChange: callback,
    runtime: null,
    editorPrompt: "",
    editorParams: undefined,
    expanded: false,
    onToggleEditor: callback,
    onGenerate: callback,
    onOneTake: callback,
    onReferenceReorder: callback,
    onReferenceRemove: callback,
    onReferenceDrop: callback,
    onAddReferenceFiles: callback,
    editorContexts: [],
    mentionCandidates: [],
    onOutputPreview: callback,
    editing: false,
    onEdit: callback,
    ...overrides,
  };
}

test("node card comparator invalidates stale Workspace callbacks", () => {
  const previous = createCardProps();
  const next = { ...previous, onPreview: () => {} };
  assert.equal(cardContract.areCanvasNodeCardPropsEqual(previous, next), false);
});

test("node card comparator ignores camera-only document replacement", () => {
  const previous = createCardProps();
  const next = {
    ...previous,
    document: { ...previous.document, camera: { x: 100, y: 40, zoom: 1.2 } },
  };
  assert.equal(cardContract.areCanvasNodeCardPropsEqual(previous, next), true);
});

test("angle card state keeps lifecycle and input labels deterministic", () => {
  assert.equal(angleCardState.canvasAngleCardStateLabel("queued", true, true), "排队中");
  assert.equal(angleCardState.canvasAngleCardStateLabel("running", true, true), "生成中");
  assert.equal(angleCardState.canvasAngleCardStateLabel("failed", false, true), "失败");
  assert.equal(angleCardState.canvasAngleCardStateLabel("idle", false, true), "已连接");
  assert.equal(angleCardState.canvasAngleCardStateLabel("idle", false, false), "待输入");
});
const edgeLayer = await readFile(
  new URL("../components/canvas/CanvasEdgeLayer.tsx", import.meta.url),
  "utf8",
);
const groupLayer = await readFile(
  new URL("../components/canvas/CanvasGroupLayer.tsx", import.meta.url),
  "utf8",
);
const parameterEditor = await readFile(
  new URL("../components/CreationParameterEditor.tsx", import.meta.url),
  "utf8",
);
const styles = (await readFile(
  new URL("../app/canvas.css", import.meta.url),
  "utf8",
)).concat("\n", await readFile(
  new URL("../app/canvas-context-menu.css", import.meta.url),
  "utf8",
), "\n", await readFile(
  new URL("../app/canvas-angle.css", import.meta.url),
  "utf8",
));
const audioPanelStyles = await readFile(
  new URL("../app/canvas-audio-panel.css", import.meta.url),
  "utf8",
);
const connectionStyles = await readFile(
  new URL("../app/canvas-connection.css", import.meta.url),
  "utf8",
);
const selectionStyles = await readFile(
  new URL("../app/canvas-selection.css", import.meta.url),
  "utf8",
);
const shadowStyles = await readFile(
  new URL("../app/shadow-tuning.css", import.meta.url),
  "utf8",
);
const localDepthVideo = await readFile(
  new URL("../lib/local-depth-video-browser.ts", import.meta.url),
  "utf8",
);

test("node editor exposes an accessible expand/collapse control", () => {
  assert.match(component, /className="canvas-node-editor-expand"/);
  assert.match(component, /title=\{promptExpanded \? "收回编辑" : "放大编辑"\}/);
  assert.match(component, /aria-label=\{promptExpanded \? "收回编辑" : "放大编辑"\}/);
  assert.match(component, /aria-expanded=\{promptExpanded\}/);
  assert.match(component, /data-prompt-expanded=\{promptExpanded \? "true" : "false"\}/);
});

test("image dock top-row tooltips stay above the prompt content", () => {
  assert.match(
    styles,
    /\.canvas-node-editor-popover\.is-image-dock \.canvas-node-editor-dock-chips\{[^}]*z-index:var\(--canvas-z-expanded-editor\)/,
  );
  assert.match(
    styles,
    /\.canvas-node-editor-popover\.is-image-dock \.canvas-node-editor-dock-chip\[data-tooltip\]::after\{[\s\S]*left:0;[\s\S]*bottom:calc\(100% \+ 8px\)[\s\S]*transform:translate\(0,4px\)/,
  );
});

test("completed media cards always generate a new result branch", () => {
  assert.match(component, /shouldGenerateVideoInPlace/);
  assert.match(component, /if \(selectedMediaTarget\?\.data\.url\)/);
  assert.doesNotMatch(component, /selectedMediaTarget\?\.data\.url && !inPlaceVideoTarget/);
  assert.match(component, /currentVideoIsSource/);
  assert.match(component, /canvasVideoTargetHasImageReference\(canvasCoreRef\.current\.document\(\), target\)/);
  assert.match(component, /await runReuseGeneration\(/);
  assert.match(component, /const fillsTarget = Boolean\(sourceTarget && !sourceTarget\.data\.url\)/);
  assert.match(component, /引用图片 · 生成新视频/);
  assert.doesNotMatch(component, /结果写回当前视频节点|生成到当前节点/);
});

test("overlay positioning ignores identical geometry updates", () => {
  const toolbarStart = quickToolbar.indexOf("function CanvasQuickToolbar");
  const editorStart = component.indexOf("function CanvasNodeEditorPopover");
  assert.ok(toolbarStart >= 0 && editorStart >= 0, "canvas overlays should be present");
  const toolbar = quickToolbar.slice(toolbarStart);
  assert.match(toolbar, /setPosition\(\(current\) =>[\s\S]*current\.left === nextPosition\.left[\s\S]*current\.top === nextPosition\.top[\s\S]*\? current/);

  const editor = component.slice(editorStart);
  assert.match(editor, /setPosition\(\(current\) =>[\s\S]*current\.left === nextPosition\.left[\s\S]*current\.top === nextPosition\.top[\s\S]*\? current/);
});

test("editor generation resolves its current draft without waiting for selection state", () => {
  const editorStart = component.indexOf("const runEditorGeneration = useCallback");
  const editorEnd = component.indexOf("const updateUpscaleParams", editorStart);
  assert.ok(editorStart >= 0 && editorEnd > editorStart, "editor generation should be present");
  const editor = component.slice(editorStart, editorEnd);
  assert.match(editor, /const currentNode = nodeById\(canvasCoreRef\.current\.document\(\), node\.id\)/);
  assert.match(editor, /const generationRequest: CanvasGenerationRequest/);
  assert.match(editor, /nodeId: currentNode\.id/);
  assert.match(editor, /const prompt = editorPromptFor\(currentNode\)/);
  assert.match(editor, /prompt: effectivePrompt,[\s\S]*userPrompt,[\s\S]*\.\.\.\(params \? \{ params \} : \{\}\),/);
  assert.match(editor, /const userPrompt = typeof options\?\.userPrompt === "string"/);
  assert.match(editor, /runGenerationRef\.current\?\.\(generationRequest\)/);
  assert.doesNotMatch(editor, /setTimeout/);

  const generationStart = component.indexOf("const runGeneration = useCallback");
  const generationEnd = component.indexOf("runGenerationRef.current = runGeneration", generationStart);
  assert.ok(generationStart >= 0 && generationEnd > generationStart, "generation implementation should be present");
  const generation = component.slice(generationStart, generationEnd);
  assert.match(generation, /async \(request\?: CanvasGenerationRequest\)/);
  assert.match(generation, /const source = deckSource\(request\)/);
  assert.match(generation, /const generationMode = source\.kind/);
  assert.match(generation, /const hasRequestedPrompt = typeof request\?\.userPrompt === "string" \|\| typeof request\?\.prompt === "string"/);
  assert.match(generation, /\.\.\.\(hasRequestedPrompt \? \{ prompt: requestedPrompt \|\| "" \} : \{\}\)/);
  assert.match(generation, /if \(!request && reuseDraft\)/);
  assert.doesNotMatch(generation, /if \(mode === "text"\)/);
});

test("open editor drafts follow externally synchronized video input modes", () => {
  const drafts = {
    "video-1": {
      prompt: "video",
      params: { kind: "video", inputMode: "text" },
    },
  };
  const document = {
    version: "1",
    nodes: [{
      id: "video-1",
      type: "media",
      x: 0,
      y: 0,
      data: { kind: "video", url: "/video.mp4", params: { kind: "video", inputMode: "frames" } },
    }],
    groups: [],
    edges: [],
    camera: { x: 0, y: 0, zoom: 1 },
  };
  const next = editorDraftSync.syncCanvasEditorDraftInputModes(drafts, document, null);
  assert.equal(next["video-1"].params.inputMode, "frames");
  assert.equal(drafts["video-1"].params.inputMode, "text");
  assert.match(component, /setEditorDrafts\(\(current\) => syncCanvasEditorDraftInputModes\(current, normalized, runtime\)\)/);
});

test("position-only canvas updates keep data identity and skip document reconciliation", () => {
  const data = { kind: "image", url: "/image.png" };
  const previous = {
    version: "1",
    nodes: [{ id: "node-1", type: "media", x: 0, y: 0, data }],
    groups: [],
    edges: [],
    camera: { x: 0, y: 0, zoom: 1 },
  };
  const next = {
    ...previous,
    nodes: [{ ...previous.nodes[0], x: 40, y: 80 }],
  };
  assert.equal(documentDiff.canvasNodesPositionOnly(previous, next), true);
  assert.equal(documentDiff.canvasNodesPositionOnly(previous, {
    ...next,
    nodes: [{ ...next.nodes[0], data: { ...data, url: "/other.png" } }],
  }), false);
});

test("upscale runs in place and keeps a visible processing state on the node", () => {
  const start = component.indexOf("const runUpscaleNode = useCallback");
  const end = component.indexOf("runUpscaleNodeRef.current = runUpscaleNode", start);
  assert.ok(start >= 0 && end > start, "upscale implementation should be present");
  const upscaleRun = component.slice(start, end);
  assert.doesNotMatch(upscaleRun, /createMedia\(/);
  assert.doesNotMatch(upscaleRun, /addEdge\(/);
  assert.match(upscaleRun, /resultSource: "upscale-node"/);
  assert.match(upscaleRun, /url: resultUrl/);
  assert.match(upscaleRun, /statusLabel: "超分节点生成的结果"/);
  assert.match(component, /setExpandedEditorId\(\(current\) => current === node\.id \? null : current\)/);
  assert.match(upscaleCard, /className="canvas-upscale-card-loading"/);
  assert.match(upscaleCard, /className="canvas-upscale-result-badge"/);
  assert.match(styles, /\.canvas-upscale-card-result/);
  assert.match(styles, /\.canvas-upscale-card-loading \.canvas-processing-indicator/);
});

test("upscale settings use provider-specific controls with the main bilingual custom select menu", () => {
  const panel = upscalePanel;
  assert.match(panel, /export default function CanvasUpscaleSettingsPanel/);
  assert.equal((panel.match(/<SelectMenu/g) || []).length, 4);
  assert.doesNotMatch(panel, /<select\b/);
  [
    "模型",
    "放大倍率",
    "颜色校正",
    "缩放算法",
    "可选说明",
    "输出格式",
    "JPG 质量",
  ].forEach((label) => assert.match(panel, new RegExp(label)));
  [
    "自动选择",
    "wavelet · 接近原图",
    "关闭",
    "lanczos · 锐利",
    "bicubic · 平滑",
    "nearest · 像素",
  ].forEach((label) => assert.match(panel, new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))));
  assert.doesNotMatch(panel, /Upscale model|Color correction|Scaling algorithm|High-quality smoothing|Balanced quality and speed/);
  assert.match(panel, /supportedScales/);
  assert.match(panel, /selectedCloudModel\?\.provider === "tencent-ci"/);
  assert.match(panel, /!isCloudModel/);
  assert.match(panel, /className="canvas-upscale-select"/);
  assert.match(panel, /menuClassName="canvas-upscale-select-popover"/);
  assert.match(styles, /\.canvas-upscale-select-popover\{z-index:var\(--canvas-z-modal-popover\)/);
  assert.match(styles, /\.canvas-upscale-field-label/);
});

test("image cards show intrinsic resolution only after a valid image has loaded", () => {
  assert.match(component, /const imageResolution =/);
  assert.match(component, /node\.type === "media"/);
  assert.match(component, /data\.kind === "image"/);
  assert.match(component, /node\.type === "upscale"/);
  assert.match(component, /Boolean\(data\.url\)/);
  assert.match(component, /!pending/);
  assert.match(component, /data\.status !== "failed"/);
  assert.match(component, /Number\(data\.nativeWidth\) > 0/);
  assert.match(component, /Number\(data\.nativeHeight\) > 0/);
  assert.match(mediaCard, /className="canvas-image-resolution"/);
  assert.match(mediaCard, /imageResolution/);
  assert.match(upscaleCard, /className="canvas-image-resolution canvas-upscale-resolution"/);
  assert.match(upscaleCard, /canvas-upscale-resolution[\s\S]*imageResolution/);
  assert.match(styles, /\.canvas-image-resolution\{[^}]*right:10px[^}]*bottom:10px/);
  assert.match(styles, /font-variant-numeric:tabular-nums/);
  assert.match(styles, /@media\(max-width:720px\)\{\.canvas-image-resolution/);
});

test("upscale result frames use the loaded image dimensions for auto-fit", () => {
  assert.match(component, /upscaleCardSizeForRatio/);
  assert.match(component, /node\.type !== "media" && node\.type !== "upscale"/);
  assert.match(upscaleCard, /className="canvas-upscale-card-result"[\s\S]*?onLoad=\{\(event\) =>\s*onNaturalSize\(/);
  assert.match(component, /item\.data\.autoFit !== false \? upscaleCardSizeForRatio\(/);
  assert.match(component, /autoFit: item\.data\.autoFit !== false/);
});

test("prompt editor measures content and caps scrolling in both display modes", () => {
  assert.match(component, /const promptRef = useRef<HTMLDivElement \| null>\(null\)/);
  assert.match(component, /editor\.style\.height = "auto"/);
  assert.match(component, /const contentHeight = (?:textarea|editor)\.scrollHeight/);
  assert.match(component, /const baseMinHeight = promptExpanded[\s\S]*stackedEditor[\s\S]*mobile \? 50 : 54/);
  assert.match(component, /const baseMaxHeight = promptExpanded[\s\S]*stackedEditor[\s\S]*mobile \? 88 : 96/);
  assert.match(component, /textarea\.style\.overflowY = contentHeight > maxHeight \? "auto" : "hidden"/);
});

test("expanded editor stays below its node and remains responsive", () => {
  assert.match(styles, /\.canvas-node-editor-popover\.is-prompt-expanded\{[^}]*position:absolute/);
  assert.match(component, /placement: "bottom" as const/);
  assert.match(component, /placeCanvasNodeEditor\(/);
  assert.doesNotMatch(component, /onEnsureEditorSpace/);
  assert.match(styles, /\.canvas-node-editor-popover\.is-prompt-expanded\{[^}]*width:min\(860px,calc\(100vw - 32px\)\)/);
  assert.match(styles, /\.canvas-workspace \.canvas-node-editor-popover\[data-node-id\]\[data-density\]:not\(\.is-three-d-editor\)\{max-height:none!important\}/);
  assert.match(styles, /\.canvas-workspace \.canvas-node-editor-popover\.is-three-d-editor\[data-node-id\]\[data-density\]\{height:auto!important;max-height:none!important;overflow:visible!important\}/);
  assert.match(styles, /\.canvas-node-editor-popover\.is-prompt-expanded \.canvas-node-editor-columns\{[^}]*grid-template-columns/);
  assert.match(styles, /\.canvas-node-editor-popover\.is-prompt-expanded \.canvas-node-editor-settings,\.canvas-node-editor-popover\.is-prompt-expanded \.canvas-editor-references,\.canvas-node-editor-popover\.is-prompt-expanded \.canvas-reference-draft-strip\{display:none!important\}/);
  assert.match(styles, /\.canvas-node-editor-popover\.is-prompt-expanded \.canvas-node-editor-prompt-wrap\{display:flex;flex:1;flex-direction:column/);
  assert.match(styles, /\.canvas-node-editor-popover\.is-prompt-expanded \.canvas-node-editor-prompt-wrap>textarea\{flex:1 1 auto/);
  assert.match(styles, /@media\(max-width:720px\)\{[\s\S]*\.canvas-node-editor-popover\.is-prompt-expanded\{width:calc\(100vw - 16px\)/);
});

test("editor surface clips shell corners while floating controls can escape", () => {
  assert.match(component, /className="canvas-node-editor-surface"/);
  assert.match(styles, /\.canvas-node-editor-surface\{[^}]*overflow:hidden[^}]*border-radius:max\(0px,calc\(var\(--canvas-node-editor-shell-radius,18px\) - 1px\)\)/);
  assert.match(styles, /\.canvas-node-editor-popover\[data-placement="right"\]>\.canvas-node-editor-surface\{border-top-left-radius:inherit;border-bottom-left-radius:inherit\}/);
  assert.match(styles, /\.canvas-node-editor-popover\[data-placement="left"\]>\.canvas-node-editor-surface\{border-top-right-radius:inherit;border-bottom-right-radius:inherit\}/);
  assert.match(styles, /\.canvas-node-editor-popover\[data-placement="bottom"\]>\.canvas-node-editor-surface\{border-top-left-radius:inherit;border-top-right-radius:inherit\}/);
  assert.match(styles, /\.canvas-node-editor-popover\[data-placement="top"\]>\.canvas-node-editor-surface\{border-bottom-left-radius:inherit;border-bottom-right-radius:inherit\}/);
  const editorRadiusRules = styles.slice(styles.lastIndexOf("/* Keep the editor's clipped inner surface"));
  assert.match(editorRadiusRules, /\.canvas-node-editor-popover\.is-prompt-expanded\{--canvas-node-editor-shell-radius:22px\}/);
  assert.doesNotMatch(editorRadiusRules, /@media\(max-width:720px\)\{[^}]*\.canvas-node-editor-popover\.is-prompt-expanded\{--canvas-node-editor-shell-radius:/);
  assert.match(styles, /\.canvas-node-editor-popover:has\(\.canvas-parameter-drawer\)>\.canvas-node-editor-surface,\s*\.canvas-node-editor-popover:has\(\.canvas-node-editor-dock-drawer\)>\.canvas-node-editor-surface,\s*\.canvas-node-editor-popover:has\(\.reference-mention-menu\)>\.canvas-node-editor-surface\{\s*overflow:visible;?\s*\}/);
  assert.match(styles, /\.canvas-node-editor-surface>\.canvas-node-editor-head\{[^}]*border-top-left-radius:inherit[^}]*border-top-right-radius:inherit[^}]*background-clip:padding-box/);
  assert.match(styles, /\.canvas-node-editor-surface>\.canvas-node-editor-actions\{[^}]*border-bottom-left-radius:inherit[^}]*border-bottom-right-radius:inherit[^}]*background-clip:padding-box/);
});

test("expanded prompt editing saves without triggering generation", () => {
  const editorStart = component.indexOf("function CanvasNodeEditorPopover");
  assert.ok(editorStart >= 0, "node editor popover should be present");
  const editor = component.slice(editorStart);
  assert.match(editor, /const editorActionLabel = promptExpanded \? "保存" : generateLabel/);
  assert.match(editor, /const promptLabelSmall = promptExpanded[\s\S]*编辑完成后点击保存/);
  assert.match(editor, /const handleEditorAction = \(\) => \{[\s\S]*?if \(promptExpanded\) \{[\s\S]*?setPromptExpanded\(false\)[\s\S]*?return;[\s\S]*?\}\s*onGenerate\(node\);/);
  assert.match(editor, /!promptExpanded && event\.key === "Enter"/);
  assert.match(editor, /!audioNode && !threeDNode && \(promptExpanded \|\| !isDockNode\)/);
  assert.match(editor, /disabled=\{!promptExpanded && \(pending \|\| upscaleMissingInput\)\} onClick=\{handleEditorAction\}>\{editorActionLabel\}/);
});

test("editor keeps references, variant requirements, parameters, mentions and generation", () => {
  assert.match(component, /<CanvasNodeReferenceStrip/);
  assert.match(referenceStrip, /export default function CanvasNodeReferenceStrip/);
  assert.match(component, /<CanvasReferenceDraftStrip/);
  assert.match(component, /<CreationParameterEditor/);
  assert.match(component, /className="canvas-node-variant-editor"/);
  assert.match(component, /<CanvasVariantRequirementsEditor/);
  assert.match(component + variantEditors, /className=\{\`canvas-variant-list-row/);
  assert.match(component, /menuClassName="canvas-node-mention-menu"/);
  assert.match(component, /onGenerate\(node\)/);
  assert.match(component, /setMentionState\(null\)/);
  assert.match(component, /setPromptExpanded\(false\)/);
});

test("video variant generators reuse the compact image-variant dock", () => {
  const editorStart = component.indexOf("function CanvasNodeEditorPopover");
  const editor = component.slice(editorStart);
  assert.match(editor, /const isVariantGenerator = node\.type === "generator" && data\.kind === "video"/);
  assert.match(editor, /const isDockNode = isImageNode \|\| isVariantGenerator/);
  assert.match(editor, /className="canvas-node-editor-dock-variant-wrap"/);
  assert.match(editor, /aria-controls="canvas-node-dock-variant"/);
  assert.match(editor, /id="canvas-node-dock-variant"/);
  assert.match(editor, /canvas-node-editor-dock-variant-title/);
  assert.match(editor, /canvas-node-editor-dock-variant-actions/);
  assert.match(editor, /canvas-node-editor-dock-variant-count/);
  const dockVariantStart = editor.indexOf('id="canvas-node-dock-variant"');
  const dockVariantInput = editor.indexOf("<CanvasVariantRequirementsEditor", dockVariantStart);
  assert.ok(dockVariantStart >= 0 && dockVariantInput > dockVariantStart, "compact variant drawer should contain an input");
  assert.doesNotMatch(editor.slice(dockVariantStart, dockVariantInput), /canvas-node-variant-editor-head/);
  assert.doesNotMatch(editor, /imageDockPanel === "variant" && createPortal/);
  assert.match(styles, /\.canvas-node-editor-popover\.is-image-dock \.canvas-node-editor-dock-variant-wrap\{/);
  assert.match(styles, /\.canvas-node-editor-popover\.is-image-dock:has\(\.canvas-node-editor-dock-drawer\)\{\s*z-index:var\(--canvas-z-expanded-editor\)/);
  assert.match(styles, /\.canvas-node-editor-popover\.is-image-dock:has\(\.canvas-node-editor-dock-drawer\) \.canvas-node-editor-dock-chips\{\s*overflow:visible!important/);
  assert.match(styles, /\.canvas-node-editor-popover\.is-image-dock \.canvas-node-editor-dock-variant-wrap>\.canvas-node-editor-dock-popover\.canvas-node-editor-dock-drawer\.is-variant\{[\s\S]*position:absolute[\s\S]*left:0[\s\S]*bottom:calc\(100% \+ 8px\)/);
  assert.match(styles, /\.canvas-node-editor-popover\.is-image-dock \.canvas-node-editor-dock-variant-wrap>\.canvas-node-editor-dock-popover\.canvas-node-editor-dock-drawer\.is-variant\{[\s\S]*width:min\(540px,calc\(100vw - 32px\)\)/);
  assert.match(styles, /\.canvas-node-editor-popover\.is-image-dock[\s\S]*\.canvas-variant-list\{[\s\S]*max-height:min\(240px,calc\(100vh - 188px\)\)[\s\S]*overflow-y:auto/);
  assert.match(styles, /\.canvas-node-editor-popover\.is-image-dock \.canvas-node-editor-dock-variant-wrap\{[\s\S]*position:relative/);
  assert.match(styles, /\.canvas-node-editor-popover\.is-image-dock \.canvas-node-editor-dock-variant-actions\{[\s\S]*position:relative/);
  assert.match(styles, /\.canvas-node-editor-popover\.is-image-dock \.canvas-node-editor-dock-variant-count\{[^}]*font-variant-numeric:tabular-nums/);
  assert.match(styles, /\.canvas-node-editor-popover\.is-image-dock \.canvas-node-editor-dock-variant-title small\{[^}]*white-space:normal/);
  assert.match(styles, /\.canvas-node-editor-popover\.is-image-dock \.canvas-node-editor-dock-variant-actions>\.canvas-generator-help-popover\{[\s\S]*position:absolute[\s\S]*bottom:calc\(100% \+ 10px\)/);
});

test("image parameter dock closes when the pointer lands outside it", () => {
  assert.match(component, /const imageDockParamsRef = useRef<HTMLDivElement \| null>\(null\)/);
  assert.match(component, /if \(imageDockPanel !== "params"\) return;[\s\S]*?window\.document\.addEventListener\("pointerdown", closeOnOutsidePointer, true\)/);
  assert.match(component, /window\.document\.removeEventListener\("pointerdown", closeOnOutsidePointer, true\)/);
  assert.match(component, /imageDockPanel === "params" && !imageDockParamsRef\.current\?\.contains\(target\)/);
  assert.match(component, /<div ref=\{imageDockParamsRef\} className="canvas-node-editor-dock-params-wrap">/);
});

test("reference thumbnails keep the strip compact and scroll horizontally only", () => {
  const start = referenceStrip.indexOf("const renderItem =");
  const end = referenceStrip.indexOf("const renderSlot =", start);
  assert.ok(start >= 0 && end > start, "reference item renderer should be present");
  const renderItem = referenceStrip.slice(start, end);
  assert.match(renderItem, /role && \(/);
  assert.match(styles, /\.canvas-editor-reference-items\{[^}]*overflow-x:auto;overflow-y:hidden/);
  assert.match(styles, /\.canvas-node-editor-popover:not\(\.is-prompt-expanded\) \.canvas-editor-reference-items[^}]*overflow-x:auto;overflow-y:hidden/);
});

test("Agent generation keeps the node model when image references are present", () => {
  const start = component.indexOf("const effectiveSettings: AgentCreationSettings = {");
  const end = component.indexOf("let inputNode = source.node", start);
  assert.ok(start >= 0 && end > start, "Agent request settings should be present");
  const settingsBlock = component.slice(start, end);
  assert.doesNotMatch(settingsBlock, /referenceNodes\.length/);
  assert.match(settingsBlock, /settings\.model === "auto"/);
  assert.match(settingsBlock, /resolved\.model\?\.id/);
  assert.match(component, /model: effectiveSettings\.model/);
});

test("Agent nodes share deliverable routing, throttle streaming paint, and trust concrete image results", () => {
  assert.match(component, /classifyAgentDeliverable\(prompt/);
  assert.match(component, /deliverable: request\?\.agentTask === "one_take_video_prompt" \? "TEXT" : intentDecision\.deliverable/);
  assert.match(component, /intentReason: request\?\.agentTask === "one_take_video_prompt"/);
  assert.doesNotMatch(component, /flushStreamedText|scheduleStreamFlush/);
  assert.match(component, /const expectedDeliverable = request\?\.agentTask === "one_take_video_prompt"/);
  assert.match(component, /const localAllowsImages = expectedDeliverable === "IMAGE" \|\| expectedDeliverable === "BOTH"/);
  assert.match(component, /const acceptedImages = localAllowsImages/);
  assert.match(component, /图片由服务端实际工具结果证明/);
});

test("Agent editor exposes one-take only for two completed connected images", () => {
  const editorStart = component.indexOf("function CanvasNodeEditorPopover");
  const editorEnd = workspace.length;
  assert.ok(editorStart >= 0 && editorEnd > editorStart, "Agent editor should be present");
  const editor = component.slice(editorStart, editorEnd);
  assert.match(editor, /const readyOneTakeReferences = editorReferences\.filter\(isCanvasReadyImageSource\)/);
  assert.match(editor, /isAgentNode && !promptExpanded && readyOneTakeReferences\.length >= 2/);
  assert.match(editor, /onOneTake\(node, duration\)/);
  assert.match(editor, /OneTakeDurationPicker/);
});

test("one-take duration picker stays inside the right edge of the canvas editor", () => {
  assert.match(
    styles,
    /\.canvas-node-editor-popover\.is-columns-node:not\(\.is-prompt-expanded\) \.canvas-agent-one-take-control\{position:static\}/,
  );
  assert.match(
    styles,
    /\.canvas-node-editor-popover\.is-columns-node:not\(\.is-prompt-expanded\) \.canvas-agent-one-take-control>\.one-take-duration-popover\{left:auto;right:0\}/,
  );
});

test("one-take Agent requests preserve connected image order and stream back as a reply", () => {
  const generationStart = component.indexOf("const runGeneration = useCallback");
  const generationEnd = component.indexOf("runGenerationRef.current = runGeneration", generationStart);
  const generation = component.slice(generationStart, generationEnd);
  assert.match(component, /incomingReferences\(canvasCoreRef\.current\.document\(\), currentNode\.id\)\s*\.filter\(isCanvasReadyImageSource\)/);
  assert.match(component, /referenceNodeIds: references\.map\(\(reference\) => reference\.id\)/);
  assert.match(generation, /request\?\.referenceNodeIds/);
  assert.match(generation, /request\.referenceNodeIds\s*\.map\(\(id\) => incoming\.find\(\(node\) => node\.id === id\)\)/);
  assert.match(generation, /durationSeconds: request\.durationSeconds/);
  assert.doesNotMatch(generation, /text: streamedText/);
  assert.doesNotMatch(generation, /agentResponse: streamedText/);
  assert.match(generation, /Streaming text stays in the Agent dock/);
  assert.match(generation, /role: "Agent 回复"/);
});

test("image continuation tracks the ordinary image request and keeps lineage on image nodes", () => {
  const start = component.indexOf("const runImageContinuation = useCallback");
  const end = component.indexOf("const runReuseGeneration = useCallback", start);
  assert.ok(start >= 0 && end > start, "image continuation implementation should be present");
  const continuation = component.slice(start, end);

  assert.match(continuation, /runTrackedCanvasImageRequest\(/);
  assert.match(continuation, /addReference\(\s*source\.id/);
  assert.match(continuation, /referenceIds: \[\.\.\.resolvedReferenceIds\]/);
  assert.match(continuation, /parentNodeId: source\.id/);
  assert.match(continuation, /reuseSourceNodeId: source\.id/);
  assert.match(continuation, /kind: "lineage"/);
  assert.match(continuation, /createMedia\(\s*"image"/);
  assert.match(continuation, /result\.images\.forEach/);
  assert.match(continuation, /status: "failed"/);
  assert.match(continuation, /referenceEdges\.map/);
  assert.match(continuation, /imageOperation: imageIntent\.operation/);
  assert.doesNotMatch(continuation, /fallbackToGenerationOnEdit404/);
  assert.doesNotMatch(continuation, /sourceGeneratorId/);
  assert.doesNotMatch(continuation, /variantBatchId|variantIndex/);
  assert.doesNotMatch(continuation, /createGenerator\(/);
});

function imageContinuationFixture({ outpaint = false } = {}) {
  const settings = {
    ...defaultImageCreationSettings(),
    aspect: "16:9",
    mask: { url: "/mask.png" },
  };
  const source = continuationModel.createMedia("image", "/source.png", "Source", { x: 0, y: 0 }, {
    status: "completed",
    params: settings,
    ...(outpaint ? { imageOperation: {
      operation: "outpaint", inputWidth: 1000, inputHeight: 700,
      outputWidth: 1200, outputHeight: 900,
      sourceRect: { x: 100, y: 100, width: 1000, height: 700 },
    } } : {}),
  });
  const reference = continuationModel.createMedia("image", "/reference.png", "Reference", { x: 0, y: 500 }, { status: "completed" });
  let document = { version: "1", nodes: [source, reference], edges: [], groups: [], camera: { x: 0, y: 0, zoom: 1 } };
  const draft = {
    kind: "image", sourceNodeId: source.id, prompt: "Extend the landscape", operation: "edit", dirty: true,
    params: settings,
    references: [{ id: reference.id, nodeId: reference.id, kind: "image", url: reference.data.url, name: "Reference", origin: "node" }],
  };
  const requests = [];
  const notifications = [];
  const callbackSource = ts.createSourceFile("CanvasWorkspace.tsx", workspace, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let callback;
  const visit = (node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(callbackSource) === "runImageContinuation") {
      callback = node.initializer.arguments[0].getText(callbackSource);
    }
    ts.forEachChild(node, visit);
  };
  visit(callbackSource);
  const updateDoc = (transition) => { document = transition(document); };
  const noop = () => {};
  const bindings = {
    ...continuationModel,
    ...continuationReuse,
    ...continuationRequest,
    ...continuationOutpaint,
    ...continuationPresets,
    ...continuationSettings,
    ...generationParams,
    captureProjectTask: () => ({
      updateDoc, commit: updateDoc, readDocument: () => document,
      setSelectedIds: noop, setSelectedGroupId: noop, setReuseDraft: noop,
      placeNode: (position) => position, ifActive: (action) => action(),
    }),
    runtime: null,
    customImagePresets: [],
    notify: (...args) => notifications.push(args),
    generationKeysRef: { current: new Set() },
    setGenerationKeys: noop,
    screenToWorld: (x, y) => ({ x, y }),
    stageSize: { width: 1000, height: 800 },
    previewCanvasImageIntent: async () => ({ operation: "reference-generate" }),
    canvasImageIntentSummary: () => "Reference generation",
    updateCanvasMaskState: (value) => value,
    runTrackedCanvasImageRequest: async (request) => {
      requests.push(request);
      throw Object.assign(new Error("后台处理中"), { generationPending: true });
    },
    isCanvasImageWaitStopped: () => false,
    isCanvasBackgroundTaskError: (error) => error.generationPending === true,
    addLog: noop,
  };
  const compiled = ts.transpileModule(`const callback = ${callback};`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const run = new Function(...Object.keys(bindings), `${compiled}; return callback;`)(...Object.values(bindings));
  return { run, source, reference, draft, requests, notifications, readDocument: () => document };
}

test("current-image reference preference respects an explicit choice with or without a local mask", () => {
  for (const hasMask of [false, true]) {
    assert.equal(continuationRequest.canvasCurrentImageReferenceDefault(false, hasMask), false);
    assert.equal(continuationRequest.canvasCurrentImageReferenceDefault(true, hasMask), true);
    assert.equal(continuationRequest.canvasCurrentImageReferenceDefault(undefined, hasMask), hasMask);
  }
});

test("current-image reference choice reaches repeat generation without changing persisted data", async () => {
  for (const useCurrentImageAsReference of [true, false]) {
    const fixture = imageContinuationFixture();
    const originalDraft = structuredClone(fixture.draft);
    const originalSource = structuredClone(fixture.source);
    await fixture.run(fixture.draft, { useCurrentImageAsReference });
    assert.equal(fixture.requests.length, 1, JSON.stringify(fixture.notifications));
    const request = fixture.requests[0];
    assert.deepEqual(request.references.map((reference) => reference.url), useCurrentImageAsReference
      ? [fixture.source.data.url, fixture.reference.data.url]
      : [fixture.reference.data.url]);
    assert.equal(request.maskUrl, useCurrentImageAsReference ? "/mask.png" : undefined);
    assert.equal(request.imageOperation, useCurrentImageAsReference ? "edit" : "reference-generate");
    assert.deepEqual(fixture.draft, originalDraft);
    assert.deepEqual(fixture.source, originalSource);
    const output = fixture.readDocument().nodes.at(-1);
    assert.equal(output.data.generation.parentNodeId, fixture.source.id);
    assert.equal(output.data.generation.reuseSourceNodeId, fixture.source.id);
    assert.deepEqual(output.data.generation.referenceIds, useCurrentImageAsReference
      ? [fixture.source.id, fixture.reference.id]
      : [fixture.reference.id]);
  }
});

test("outpaint continuation locks its source and target canvas while omitting an inherited local-edit mask", async () => {
  const fixture = imageContinuationFixture({ outpaint: true });
  await fixture.run(fixture.draft, { useCurrentImageAsReference: false });
  assert.equal(fixture.requests.length, 1, JSON.stringify(fixture.notifications));
  const request = fixture.requests[0];
  assert.deepEqual(request.references.map((reference) => reference.url), [fixture.source.data.url, fixture.reference.data.url]);
  assert.equal(request.imageOperation, "reference-generate");
  assert.equal(request.maskUrl, undefined);
  assert.equal(request.sizeMode, "custom");
  assert.equal(request.width, 1200);
  assert.equal(request.height, 900);
  const [width, height] = request.aspect.split(":").map(Number);
  assert.equal(width / height, 1200 / 900);
});

test("an explicit saved local edit on an outpaint image preserves its mask and requested canvas settings", async () => {
  const fixture = imageContinuationFixture({ outpaint: true });
  fixture.source.data.mask = { url: "/mask.png", status: "saved" };
  fixture.draft.params.sizeMode = "custom";
  fixture.draft.params.width = 1600;
  fixture.draft.params.height = 900;
  await fixture.run(fixture.draft, { useCurrentImageAsReference: true });
  assert.equal(fixture.requests.length, 1, JSON.stringify(fixture.notifications));
  const request = fixture.requests[0];
  assert.equal(request.imageOperation, "edit");
  assert.equal(request.maskUrl, "/mask.png");
  assert.equal(request.sizeMode, "custom");
  assert.equal(request.aspect, "16:9");
  assert.equal(request.width, 1600);
  assert.equal(request.height, 900);
});

test("text references can supply the prompt for repeat image and video generation", () => {
  const continuationStart = component.indexOf("const runImageContinuation = useCallback");
  const continuationEnd = component.indexOf("const runReuseGeneration = useCallback", continuationStart);
  const videoStart = component.indexOf("const runVideoContinuation = useCallback");
  const videoEnd = component.indexOf("const runReuseGeneration = useCallback", videoStart);
  assert.ok(continuationStart >= 0 && continuationEnd > continuationStart, "image continuation should be present");
  assert.ok(videoStart >= 0 && videoEnd > videoStart, "video continuation should be present");
  const continuation = component.slice(continuationStart, continuationEnd);
  const video = component.slice(videoStart, videoEnd);
  [continuation, video].forEach((section) => {
    assert.match(section, /const hasTextReference = draft\.references\.some\(/);
    assert.match(section, /if \(!userPrompt && !hasTextReference/);
  });
  assert.match(component, /const persistedPrompt = typeof node\.data\.generation\?\.userPrompt === "string"/);
});

test("video continuation creates a direct video result without a variant generator", () => {
  const start = component.indexOf("const runVideoContinuation = useCallback");
  const end = component.indexOf("const runReuseGeneration = useCallback", start);
  assert.ok(start >= 0 && end > start, "video continuation implementation should be present");
  const continuation = component.slice(start, end);

  assert.match(continuation, /const output = createMedia\("video"/);
  assert.match(continuation, /target: output\.id/);
  assert.match(continuation, /if \(source\) initialEdges\.push\([\s\S]*kind: "lineage"/);
  assert.match(continuation, /await generateCanvasVideo\(/);
  assert.doesNotMatch(continuation, /createGenerator\(/);
  assert.doesNotMatch(continuation, /sourceGeneratorId/);
});

test("all canvas video generation paths forward Agnes V2.0 parameters", () => {
  const variantStart = component.indexOf("const runVariantBatch = useCallback");
  const variantEnd = component.indexOf("const runVideoContinuation = useCallback", variantStart);
  const continuationStart = component.indexOf("const runVideoContinuation = useCallback");
  const continuationEnd = component.indexOf("const runGeneration = useCallback", continuationStart);
  const generationStart = component.indexOf("const runGeneration = useCallback");
  const generationEnd = component.indexOf("runGenerationRef.current = runGeneration", generationStart);
  assert.ok(variantStart >= 0 && variantEnd > variantStart, "video variant path should be present");
  assert.ok(continuationStart >= 0 && continuationEnd > continuationStart, "video continuation path should be present");
  assert.ok(generationStart >= 0 && generationEnd > generationStart, "normal generation path should be present");

  const paths = [
    component.slice(continuationStart, continuationEnd),
    component.slice(generationStart, generationEnd),
  ];
  paths.forEach((path) => {
    assert.match(path, /modelRawId:/);
    assert.match(path, /agnesWidth:/);
    assert.match(path, /agnesHeight:/);
    assert.match(path, /agnesNumFrames:/);
    assert.match(path, /agnesFrameRate:/);
  });
});

test("canvas Agnes V2.0 parameters use aligned upward drawers and keep advanced fields in one row", () => {
  assert.match(parameterEditor, /const canvasCompact = variant === "dock" \|\| variant === "canvas-flat"/);
  assert.match(parameterEditor, /const \[agnesV20DurationOpen, setAgnesV20DurationOpen\] = useState\(false\)/);
  assert.match(parameterEditor, /const \[agnesV20DimensionOpen, setAgnesV20DimensionOpen\] = useState\(false\)/);
  assert.match(parameterEditor, /className="video-v20-canvas-quick-row"/);
  assert.match(parameterEditor, /aria-controls="canvas-video-v20-duration-drawer"/);
  assert.match(parameterEditor, /aria-controls="canvas-video-v20-dimension-drawer"/);
  assert.match(parameterEditor, /video-v20-drawer-option/);
  assert.doesNotMatch(parameterEditor, /canvas-video-v20-parameter-drawer/);
  assert.match(styles, /video-v20-canvas-fold-drawer\{[\s\S]*bottom:calc\(100% \+ 7px\)/);
  assert.match(styles, /video-v20-canvas-fold:not\(.dimension\) \.video-v20-canvas-fold-drawer\{\s*right:0;\s*left:auto/);
  assert.match(styles, /video-v20-canvas-fold-drawer \.video-v20-preset-list\{\s*grid-template-columns:minmax\(0,1fr\)/);
  assert.match(styles, /video-v20-canvas-advanced-row \.video-v20-advanced-fields\{\s*grid-template-columns:repeat\(4,minmax\(0,1fr\)\)!important/);
  assert.match(styles, /is-columns-node:not\(.is-prompt-expanded\):has\(.creation-parameter-editor\.video\.canvas-compact\)[\s\S]*width:min\(760px/);
});

test("video variant parameter docks keep all controls inside their compact drawer", () => {
  assert.match(styles, /is-image-dock\[data-node-kind="video"\][\s\S]*width:min\(780px/);
  assert.match(styles, /is-image-dock\[data-node-kind="video"\][\s\S]*is-params\{\s*width:min\(460px/);
  assert.match(styles, /is-image-dock\[data-node-kind="video"\][\s\S]*creation-parameter-grid\.primary\{\s*display:grid;\s*grid-template-columns:repeat\(3,minmax\(0,1fr\)\)!important/);
  assert.match(styles, /is-image-dock\[data-node-kind="video"\][\s\S]*creation-parameter-editor\.video\.canvas-compact\{[\s\S]*overflow:visible/);
  assert.match(styles, /is-image-dock\[data-node-kind="video"\][\s\S]*creation-model-notes\{\s*width:100%/);
  assert.match(component, /isVariantGenerator \? " is-video-variant"/);
  assert.match(styles, /\.canvas-node-editor-popover\.is-video-variant\{[\s\S]*width:min\(780px/);
  assert.match(styles, /is-video-variant[\s\S]*is-params\{\s*overflow:visible/);
  assert.match(styles, /\.canvas-node-editor-popover\.is-image-dock\.is-video-variant:not\(.is-prompt-expanded\)\{[\s\S]*width:min\(780px/);
});

test("canvas drawers appear directly and do not add heavy stacked shadows", () => {
  assert.match(styles, /\.canvas-node-editor-popover\{[^}]*box-shadow:0 12px 30px rgba\(0,0,0,\.20\),0 0 0 2px/);
  assert.match(styles, /\.canvas-node-editor-dock-popover\{[^}]*box-shadow:0 14px 34px rgba\(0,0,0,\.18\),0 0 0 1px/);
  assert.match(styles, /is-params\{[^}]*animation:none;/);
  assert.match(styles, /is-variant\{[^}]*animation:none;/);
  assert.match(styles, /video-v20-canvas-fold-drawer\{[\s\S]*animation:none!important[\s\S]*box-shadow:0 7px 18px/);
  assert.match(styles, /is-image-dock \.canvas-node-editor-dock-drawer\{[\s\S]*animation:none!important[\s\S]*transition:none!important/);
  assert.match(shadowStyles, /\.canvas-node-editor-popover\.is-video-variant\s*\{[\s\S]*box-shadow:0 10px 26px rgba\(0,0,0,\.16\)/);
  assert.match(shadowStyles, /\.canvas-node-editor-popover\.is-video-variant \.canvas-node-editor-dock-drawer\s*\{[\s\S]*box-shadow:0 12px 28px rgba\(0,0,0,\.17\)/);
});

test("selected related edges animate dashed guides and aligned tapered light trails", () => {
  assert.match(edgeLayer, /related \? "related"/);
  const guide = styles.match(/^\.canvas-edge-visual \.canvas-edge\.related\{([^}]+)\}/m)[1];
  const [dash, gap] = guide.match(/stroke-dasharray:(\d+) (\d+)/).slice(1).map(Number);
  const guideLoop = Number(styles.match(/@keyframes canvas-edge-related-dashes\{from\{stroke-dashoffset:0\}to\{stroke-dashoffset:-(\d+)/)[1]);
  assert.equal(guideLoop % (dash + gap), 0, "moving dashes must loop without a jump");
  assert.match(guide, /animation:canvas-edge-related-dashes [\d.]+s linear infinite/);
  const segments = [...edgeLayer.match(/const CANVAS_EDGE_FLOW_SEGMENTS = \[([\s\S]*?)\];/)[1].matchAll(/length: (\d+), width: ([\d.]+), opacity: ([\d.]+)/g)].map(match => ({length: +match[1], width: +match[2], opacity: +match[3]}));
  assert.ok(segments.length >= 6, "the trail needs a gradual taper");
  segments.slice(1).forEach((segment, index) => {
    assert.ok(segment.length < segments[index].length);
    assert.ok(segment.width >= segments[index].width);
    assert.ok(segment.opacity > segments[index].opacity);
  });
  const period = Number(edgeLayer.match(/strokeDasharray=\{`\$\{length\} \$\{(\d+) - length\}`\}/)[1]);
  const trailLength = Number(edgeLayer.match(/"--edge-flow-offset": `\$\{length - (\d+)\}px`/)[1]);
  const animationPeriod = Number(styles.match(/to\{stroke-dashoffset:calc\(var\(--edge-flow-offset\) - (\d+)px\)/)[1]);
  assert.equal(period, animationPeriod, "all strokes must advance by exactly one repeat");
  assert.equal(segments[0].length, trailLength);
  assert.ok(period > trailLength && 1000 / period >= 2, "separate light trails should repeat along the path");
  const halo = edgeLayer.match(/strokeDasharray="(\d+) (\d+)"\s+style=\{\{ "--edge-flow-offset": "(-?\d+)px"/);
  assert.equal(+halo[1] + +halo[2], period);
  assert.equal(+halo[1] - +halo[3], trailLength, "halo and tapered strokes must share their bright leading end");
  assert.match(styles, /\.canvas-edge-flow-stroke\{[^}]*pointer-events:none[^}]*animation:canvas-edge-related-flow [\d.]+s linear infinite/);
  assert.doesNotMatch(styles.match(/^\.canvas-edge-flow-stroke\{([^}]+)\}/m)[1], /non-scaling-stroke/, "normalized trail spacing should follow canvas zoom");
  assert.match(styles, /--edge-flow-tip:color-mix\(in srgb,var\(--edge-flow-color\) 94%,#fff\)/);
  assert.match(styles, /html\[data-theme="dark"\] \.canvas-edge-visual\{[^}]*--edge-flow-tip:color-mix\(in srgb,var\(--edge-flow-color\) 65%,#fff\)/);
  assert.doesNotMatch(styles, /--canvas-edge-flow-head/);
  assert.match(styles, /html\[data-motion="off"\] \.canvas-edge-related-flow\{display:none\}/);
  assert.match(styles, /html\[data-motion="off"\] :is\(\.canvas-edge\.related,\.canvas-edge-flow-stroke\)\{animation:none!important/);
  assert.match(styles, /prefers-reduced-motion:reduce\)\{html:not\(\[data-motion="on"\]\) \.canvas-edge-related-flow\{display:none\}html:not\(\[data-motion="on"\]\) :is\(\.canvas-edge\.related,\.canvas-edge-flow-stroke\)\{animation:none!important/);
});

test("canvas edges reveal one small red removal control at the pointer without a modifier", () => {
  assert.match(component, /CANVAS_CONNECTION_CANCEL_SHOW_DELAY_MS = 140/);
  assert.match(component, /const handleConnectionHover = useCallback/);
  assert.match(component, /clearConnectionCancelShowTimer/);
  assert.match(component, /connectionCancelShowTimerRef\.current = window\.setTimeout/);
  assert.match(component, /}, CANVAS_CONNECTION_CANCEL_SHOW_DELAY_MS\);/);
  assert.match(component, /showConnectionCancel\(\s*edgeId,\s*stagePoint\(event\.clientX, event\.clientY\),\s*\)/);
  assert.match(edgeLayer, /onPointerMove=\{handlePointerMove\}/);
  assert.match(edgeLayer, /onHover=\{\(event\) => onHover\(edge\.id, event\)\}/);
  assert.match(component, /const \[connectionCancelPointer, setConnectionCancelPointer\]/);
  assert.match(component, /connectionCancelPointer \|\| worldToScreen\(/);
  assert.match(connectionOverlay, /onPointerDown=\{onCancelPointerDown\}/);
  assert.doesNotMatch(component, /悬停连线显示取消按钮/);
  assert.match(connectionStyles, /\.canvas-connection-cancel\{[^}]*width:14px[^}]*height:14px/);
  assert.match(connectionStyles, /\.canvas-connection-remove\{width:12px[^}]*height:12px/);
  assert.match(connectionStyles, /\.canvas-connection-cancel\{[^}]*border:1px solid color-mix\(in srgb,var\(--danger\) 28%/);
  assert.match(connectionStyles, /\.canvas-connection-cancel\{[^}]*background:color-mix\(in srgb,var\(--danger-soft\) 78%,var\(--panel-2\)\)/);
  assert.match(connectionStyles, /\.canvas-connection-cancel\{[^}]*color:var\(--danger\)/);
  assert.match(connectionStyles, /@keyframes canvas-connection-remove-attention\{/);
  assert.match(connectionStyles, /\.canvas-connection-cancel\{[^}]*animation:canvas-connection-remove-attention \.42s ease-out both/);
  assert.match(connectionStyles, /\.canvas-connection-cancel:hover,.canvas-connection-cancel:focus-visible\{[^}]*background:color-mix\(in srgb,var\(--danger-soft\)/);
});

test("nested node scrolling does not trigger canvas zoom", () => {
  assert.equal(typeof interactionTargets.isCanvasWheelIsolatedTarget, "function");
  assert.equal(typeof interactionTargets.isCanvasWheelIsolatedTargetWithOptions, "function");
  assert.match(component, /onWheel=\{\(event\) => event\.stopPropagation\(\)\}/);
  assert.match(component, /if \(isCanvasWheelIsolatedTargetWithOptions\(event\.target, true\)\)/);
  assert.doesNotMatch(component, /onWheel=\{\(event\) => event\.stopPropagation\(\)\}\s*onDoubleClick/);
  assert.match(component, /Do not preventDefault/);
  assert.match(styles, /\.canvas-node,\.canvas-node-editor-popover,\.canvas-node-quick-toolbar/);
  assert.match(styles, /\.canvas-prompt-preview,\.canvas-node-editor-body/);
  assert.match(styles, /overscroll-behavior:contain/);
});

test("grouped cards expose their own left and right connection ports", () => {
  const cardStart = component.indexOf("function CanvasNodeCard");
  const cardEnd = component.indexOf("// Camera updates replace the document object", cardStart);
  const card = component.slice(cardStart, cardEnd);
  assert.match(card, /<button\s+type="button"\s+className="canvas-port left"/);
  assert.match(card, /<button\s+type="button"\s+className="canvas-port right"/);
  assert.doesNotMatch(card, /!group && \(\s*<button\s+type="button"\s+className="canvas-port/);
});

test("audio nodes use the branded rounded player instead of browser gray controls", () => {
  const player = audioPlayer;
  assert.match(player, /className=\{`canvas-audio-player\$\{compact/);
  assert.match(player, /className="canvas-audio-player-native"/);
  assert.match(player, /className="canvas-audio-player-play"/);
  assert.match(player, /aria-label="音频播放进度"/);
  assert.match(player, /aria-label="音量"/);
  assert.doesNotMatch(player, /controls/);
  assert.match(component, /data-node-kind=\{node\.type === "prompt" \? "agent" : node\.type === "upscale" \? "upscale" : data\.kind === "video" \? "video" : data\.kind === "audio" \? "audio"/);
  assert.match(styles, /\.canvas-audio-player\{[^}]*border-radius:15px/);
  assert.match(styles, /\.canvas-audio-player-play\{[^}]*border-radius:50%/);
  assert.match(audioPanelStyles, /\.canvas-audio-panel-meta-chips span\{[^}]*border-radius:999px/);
});

test("audio editor stays below its node and keeps model settings visible in a wide workbench", () => {
  assert.match(component + audioPanel, /className="canvas-audio-panel"/);
  assert.match(nodeEditor, /const \[promptExpanded, setPromptExpanded\] = useState\(false\)/);
  assert.match(nodeEditor, /audioNode \? " is-audio-editor"/);
  assert.match(nodeEditor, /placeCanvasNodeEditor\(/);
  assert.match(nodeEditor, /canvasZoomResponsiveNodeEditorWidth\(/);
  assert.match(styles, /\.canvas-workspace \.canvas-node-editor-popover\[data-node-id\]\[data-density\]:not\(\.is-three-d-editor\)\{max-height:none!important\}/);
  assert.match(styles, /\.canvas-node-editor-popover\.is-audio-editor \.canvas-node-editor-body\{height:auto;min-height:0;flex:none;overflow:visible\}/);
  assert.match(styles, /\.canvas-node-editor-popover\.is-three-d-editor \.canvas-node-editor-body\{height:auto!important;min-height:0;flex:none;overflow:visible\}/);
  assert.match(styles, /\.canvas-node-editor-popover\.is-prompt-expanded\{position:absolute/);
  assert.doesNotMatch(styles, /\.canvas-node-editor-popover\.is-prompt-expanded\{position:fixed[^}]*top:50%/);
  assert.match(component, /!audioNode && node\.type !== "upscale" && <button/);
  assert.doesNotMatch(component, /estimatedPopoverHeight/);
  assert.doesNotMatch(component, /naturalHeight = \(head\?\.offsetHeight/);
  assert.match(styles, /\.canvas-node-editor-popover\.canvas-node-editor-popover\[data-node-kind="audio"\]:not\(\.is-prompt-expanded\)\[data-density\]\{[\s\S]*?max-width:min\(660px,calc\(100vw - 32px\)\)!important;[\s\S]*?max-height:none!important;[\s\S]*?overflow:visible!important/);
  assert.match(audioPanel, /canvas-audio-panel-main\$\{showAudioSource \? " has-source" : ""\}/);
  assert.match(audioPanelStyles, /\.canvas-audio-panel-main:not\(\.has-source\)\{grid-template-columns:minmax\(0,1fr\)\}/);
  assert.match(audioPanelStyles, /\.canvas-audio-panel-main\.has-source\{grid-template-columns:minmax\(0,1fr\) minmax\(180px,220px\)\}/);
  assert.match(audioPanelStyles, /\.canvas-audio-music \.cangyuan-music-options-lyria\{grid-template-columns:minmax\(0,1fr\) minmax\(0,1fr\)/);
  assert.match(audioPanelStyles, /\.canvas-audio-panel\{display:flex;flex:1;flex-direction:column;gap:0;min-width:0;min-height:0;height:100%\}/);
  assert.match(audioPanelStyles, /\.canvas-audio-panel-main\{display:grid;flex:1;grid-template-columns:minmax\(0,1\.4fr\) minmax\(250px,\.8fr\)[^}]*overflow:visible\}/);
  const audioLayout = audioPanelStyles.slice(audioPanelStyles.lastIndexOf("/* The audio node uses a wide"));
  assert.match(audioLayout, /\.canvas-audio-panel-workbench\{[^}]*overflow:visible/);
  assert.match(audioLayout, /\.canvas-audio-speech:not\(\.canvas-audio-transcription\):not\(\.canvas-audio-music\)>.canvas-audio-advanced\{[^}]*width:100%[^}]*max-width:100%[^}]*box-sizing:border-box/);
  assert.match(audioPanelStyles, /\.canvas-audio-voice-sample-row\{[^}]*max-width:100%[^}]*width:100%[^}]*box-sizing:border-box/);
  assert.match(audioLayout, /\.canvas-audio-speech:not\(\.canvas-audio-transcription\):not\(\.canvas-audio-music\)\{[^}]*grid-template-columns:minmax\(0,1fr\) minmax\(0,1fr\)/);
  assert.match(audioLayout, /\.canvas-audio-music>\.cangyuan-music-options\{[^}]*overflow:visible/);
  assert.match(audioPanelStyles, /\.canvas-audio-panel-actions\{display:grid;grid-template-columns:minmax\(0,1fr\) auto auto/);
  assert.match(audioPanelStyles, /@media\(max-width:720px\)\{\.canvas-audio-panel\{height:auto\}\.canvas-audio-panel-main\{grid-template-columns:minmax\(0,1fr\)/);
  assert.match(audioPanelStyles, /\.canvas-audio-panel-empty\{[^}]*padding:20px 12px/);
  assert.match(audioPanel, /className="canvas-node-editor-generate canvas-audio-generate"/);
  assert.match(audioPanel, /className="canvas-audio-panel-upload"[\s\S]*?disabled=\{generatingSpeech\}/);
});

test("image node editing persists parameters without turning uploads into generated media", () => {
  assert.match(component, /role: "参考素材",\s*mimeType: asset\.mime,\s*\.\.\.defaultMediaParams\(asset\.kind, runtime\)/);
  assert.match(component, /generation: item\.data\.generation/);
  assert.match(component, /params: clone\(settings\)/);
  assert.match(component, /prompt: value/);
  assert.match(component, /if \(item\.type === "prompt"\)/);
  const start = component.indexOf("const updatePrompt = useCallback");
  const end = component.indexOf("const updateVariantRequirements = useCallback", start);
  const updatePrompt = component.slice(start, end);
  assert.match(updatePrompt, /node\.data\.generation\s*\?/);
  assert.doesNotMatch(updatePrompt, /generation:\s*\{\s*kind:/);
});

test("mask removal clears both current and persisted generation parameters", () => {
  const cleaned = generationParams.canvasImageParamsWithoutMask(
    { kind: "image", prompt: "keep", mask: { url: "mask:url" } },
    null,
  );
  assert.equal("mask" in cleaned, false);
  assert.match(component, /mask: undefined/);
  assert.match(component, /generation:\s*\{[\s\S]*params: clone\(cleanedParams\)/);
  assert.match(component, /maskUrl: imageParams\.mask\?\.url/);
});

test("local edit editor reports saving state and passes coverage into the attached image state", () => {
  assert.match(component, /onApply=\{\(value, coverage, prompt, annotations, feather, moveSourceMaskDataUrl\) => applyCanvasMask\(value, coverage, prompt, annotations, feather, moveSourceMaskDataUrl\)\}/);
  assert.match(component, /initialMaskDataUrl=\{localEditMask\?\.url\}/);
  assert.match(component, /initialFeather=\{localEditMask\?\.feather \?\? 0\}/);
  assert.match(component, /status: "pending"/);
  assert.match(component, /coverage: maskCoverage/);
  assert.match(styles, /\.canvas-node-mask-badge/);
  assert.match(styles, /\.canvas-mask-summary/);
});

test("applying a local edit returns to the node editor with the saved mask ready", () => {
  const applyStart = component.indexOf("const applyCanvasMask = useCallback");
  const applyEnd = component.indexOf("const removeCanvasMask = useCallback", applyStart);
  const apply = component.slice(applyStart, applyEnd);
  assert.ok(applyStart >= 0 && applyEnd > applyStart, "canvas mask apply handler should be present");
  assert.match(apply, /setExpandedEditorId\(node\.id\)/);
  assert.match(apply, /setMaskNodeId\(null\)/);
  assert.match(apply, /const moveSourceMask = moveSourceMaskDataUrl/);
  assert.doesNotMatch(apply, /moveGuideDataUrl|sourceAssetId: moveGuide/);
  assert.match(apply, /const liveDraft = isUpscaleResult \? undefined : editorDrafts\[node\.id\]/);
  assert.match(apply, /liveDraft\?\.params \|\| existingDraft\.params/);
  assert.match(apply, /const nextPrompt = compileLocalEditPrompt\([\s\S]*prompt\?\.trim\(\) \|\| liveDraft\?\.prompt\?\.trim\(\) \|\| existingDraft\.prompt,[\s\S]*annotations/);
  assert.match(apply, /isUpscaleResult \? setCanvasUpscaleResultMask\(value, node\.id, mask\)/);
  assert.match(apply, /if \(isUpscaleResult\) \{[\s\S]*setReuseDraft\(\{ \.\.\.existingDraft, operation: "edit", prompt: nextPrompt, params, dirty: true \}\)/);
  assert.match(apply, /generation: \{[\s\S]*prompt: nextPrompt,[\s\S]*params: clone\(params\)/);
  assert.match(apply, /editor: \{ \.\.\.item\.data\.editor, dirty: true, draftPrompt: nextPrompt, draftParams: clone\(params\) \}/);
  assert.match(apply, /setEditorDrafts\(\(current\) => \(\{[\s\S]*prompt: nextPrompt,[\s\S]*params: clone\(params\),[\s\S]*dirty: true/);
  assert.match(apply, /setReuseDraft\(\(current\) => current\?\.sourceNodeId === node\.id[\s\S]*prompt: nextPrompt,[\s\S]*params: clone\(params\),[\s\S]*dirty: true/);
  assert.doesNotMatch(apply, /openImageEditor\(node, \{ params, prompt: nextPrompt \}\)/);
});

test("canvas reuses the compiled local-edit prompt for legacy masks, display, and generation", () => {
  const node = {
    id: "image-1",
    type: "media",
    x: 0,
    y: 0,
    data: {
      kind: "image",
      url: "/image.png",
      mask: {
        annotations: [{
          id: "annotation-1",
          kind: "rectangle",
          description: "只修改天空",
          geometry: { kind: "rectangle", x: 0, y: 0, width: 1, height: 0.4 },
          createdAt: 1,
        }],
      },
    },
  };
  const compiled = localEditPrompt.compiledCanvasLocalEditPrompt(node, "保留主体");
  assert.match(compiled, /保留主体/);
  assert.match(compiled, /只修改天空/);
  assert.equal(localEditPrompt.compiledCanvasLocalEditPrompt({ ...node, data: { ...node.data, mask: undefined } }, "普通提示"), "普通提示");
  const promptStart = component.indexOf("const editorPromptFor = useCallback");
  const promptEnd = component.indexOf("const openImageEditor = useCallback", promptStart);
  const editorPrompt = component.slice(promptStart, promptEnd);
  assert.ok(promptStart >= 0 && promptEnd > promptStart, "editor prompt resolver should be present");
  assert.match(editorPrompt, /const rawPrompt = draft\?\.presetId && canvasNodeSupportsImagePresets\(node\)[\s\S]*draft\.prompt \|\| ""/);
  assert.match(editorPrompt, /const persistedVisiblePrompt = canvasNodeSupportsImagePresets\(node\)/);
  assert.match(editorPrompt, /: draft\r?\n\s+\? draft\.prompt\r?\n\s+: persistedVisiblePrompt/);
  assert.match(editorPrompt, /return compiledCanvasLocalEditPrompt\(node, rawPrompt, draft\?\.params\)/);
  const generationStart = component.indexOf("const runEditorGeneration = useCallback");
  const generationEnd = component.indexOf("const updateUpscaleParams = useCallback", generationStart);
  const generation = component.slice(generationStart, generationEnd);
  assert.match(generation, /const prompt = editorPromptFor\(currentNode\)/);
});

test("image presets stay opaque in the editor and open custom forms in a separate modal", () => {
  const editorStart = component.indexOf("function CanvasNodeEditorPopover");
  assert.ok(editorStart >= 0, "node editor popover should be present");
  const editor = component.slice(editorStart);
  const presetStart = component.indexOf("function CanvasImagePresetBadge");
  assert.ok(presetStart >= 0, "image preset control should be present");
  const preset = component.slice(presetStart);
  assert.match(editor, /const visibleEditorPrompt = supportsImagePresets/);
  assert.match(preset, /className="canvas-image-preset-reference"/);
  assert.match(preset, /onClear: \(\) => void/);
  assert.match(preset, /onClick=\{openNewPresetEditor\}/);
  assert.match(preset, /onSelect\(preset\);[\s\S]*setPresetPanelOpen\(false\);/);
  assert.match(preset, /presetEditorOpen && createPortal/);
  assert.match(preset, /className="canvas-preset-editor-backdrop"/);
  assert.match(preset, /aria-modal="true"/);
  assert.match(preset, /presetNameInputRef\.current\?\.focus\(\)/);
  assert.match(preset, /输入要保存的完整提示词/);
  assert.doesNotMatch(preset, /preset\.prompt\.slice\(0, 42\)/);
  assert.match(component, /function resolveImagePresetPrompt\(/);
  assert.match(component, /const supportsImagePresets = canvasNodeSupportsImagePresets\(currentNode\) && currentNode\.data\.kind === "image"/);
  assert.match(component, /resolveImagePresetPrompt\(userPrompt, presetId, customImagePresets\)/);
  assert.match(styles, /\.canvas-image-preset-reference\{/);
  assert.match(styles, /\.canvas-preset-editor-backdrop\{/);
});

test("image variant generators do not expose or persist image presets", () => {
  assert.match(component, /function canvasNodeSupportsImagePresets\(node: CanvasNode\)/);
  assert.match(component, /return node\.type !== "generator" && node\.type !== "prompt" && node\.type !== "upscale" && node\.data\.kind === "image"/);
  assert.match(component, /const imagePresetEnabled = supportsImagePresets && !pending/);
  assert.match(component, /const supportsImagePresets = canvasNodeSupportsImagePresets\(currentNode\) && currentNode\.data\.kind === "image"/);
  assert.doesNotMatch(component, /const generatorPresetId = editorDrafts\[generatorId\]\?\.presetId/);
});

test("canvas sends the move guide separately and keeps the original image as the composite source", () => {
  assert.match(component, /url: String\(node\.data\.url \|\| ""\)/);
  assert.match(component, /moveGuideUrl: imageParams\.mask\?\.sourceUrl/);
  assert.match(component, /params\.mask\?\.sourceUrl \? \{ moveGuideUrl: params\.mask\.sourceUrl \} : \{\}/);
  assert.doesNotMatch(component, /url: kind === "image" && index === 0 && \(effectiveParams as ImageCreationSettings\)\.mask\?\.sourceUrl/);
});

test("local edit summary only occupies editor space when a mask exists", () => {
  const editorStart = component.indexOf("function CanvasNodeEditorPopover");
  assert.ok(editorStart >= 0 && maskSummary.length > 0, "mask editor components should be present");
  const editor = component.slice(editorStart);
  assert.match(editor, /isCanvasReadyImageSource\(node\) && onLocalEdit && maskState && \(/);
  assert.doesNotMatch(editor, /尚未设置，绘制后只重新生成指定区域/);
  assert.doesNotMatch(styles, /\.canvas-mask-summary\.empty/);
});

test("dock local edit removal stays centered in a separate, accessible icon button", () => {
  assert.match(component, /className="canvas-node-editor-dock-local-edit"/);
  assert.match(component, /className="canvas-node-editor-dock-chip canvas-node-editor-dock-chip-edit"/);
  assert.match(component, /className="canvas-node-editor-dock-chip canvas-node-editor-dock-chip-remove"/);
  assert.match(component, /aria-label="删除局部编辑"/);
  assert.match(component, /title="删除当前局部编辑范围"/);
  const removeStart = component.indexOf("className=\"canvas-node-editor-dock-chip canvas-node-editor-dock-chip-remove\"");
  const removeEnd = component.indexOf("</button>", removeStart);
  assert.ok(removeStart >= 0 && removeEnd > removeStart, "local edit remove button should be present");
  assert.ok(component.slice(removeStart, removeEnd).includes('<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="m4 4 8 8m0-8-8 8" /></svg>'));
  assert.doesNotMatch(component.slice(removeStart, removeEnd), /data-tooltip=/);
  assert.match(component, /event\.stopPropagation\(\);\s*onLocalEditRemove\(\)/);
  assert.match(styles, /\.canvas-node-editor-dock-local-edit\{[^}]*display:inline-flex[^}]*align-items:center[^}]*gap:6px[^}]*overflow:visible/);
  assert.match(styles, /\.canvas-node-editor-dock-local-edit \.canvas-node-editor-dock-chip-edit\{[^}]*border-radius:999px/);
  assert.match(styles, /\.canvas-node-editor-dock-local-edit \.canvas-node-editor-dock-chip-remove\{[^}]*display:grid[^}]*place-items:center[^}]*width:26px[^}]*height:26px[^}]*border-radius:50%/);
  assert.match(styles, /\.canvas-node-editor-dock-chip-remove svg\{[^}]*width:12px[^}]*height:12px/);
  assert.doesNotMatch(styles, /\.canvas-node-editor-dock-local-edit\{[^}]*align-items:stretch[^}]*overflow:hidden/);
});

test("regular editor stays below its node and can extend beyond the canvas stage", () => {
  assert.doesNotMatch(component, /--canvas-editor-width/);
  assert.doesNotMatch(component, /layoutAnchor/);
  assert.match(component, /data-placement=\{position\.placement\}/);
  assert.match(component, /placeCanvasNodeEditor\(/);
  assert.doesNotMatch(component, /placeCanvasNodeEditorDock\(/);
  assert.doesNotMatch(component, /isViewportFitted|is-viewport-fitted|--canvas-editor-max-height/);
  assert.match(styles, /\.canvas-node-editor-popover\.is-columns-node:not\(.is-prompt-expanded\)\[data-density\]\{[^}]*width:min\(620px,calc\(100vw - 24px\)\)!important/);
  assert.match(styles, /\.canvas-workspace \.canvas-node-editor-popover\[data-node-id\]\[data-density\]:not\(\.is-three-d-editor\)\{max-height:none!important\}/);
  assert.match(styles, /\.canvas-node-editor-popover:not\(.is-prompt-expanded\) \.canvas-node-editor-columns\{grid-template-columns:minmax\(0,1fr\)/);
  assert.match(styles, /\.canvas-node-editor-popover:not\(.is-prompt-expanded\) \.canvas-node-editor-settings>.creation-parameter-editor\.image \.creation-parameter-grid\.primary\{grid-template-columns:repeat\(4,minmax\(0,1fr\)/);
  assert.match(styles, /\.canvas-node-editor-popover:not\(.is-prompt-expanded\) \.canvas-node-editor-settings>.creation-parameter-editor\.image \.creation-parameter-grid\.primary>.creation-field\.model\{grid-column:1\/-1\}/);
  assert.match(styles, /\.canvas-node-editor-popover:not\(.is-prompt-expanded\) \.canvas-node-editor-actions\{min-height:55px/);
  assert.match(styles, /\.canvas-node-editor-popover\.is-columns-node:not\(.is-prompt-expanded\) \.canvas-editor-frame-slot\{\s*min-height:0!important/);
  assert.match(styles, /\.canvas-node-editor-popover\.is-columns-node:not\(.is-prompt-expanded\) \.canvas-node-editor-actions\{\s*min-height:38px/);
  assert.match(styles, /\.canvas-node-editor-popover\.is-image-dock:not\(.is-prompt-expanded\)\[data-density\]\{\s*width:min\(620px,calc\(100vw - 24px\)\)!important;/);
  assert.match(styles, /\.canvas-node-editor-popover\.is-image-dock:not\(.is-prompt-expanded\)\[data-density\]\{[^}]*max-height:min\(560px,calc\(100dvh - 24px\)\)!important/);
  assert.match(styles, /\.canvas-node-editor-popover\.is-image-dock:not\(.is-prompt-expanded\) \.canvas-node-editor-dock-tool\.params\{\s*flex:0 1 360px;/);
  assert.match(styles, /\.canvas-node-editor-dock-preset-wrap\{\s*position:relative;[\s\S]*overflow:visible/);
  assert.match(styles, /\.canvas-node-editor-popover\.is-image-dock:not\(.is-prompt-expanded\) \.canvas-node-editor-dock-preset-wrap\{\s*position:relative!important/);
  assert.match(styles, /\.canvas-node-editor-dock-preset-wrap>\.canvas-node-editor-dock-popover\.is-presets\{[\s\S]*top:auto!important;[\s\S]*bottom:calc\(100% \+ 8px\)!important/);
  assert.match(styles, /:has\(\.canvas-node-editor-dock-popover\.is-presets\)>\.canvas-node-editor-surface,[\s\S]*overflow:visible/);
});

test("multi-select layout toolbar exposes alignment and distribution icons only for ordinary nodes", () => {
  assert.equal(layoutOptions.CANVAS_ALIGNMENT_OPTIONS.length, 6);
  assert.equal(layoutOptions.CANVAS_DISTRIBUTION_OPTIONS.length, 2);
  assert.equal(layoutOptions.canvasArrangeModeLabel("grid"), layoutOptions.CANVAS_ARRANGE_MODE_OPTIONS[2].label);
  assert.match(component, /alignCanvasNodes\(\s*canvasCoreRef\.current\.document\(\),\s*\[\.\.\.selectedIds\],\s*alignment,?\s*\)/);
  assert.match(component, /distributeCanvasNodes\(\s*canvasCoreRef\.current\.document\(\),\s*\[\.\.\.selectedIds\],\s*direction,?\s*\)/);
  assert.match(component, /<CanvasSelectionToolbar/);
  assert.match(selectionToolbar, /className="canvas-selection-layout-toolbar"/);
  assert.match(selectionToolbar, /className="canvas-selection-layout-group alignment"/);
  assert.match(selectionToolbar, /className="canvas-selection-layout-group distribution"/);
  assert.match(selectionToolbar, /disabled=\{disabled\}/);
  assert.match(selectionToolbar, /至少选择 3 个节点后可/);
  assert.deepEqual(layoutOptions.CANVAS_ALIGNMENT_OPTIONS.map((option) => option.value), ["left", "center-x", "right", "top", "center-y", "bottom"]);
  assert.deepEqual(layoutOptions.CANVAS_DISTRIBUTION_OPTIONS.map((option) => option.value), ["horizontal", "vertical"]);
  assert.ok(layoutOptions.CANVAS_ALIGNMENT_OPTIONS.every((option) => option.label && option.title));
  assert.ok(layoutOptions.CANVAS_DISTRIBUTION_OPTIONS.every((option) => option.label && option.title));
  assert.match(selectionToolbar, /function CanvasLayoutIcon/);
  assert.match(selectionToolbar, /title=\{option\.title\}/);
  assert.match(selectionToolbar, /aria-label=\{option\.title\}/);
  assert.match(component, /canvas-selection-toolbar,\.canvas-selection-layout-toolbar/);
  assert.match(component, /commit\(\(\) => result\.document\)/);
  assert.doesNotMatch(component, /canvas-selection-align-actions/);
  assert.match(selectionStyles, /\.canvas-selection-layout-toolbar\{position:absolute/);
  assert.match(selectionStyles, /\.canvas-selection-layout-group\.alignment/);
  assert.match(selectionStyles, /\.canvas-selection-layout-group\.distribution/);
  assert.match(selectionStyles, /\.canvas-selection-layout-tooltip::after/);
  // 按钮本来就装得下，隐藏的 tooltip 会让工具条虚增一段可滚动距离，滚动条不能露出来。
  assert.match(selectionStyles, /\.canvas-selection-layout-toolbar\{[^}]*scrollbar-width:none\}/);
  assert.match(selectionStyles, /\.canvas-selection-layout-toolbar::-webkit-scrollbar\{display:none\}/);
});

test("group selection uses a toolbar attached to the group card while ordinary multi-select keeps its toolbar", () => {
  assert.match(quickToolbar, /function CanvasQuickToolbar\(/);
  assert.match(groupLayer, /data-canvas-group-id=\{group\.id\}/);
  assert.match(quickToolbar, /placeCanvasGroupToolbar\(anchor, placementStage, overlay, 10\)/);
  assert.match(component, /arrangeCanvasGroup\(canvasCoreRef\.current\.document\(\), activeGroup\.id, mode\)/);
  assert.doesNotMatch(component, /arrangeCanvas\(docRef\.current, selected, mode\)/);
  assert.match(selectionToolbar, /title="按节点父子关系整理选中对象"/);
  assert.match(selectionToolbar, /⌗ 整理选中\s*<\/button>/);
  assert.match(component, /id: "arrange-group"[\s\S]*?label: "组内整理"/);
  assert.match(component, /className="canvas-group-arrange-menu"/);
  assert.match(component, /target=\{\{ kind: "group", group: selectedGroup \}\}/);
  assert.match(component, /<CanvasSelectionToolbar/);
  assert.match(styles, /\.canvas-node-quick-toolbar/);
});

test("canvas image parameters collapse into a compact one-line collection", () => {
  assert.match(parameterEditor, /canvas-parameter-collection/);
  assert.match(parameterEditor, /aria-controls="canvas-image-parameter-drawer"/);
  assert.match(parameterEditor, /aria-expanded=\{parameterDrawerOpen\}/);
  assert.match(parameterEditor, /canvas-parameter-options quality/);
  assert.match(parameterEditor, /canvas-parameter-options resolution/);
  assert.match(parameterEditor, /canvas-parameter-options aspect/);
  assert.match(parameterEditor, /canvas-parameter-options count/);
  const provider = { id: "image-provider", name: "Image provider", platform: "openai" };
  const model = {
    id: "image-model",
    providerId: provider.id,
    providerName: provider.name,
    rawId: "image-model",
    displayName: "Image model",
    kind: "image",
    enabled: true,
    published: true,
    capabilities: ["generate"],
  };
  const runtime = {
    providers: [provider],
    models: [model],
    settings: { defaultProviderId: provider.id, defaultImageModelId: model.id },
  };
  const markup = renderToStaticMarkup(createElement(CreationParameterEditor, {
    settings: { ...defaultImageCreationSettings(runtime), model: model.id },
    runtime,
    variant: "canvas-flat",
    onChange: () => undefined,
  }));
  assert.match(markup, /aria-expanded="false"/);
  assert.match(markup, /生成参数[\s\S]*?1:1[\s\S]*?1 张/);
  assert.doesNotMatch(markup, /aria-label="生成数量"/);
  assert.match(styles, /\.canvas-node-editor-popover \.canvas-parameter-trigger\{[^}]*min-height:38px/);
  assert.match(styles, /\.canvas-node-editor-popover \.canvas-parameter-trigger>span\{display:flex;align-items:baseline/);
  assert.match(styles, /\.canvas-node-editor-popover \.canvas-parameter-options\.aspect\{grid-template-columns:repeat\(5,minmax\(0,1fr\)\)/);
  assert.match(styles, /\.canvas-node-editor-popover \.canvas-parameter-drawer\{position:absolute;z-index:var\(--canvas-z-node-editor\)/);
  assert.match(styles, /\.canvas-node-editor-popover:has\(\.canvas-parameter-drawer\)\{z-index:var\(--canvas-z-node-editor\);overflow:visible\}/);
  assert.match(styles, /\.canvas-node-editor-popover \.canvas-parameter-drawer\{position:absolute;z-index:var\(--canvas-z-node-editor\)[^}]*padding:9px;gap:7px/);
  assert.match(styles, /\.canvas-node-editor-popover \.canvas-parameter-options\.aspect>button\{height:44px/);
  assert.match(styles, /\.canvas-node-editor-popover \.canvas-parameter-options\.count\{grid-template-columns:repeat\(4,minmax\(0,1fr\)\);gap:4px\}/);
  assert.match(styles, /\.canvas-node-editor-popover\.is-image-dock \.canvas-node-editor-dock-params-wrap>\.canvas-node-editor-dock-popover\.canvas-node-editor-dock-drawer\.is-params \.canvas-node-editor-dock-drawer-body\{\s*overflow:visible;/);
  assert.match(styles, /data-density="compact"\]\{width:min\(500px/);
  assert.match(styles, /data-density="micro"\]\{width:min\(360px/);
  assert.match(styles, /data-density="micro"\]\{width:min\(360px,calc\(100vw - 24px\)\);max-height:min\(400px/);
});

test("canvas stacking rules are tokenized instead of using historical hard-coded values", () => {
  [
    "--canvas-z-grid:0",
    "--canvas-z-edge:10",
    "--canvas-z-group:20",
    "--canvas-z-node:30",
    "--canvas-z-stage-guide:50",
    "--canvas-z-selection:70",
    "--canvas-z-deck:80",
    "--canvas-z-topbar:100",
    "--canvas-z-node-quick:200",
    "--canvas-z-node-editor:220",
    "--canvas-z-asset-drawer:260",
    "--canvas-z-portal-popover:300",
    "--canvas-z-context-menu:360",
    "--canvas-z-expanded-editor:450",
    "--canvas-z-modal:500",
    "--canvas-z-asset-preview:520",
    "--canvas-z-asset-picker:540",
    "--canvas-z-model-dialog:560",
    "--canvas-z-modal-popover:580",
    "--canvas-z-toast:700",
  ].forEach((token) => assert.match(styles, new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))));
  const nonTokenCss = styles.replace(/--[\w-]+\s*:\s*-?\d+!?/g, "");
  assert.doesNotMatch(nonTokenCss, /z-index\s*:\s*-?\d+!?/);
});

test("completed video nodes offer a guarded local depth-video action in more tools", () => {
  const quickActionsStart = component.indexOf("const quickActions = useMemo");
  const contextMenuStart = component.indexOf("const contextMenuGroups = useMemo", quickActionsStart);
  assert.ok(quickActionsStart >= 0 && contextMenuStart > quickActionsStart);
  const quickActions = component.slice(quickActionsStart, contextMenuStart);
  const videoActionsStart = quickActions.indexOf('if (node.type === "media" && node.data.kind === "video")');
  assert.ok(videoActionsStart >= 0, "video quick actions should be defined");
  const videoActions = quickActions.slice(videoActionsStart);
  assert.match(videoActions, /id: "video-tools"/);
  assert.match(videoActions, /id: "depth-video"/);
  assert.match(videoActions, /label: "生成深度图节点"/);
  assert.match(videoActions, /disabled: !hasMedia \|\| generationKeys\.has\(`depth:\$\{node\.id\}`\)/);
  assert.match(component, /const createDepthVideoFromNode = useCallback/);
  assert.match(component, /generateLocalDepthVideo/);
  assert.match(component, /mode: "model"/);
});

test("quick-action menus never expose a horizontal scrollbar", () => {
  assert.match(styles, /\.canvas-node-quick-menu\{[^}]*overflow:hidden/);
  assert.match(styles, /\.canvas-node-quick-menu \.canvas-node-quick-menu-body\{[^}]*overflow-x:hidden;overflow-y:auto/);
  assert.match(styles, /\.canvas-node-quick-menu \.canvas-menu-item\{min-width:0;max-width:100%;box-sizing:border-box/);
});

test("local depth video balances inference quality with higher-resolution export", () => {
  assert.match(localDepthVideo, /depthQualityProfile\(options\.quality\)/);
  assert.match(localDepthVideo, /runDepthInference\(estimator, sourceCanvas, profile\.inferenceSide\)/);
  assert.match(localDepthVideo, /imageProcessor\.size = \{ width: normalizedSide, height: normalizedSide \}/);
  assert.match(localDepthVideo, /inferenceScale = Math\.min\(1, profile\.inferenceSide/);
  assert.match(localDepthVideo, /exportScale = Math\.min\(1, profile\.exportSide/);
  assert.match(localDepthVideo, /sourceCanvas\.width = inferenceWidth/);
  assert.match(localDepthVideo, /canvas\.width = exportWidth/);
  assert.match(localDepthVideo, /context\.drawImage\(depthCanvas, 0, 0, exportWidth, exportHeight\)/);
  assert.match(localDepthVideo, /canvasBlob\(canvas, "image\/webp", profile\.frameQuality\)/);
});

test("local depth video follows source FPS and produces an editor-compatible MP4", () => {
  assert.match(localDepthVideo, /probeCanvasVideoFrameRate\(sourceFile\)/);
  assert.match(localDepthVideo, /frameCount = Math\.max\(1, Math\.round\(duration \* fps\)\)/);
  assert.match(localDepthVideo, /depthFrameArchive\(frames\)/);
  assert.match(localDepthVideo, /encodeCanvasDepthVideoFrameSequence\(/);
  assert.match(localDepthVideo, /-depth\.mp4/);
  assert.doesNotMatch(localDepthVideo, /DEFAULT_FPS/);
  assert.doesNotMatch(localDepthVideo, /MediaRecorder/);
  assert.doesNotMatch(localDepthVideo, /captureStream/);
});
