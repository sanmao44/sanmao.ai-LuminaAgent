// Exercise the AE dash classifier with mock PropertyGroups, without launching AE.
const fs = require("node:fs");
const path = require("node:path");
const source = fs.readFileSync(path.join(__dirname, "ae", "inspect.jsxinc"), "utf8");
const hasDash = new Function(source + "\nreturn hasDash;")();
const shapeProfile = new Function(source + "\nreturn shapeProfile;")();
const geometry = new Function(source + "\nreturn geometry;")();
const box = new Function(source + "\nreturn box;")();
const motionSource = fs.readFileSync(path.join(__dirname, "ae", "motion.jsxinc"), "utf8");
const taperStroke = new Function(motionSource + "\nreturn taperStroke;")();
const taperStrokeGroup = new Function(motionSource + "\nreturn taperStrokeGroup;")();
const hideShapeFills = new Function(motionSource + "\nreturn hideShapeFills;")();
const shouldHideShapeFills = new Function(motionSource + "\nreturn shouldHideShapeFills;")();
const motionTargetAllowed = new Function(motionSource + "\nreturn motionTargetAllowed;")();
const frameSource = fs.readFileSync(path.join(__dirname, "ae", "frame.jsxinc"), "utf8");
const panelOutline = new Function("Shape", frameSource + "\nreturn panelOutline;")(function ShapeMock() {});
const outlineBounds = new Function(frameSource + "\nreturn outlineBounds;")();
const signalSource = fs.readFileSync(path.join(__dirname, "ae", "signal.jsxinc"), "utf8");
const isolateTraceSource = new Function("Shape", "MaskMode", signalSource + "\nreturn isolateTraceSource;")(
  function ShapeMock() {}, { SUBTRACT: "subtract" }
);
const controlSource = fs.readFileSync(path.join(__dirname, "ae", "controls.jsxinc"), "utf8");
const hostSource = fs.readFileSync(path.join(__dirname, "ae", "host.jsx"), "utf8");
const controls = new Function("quote", controlSource + "\nreturn { timing, globalSyncName };")(value => JSON.stringify(value));
const fullSequenceFrames = new Function("quote", controlSource + "\nreturn fullSequenceFrames;")(value => JSON.stringify(value));
const sampleTimes = new Function("quote", controlSource + "\nreturn sampleTimes;")(value => JSON.stringify(value));
const sampleRoot = { frameRate: 25, duration: 10 };
const samplePlan = { master: { pace: 1 }, ops: [], story: false };
const sampledFrames = fullSequenceFrames(sampleRoot, samplePlan);
const checkpoints = sampleTimes(sampleRoot, samplePlan).map(time => Math.round(time * sampleRoot.frameRate));
if (sampledFrames.length < 80 || sampledFrames.length > 110 ||
    sampledFrames[0] !== 0 || sampledFrames[1] !== 1 ||
    sampledFrames[sampledFrames.length - 2] !== 248 || sampledFrames[sampledFrames.length - 1] !== 249 ||
    checkpoints.some(frame => !sampledFrames.includes(frame)))
  throw new Error("full loop review did not keep sparse pacing, planned checkpoints, and exact seam frames");
if (!hostSource.includes("if (animated) result.baseline=preview(source,samples") ||
    !hostSource.includes("checkNeutral(made.root,source,result,scan.data.warnings.length>0);"))
  throw new Error("neutral check did not select same-time source frames only when the source has motion");

function group(name, children) {
  return {
    matchName: name,
    numProperties: children.length,
    property(key) {
      if (typeof key === "number") return children[key - 1];
      return children.find(item => item.matchName === key) || null;
    }
  };
}
function scalar(name, value) { return { matchName: name, value }; }
function layerWithPatterns(patterns) {
  const strokes = patterns.map(([dash, gap]) => {
    const dashes = group("ADBE Vector Stroke Dashes", [
      scalar("ADBE Vector Stroke Dash 1", dash),
      scalar("ADBE Vector Stroke Gap 1", gap),
      scalar("ADBE Vector Stroke Offset", 0)
    ]);
    const stroke = group("ADBE Vector Graphic - Stroke", []);
    stroke.property = key => key === "ADBE Vector Stroke Dashes" ? dashes : null;
    return stroke;
  });
  const root = group("ADBE Root Vectors Group", strokes);
  return { property: key => key === "ADBE Root Vectors Group" ? root : null };
}
function layerWithDash(dash, gap) { return layerWithPatterns([[dash, gap]]); }

if (hasDash(layerWithDash(0, 0)) !== false) throw new Error("solid stroke was classified as dashed");
if (hasDash(layerWithDash(6, 0)) !== false) throw new Error("dash without a gap was classified as dashed");
if (hasDash(layerWithPatterns([[6, 0], [0, 4]])) !== false) throw new Error("separate strokes were combined into a dash pattern");
if (hasDash(layerWithDash(6, 4)) !== true) throw new Error("valid Dash/Gap pair was missed");
const singleShape = group("ADBE Root Vectors Group", [
  { matchName: "ADBE Vector Shape - Group", property: key => key === "ADBE Vector Shape" ? { value: { closed: true, vertices: [[0,0],[1,0],[1,1]] } } : null },
  { matchName: "ADBE Vector Graphic - Stroke" }
]);
const onePath = shapeProfile({ property: key => key === "ADBE Root Vectors Group" ? singleShape : null });
if (onePath.paths !== 1 || onePath.strokes !== 1 || !onePath.singlePath || onePath.closed[0] !== true || JSON.stringify(onePath.endpoints[0])!=="[[0,0],[1,1]]") throw new Error("single vector path was not classified safely");
function filledStroke(opacity) {
  const fill = { matchName: "ADBE Vector Graphic - Fill", property: key => key === "ADBE Vector Fill Opacity" ? { value: opacity } : null };
  const root = group("ADBE Root Vectors Group", [singleShape.property(1), singleShape.property(2), fill]);
  return shapeProfile({ property: key => key === "ADBE Root Vectors Group" ? root : null });
}
if (!filledStroke(0).singlePath || !filledStroke(100).singlePath) throw new Error("single stroked path with a fill should remain eligible for an isolated path overlay");
let hiddenFillOpacity = 100;
const fillToHide = { matchName: "ADBE Vector Graphic - Fill", property: key => key === "ADBE Vector Fill Opacity" ? { setValue: value => { hiddenFillOpacity = value; } } : null };
const fillRoot = group("ADBE Root Vectors Group", [fillToHide]);
if (hideShapeFills({ property: key => key === "ADBE Root Vectors Group" ? fillRoot : null }) !== 1 || hiddenFillOpacity !== 0) throw new Error("path overlay retained an opaque shape fill");
const transform = {
  "ADBE Position": { dimensionsSeparated: true, getSeparationFollower: i => ({ value: i ? 400 : 300 }) },
  "ADBE Anchor Point": { value: [50, 60] },
  "ADBE Scale": { value: [100, 100, 100] },
  "ADBE Rotate Z": { value: 0 },
  "ADBE Opacity": { value: 100 }
};
const separated = geometry({
  property: key => key === "ADBE Transform Group" ? { property: name => transform[name] } : null,
  sourceRectAtTime: () => ({ left: 0, top: 0, width: 100, height: 80 })
});
if (!separated || separated.x !== 250 || separated.y !== 340) throw new Error("separated position coordinates were not included in layer geometry");
const mirrored = geometry({
  property: key => key === "ADBE Transform Group" ? { property: name => ({
    "ADBE Position": { value: [300, 400] }, "ADBE Anchor Point": { value: [50, 60] },
    "ADBE Scale": { value: [-100, 100, 100] }, "ADBE Rotate Z": { value: 0 }, "ADBE Opacity": { value: 100 }
  })[name] } : null,
  sourceRectAtTime: () => ({ left: 0, top: 0, width: 100, height: 80 })
});
if (!mirrored || mirrored.sx !== -1 || JSON.stringify(box({left: 0, top: 0, width: 100, height: 80}, mirrored.x, mirrored.y, mirrored.sx, mirrored.sy, 1000, 1000)) !== "[0.25,0.34,0.1,0.08]") throw new Error("mirrored layer bounds lost the arrow direction or location");
const hex = panelOutline(120, 160, 0, "hexagon");
if (!hex.closed || hex.vertices.length !== 6 || hex.vertices[0][0] !== 0 || hex.vertices[0][1] !== -80) throw new Error("hexagon frame geometry did not preserve its six-sided outline");
const exactBounds = outlineBounds({ row: { id: 73, frameBounds: [.1, .2, .8, .6] } }, { boundsById: { "73": [.12, .18, .74, .63] } });
if (JSON.stringify(exactBounds) !== JSON.stringify([.12, .18, .74, .63])) throw new Error("per-layer alpha bounds were not preferred for a frame overlay");

const masks = [];
const maskLayer = { enabled: true, property: key => key === "ADBE Mask Parade" ? { addProperty: () => {
  const mask = { property: name => name === "ADBE Mask Shape" ? { setValue: value => { mask.shape = value; } } :
    name === "ADBE Mask Feather" ? { setValue: value => { mask.feather = value; } } : null };
  masks.push(mask);
  return mask;
} } : null };
const traceItem = { g: { left: 10, top: 20, width: 100, height: 80 } };
const cutoutResult = isolateTraceSource(maskLayer, traceItem, {
  sourceMode: "cutout", cutout: [[.1, .2], [.5, .2], [.4, .7]]
});
if (cutoutResult !== "cutout" || maskLayer.enabled !== true || masks[0].maskMode !== "subtract" ||
    JSON.stringify(masks[0].shape.vertices) !== JSON.stringify([[20, 36], [60, 36], [50, 76]]) ||
    JSON.stringify(masks[0].feather) !== JSON.stringify([0, 0])) throw new Error("mixed-layer cutout did not preserve the rest of the raster source");
const multiCutoutResult = isolateTraceSource(maskLayer, traceItem, {
  sourceMode: "cutout", cutouts: [
    [[.1, .2], [.3, .2], [.3, .4], [.1, .4]],
    [[.7, .2], [.9, .2], [.9, .4], [.7, .4]]
  ]
});
if (multiCutoutResult !== "cutout" || masks.length !== 3 ||
    JSON.stringify(masks[1].shape.vertices) !== JSON.stringify([[20, 36], [40, 36], [40, 52], [20, 52]]) ||
    JSON.stringify(masks[2].shape.vertices) !== JSON.stringify([[80, 36], [100, 36], [100, 52], [80, 52]]))
  throw new Error("disconnected source motifs did not receive separate local cutouts");
const isolatedLayer = { enabled: true };
if (isolateTraceSource(isolatedLayer, traceItem, { sourceMode: "layer" }) !== "layer" || isolatedLayer.enabled !== false)
  throw new Error("isolated source was not hidden after redraw");
const timing = controls.timing({ id: 1, name: "root" }, { containingComp: { id: 1 } }, false);
if (!timing.includes(controls.globalSyncName) || !timing.includes(".5?0:")) throw new Error("master sync switch is not wired into every loop delay");

const taperValues = {};
const taperNames = [
  "ADBE Vector Taper Start Width", "ADBE Vector Taper End Width",
  "ADBE Vector Taper Start Length", "ADBE Vector Taper End Length",
  "ADBE Vector Taper Start Ease", "ADBE Vector Taper End Ease"
];
const taper = { property: key => taperNames.includes(key) ? {
  matchName: key, setValue: value => { taperValues[key] = value; }
} : null };
const stroke = { matchName: "ADBE Vector Graphic - Stroke", property: key =>
  key === "ADBE Vector Stroke Taper" ? taper : null };
const contents = group("ADBE Root Vectors Group", [stroke]);
taperStroke({ property: key => key === "ADBE Root Vectors Group" ? contents : null });
if (taperValues["ADBE Vector Taper Start Width"] !== 0 ||
    taperValues["ADBE Vector Taper End Width"] !== 0 ||
    taperValues["ADBE Vector Taper Start Length"] !== 10 ||
    taperValues["ADBE Vector Taper End Length"] !== 10) throw new Error("taper setup does not produce pointed ends");
const tracedTaperValues = {};
const tracedTaper = { matchName: "ADBE Vector Graphic - Stroke", property: key => key === "ADBE Vector Stroke Taper" ? {
  property: name => ({ setValue: value => { tracedTaperValues[name] = value; } })
} : null };
const tracedBody = group("ADBE Vectors Group", [tracedTaper]);
taperStrokeGroup({ property: key => key === "ADBE Vectors Group" ? tracedBody : null });
if (tracedTaperValues["ADBE Vector Taper Start Width"] !== 0 ||
    tracedTaperValues["ADBE Vector Taper End Width"] !== 0) throw new Error("traced bitmap shaft did not receive pointed ends");
const title = { row: { flags: ["protect"], k: "bitmap", n: "IP Fault Mgmt: AI-Powered Network O&M", b: [.02, .04, .70, .04] } };
const titleSweep = { fx: "SWEEP", mode: "light", surface: "title" };
if (!motionTargetAllowed(title, titleSweep)) throw new Error("independent protected title sweep was blocked");
if (motionTargetAllowed({ row: { flags: ["protect"], k: "bitmap", n: "KPI value", b: [.02, .04, .70, .04] } }, titleSweep)) throw new Error("protected value was allowed to sweep");
if (motionTargetAllowed({ row: { flags: ["matte"], k: "bitmap", n: "title", b: [.02, .04, .70, .04] } }, titleSweep)) throw new Error("non-protect flag was allowed");
if (!motionTargetAllowed({ row: { flags: ["protect"], k: "bitmap", n: "卡片边框", b: [.2, .2, .3, .2] } }, { fx: "SWEEP", mode: "frame", frame: {} })) throw new Error("confirmed protected frame overlay was blocked");
const sharedPanel = { row: { flags: ["shared"], k: "comp", n: "预合成卡片", b: [.2, .2, .3, .2] } };
if (!motionTargetAllowed(sharedPanel, { fx: "SWEEP", mode: "frame", frame: {} })) throw new Error("per-instance shared-comp frame overlay was blocked");
if (!motionTargetAllowed(sharedPanel, { fx: "SWEEP", mode: "light", surface: "group" })) throw new Error("explicit coherent group surface sweep was blocked");
if (motionTargetAllowed(sharedPanel, { fx: "WAVE", mode: "trace" })) throw new Error("a shared icon without an isolated source trace was allowed to invent waves");
if (!motionTargetAllowed(sharedPanel, { fx: "SWEEP", mode: "signal", reviewed: true })) throw new Error("reviewed directional flow on a shared arrow component was blocked");
if (motionTargetAllowed(sharedPanel, { fx: "SWEEP", mode: "signal" })) throw new Error("an unreviewed shared component was allowed to flow");
const protectedUnderline = { row: { flags: ["protect"], k: "bitmap", lineCandidate: true, n: "主标题下的装饰线" } };
if (!motionTargetAllowed(protectedUnderline, { fx: "SWEEP", mode: "signal", reviewed: true })) throw new Error("a reviewed isolated title underline was blocked");
if (motionTargetAllowed(protectedUnderline, { fx: "SWEEP", mode: "signal" })) throw new Error("a protected underline was allowed without visual review");
if (!motionTargetAllowed({ row: { flags: ["protect"], k: "bitmap", n: "标题下划线" } },
  { fx: "SWEEP", mode: "signal", reviewed: true, reviewedLine: true }))
  throw new Error("compiled title-line review was not available to the fresh AE scan");
const cutoutTrace = { reviewed: true, isolated: true, hideSource: true, sourceMode: "cutout", preserveRest: true, clearOfProtected: true };
if (!motionTargetAllowed({ row: { flags: ["protect"], k: "bitmap", n: "说明旁的图形" } }, { fx: "WAVE", mode: "trace", trace: cutoutTrace }))
  throw new Error("reviewed bitmap cutout could not preserve other pixels in a mixed layer");
if (!motionTargetAllowed({ row: { flags: ["protect"], k: "bitmap", n: "说明旁的箭头虚线" } }, { fx: "SWEEP", mode: "dash", trace: cutoutTrace }))
  throw new Error("reviewed bitmap dash cutout was blocked");
if (motionTargetAllowed({ row: { flags: ["protect"], k: "text", n: "说明文字" } }, { fx: "WAVE", mode: "trace", trace: cutoutTrace }))
  throw new Error("cutout route was allowed to replace an editable text layer");
if (shouldHideShapeFills({ trace: { reviewed: true, isolated: true, hideSource: true } })) throw new Error("trace arrowhead fill would be hidden with the shaft");
if (!shouldHideShapeFills({ fx: "SWEEP", mode: "dash" })) throw new Error("native line fill hiding changed unexpectedly");
if (motionTargetAllowed(sharedPanel, { fx: "SWEEP", mode: "light", surface: "title" })) throw new Error("shared comp was treated as an independent title");
if (!motionTargetAllowed({ row: { flags: ["rotated"], k: "stroke", n: "垂直箭头线" } }, { fx: "SWEEP", mode: "path" })) throw new Error("safe rotated path flow was blocked");
const tracedBitmapPath = { reviewed: true, isolated: true, hideSource: true, sourceMode: "layer" };
if (!motionTargetAllowed({ row: { k: "bitmap", n: "原有折线箭头" } },
  { fx: "SWEEP", mode: "path", trace: tracedBitmapPath })) throw new Error("reviewed bitmap arrow path could not be reconstructed");
if (motionTargetAllowed({ row: { flags: ["protect"], k: "bitmap", n: "文字旁的原有箭头" } },
  { fx: "SWEEP", mode: "path", trace: tracedBitmapPath })) throw new Error("protected mixed artwork was allowed to disappear without a cutout");
process.stdout.write("PASS dash classification, pointed taper, reviewed bitmap path redraw, arrowhead preservation, directional signal, protected-title gates, efficient loop sampling, and neutral-frame matching\n");
