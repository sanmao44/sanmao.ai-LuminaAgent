import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
import { createTsRequire } from "./ts-require.mjs";

const videoMode = createTsRequire(process.cwd())("./lib/canvas/video-mode");
const videoReferenceSync = createTsRequire(process.cwd())("./lib/canvas/video-reference-sync");
const canvasVideoLoader = createTsRequire(process.cwd(), {
  "../creation/settings": {
    resolveAvailableCreationModel: (settings, runtime) => ({
      model: runtime?.models?.find((model) => model.id === settings.model) || null,
    }),
  },
  "@/lib/creation/settings": {
    normalizeCreationSettings: (_kind, value) => ({
      kind: "video",
      model: "muse-video",
      inputMode: "text",
      ...(value && typeof value === "object" && !Array.isArray(value) ? value : {}),
    }),
  },
});
const cangyuanVideoReferenceSync = canvasVideoLoader("./lib/canvas/video-reference-sync");
const canvasReferences = createTsRequire(process.cwd())("./lib/canvas/references");
const canvasInputRoles = createTsRequire(process.cwd())("./lib/canvas/input-roles");
const canvasModel = createTsRequire(process.cwd())("./lib/canvas/model");
const { buildCangyuanVideoPayload, getCangyuanVideoModelProfile } = createTsRequire(process.cwd())("./lib/cangyuan-video-capabilities");

const component = (await readFile(
  new URL("../components/canvas/CanvasWorkspace.tsx", import.meta.url),
  "utf8",
)).concat("\n", await readFile(
  new URL("../components/canvas/CanvasNodeCard.tsx", import.meta.url),
  "utf8",
));
const mediaPlayback = await readFile(
  new URL("../components/canvas/useCanvasMediaPlayback.ts", import.meta.url),
  "utf8",
);
const mediaCard = await readFile(
  new URL("../components/canvas/CanvasMediaNodeCard.tsx", import.meta.url),
  "utf8",
);
const styles = await readFile(
  new URL("../app/canvas.css", import.meta.url),
  "utf8",
);
const mediaNodeStyles = await readFile(
  new URL("../app/canvas-media-node.css", import.meta.url),
  "utf8",
);
const types = await readFile(
  new URL("../lib/canvas/types.ts", import.meta.url),
  "utf8",
);
const mediaUrl = new URL("../lib/canvas/media.ts", import.meta.url);
const compiled = ts.transpileModule(await readFile(mediaUrl, "utf8"), {
  compilerOptions: {
    module: ts.ModuleKind.ESNext,
    target: ts.ScriptTarget.ES2022,
  },
  fileName: mediaUrl.pathname,
}).outputText;
const media = await import(
  `data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`,
);

test("formats loaded video durations without showing invalid values", () => {
  assert.equal(media.formatCanvasVideoDuration(6200), "6.2s");
  assert.equal(media.formatCanvasVideoDuration(90500), "1:30");
  assert.equal(media.formatCanvasVideoDuration(0), "");
  assert.equal(media.formatCanvasVideoDuration(Number.NaN), "");
});

test("video canvas cards expose a persistent visual and accessible distinction", () => {
  assert.match(types, /durationMs\?: number/);
  assert.match(component, /formatCanvasVideoDuration\(data\.durationMs\)/);
  assert.match(mediaCard, /className=\{`canvas-media-card\$\{data\.kind === "video" \? " video" : data\.kind === "audio" \? " audio" : ""\}`\}/);
  assert.match(mediaCard, /className="canvas-video-mark"/);
  assert.match(mediaCard, /▶ 视频\{videoDuration \? ` · \$\{videoDuration\}` : ""\}/);
  assert.match(mediaCard, /className=\{`canvas-video-play/);
  assert.match(mediaCard, /title=\{videoControlLabel\}/);
  assert.match(mediaCard, /aria-label=\{`\$\{videoControlLabel\}/);
  assert.match(mediaCard, /onClick=\{toggleVideoPlayback\}/);
  assert.match(mediaPlayback, /video\.play\(\)/);
  assert.match(mediaPlayback, /video\.pause\(\)/);
  assert.match(mediaPlayback, /video\.ended/);
  const playButtonStart = mediaCard.indexOf("className={`canvas-video-play");
  const playButtonEnd = mediaCard.indexOf("</button>", playButtonStart);
  assert.ok(playButtonStart >= 0 && playButtonEnd > playButtonStart);
  assert.doesNotMatch(mediaCard.slice(playButtonStart, playButtonEnd), /onPreview\(\)/);
  assert.match(mediaCard, /<svg viewBox="0 0 24 24" aria-hidden="true">/);
  assert.match(mediaCard, /aria-label=\{`视频预览\$\{videoDuration/);
  assert.match(mediaCard, /className="canvas-image-resolution canvas-video-resolution"/);
  assert.match(mediaCard, /title=\{`视频分辨率 \$\{videoResolution\}`\}/);
  assert.match(mediaCard, /mediaFooterStatus/);
  assert.match(component, /\u89c6\u9891\u751f\u6210\u7ed3\u679c/);
  assert.match(component, /\u89c6\u9891\u751f\u6210\u5931\u8d25/);
  assert.match(mediaNodeStyles, /\.canvas-media-card\.video\{/);
  assert.match(mediaNodeStyles, /\.canvas-media-card\{[^}]*display:flex;flex-direction:column/);
  assert.match(mediaNodeStyles, /\.canvas-media-stage\{[^}]*height:auto;flex:1 1 auto/);
  assert.match(mediaNodeStyles, /\.canvas-video-mark\{[^}]*border-radius:999px/);
  assert.match(styles, /\.canvas-node-footer em\.video-status\{/);
  assert.match(styles, /\.canvas-video-resolution\{[^}]*border-color:rgba\(147,197,253/);
});

test("video canvas input mode supports automatic locking and restoration", () => {
  assert.match(types, /videoInputModeAuto\?: boolean/);
  assert.match(types, /videoInputModeLocked\?: boolean/);
  assert.match(component, /恢复自动/);
  assert.match(component, /preferredCanvasVideoInputModeForImageCount/);
  assert.match(component, /syncCanvasVideoReferences/);
  assert.doesNotMatch(component, /const lockVideoMode =/);
  const node = {
    id: "video-1",
    type: "media",
    x: 0,
    y: 0,
    data: { kind: "video", videoInputModeAuto: true, videoInputModeLocked: false },
  };
  const document = { version: "1", nodes: [node], groups: [], edges: [], camera: { x: 0, y: 0, zoom: 1 } };
  const locked = videoMode.updateCanvasVideoModeAuto(document, "video-1", false);
  assert.equal(locked.nodes[0].data.videoInputModeAuto, false);
  assert.equal(locked.nodes[0].data.videoInputModeLocked, true);
  assert.equal(document.nodes[0].data.videoInputModeAuto, true);

  const restored = videoMode.updateCanvasVideoModeAuto(locked, "video-1", true);
  assert.equal(restored.nodes[0].data.videoInputModeAuto, true);
  assert.equal(restored.nodes[0].data.videoInputModeLocked, false);
});

function createCangyuanVideoReferenceFixture({
  automatic,
  inputMode = "first-frame",
  modelRawId = "mu1-muse-video",
  referenceKinds = ["image"],
}) {
  const mediaNames = { image: "reference", video: "source", audio: "soundtrack" };
  const extensions = { image: "png", video: "mp4", audio: "wav" };
  const sourceNodes = referenceKinds.map((kind, index) => ({
    id: `reference-${kind}-${index}`,
    type: "media",
    x: 0,
    y: index * 100,
    data: {
      kind,
      url: `https://assets.example/${mediaNames[kind]}.${extensions[kind]}`,
    },
  }));
  const video = {
    id: "video-target",
    type: "media",
    x: 0,
    y: 0,
    data: {
      kind: "video",
      url: "https://assets.example/generated.mp4",
      params: { kind: "video", model: "video-target", inputMode },
      videoInputModeAuto: automatic,
      referenceOrder: sourceNodes.map((reference) => reference.id),
    },
  };
  const document = {
    version: "1",
    nodes: [...sourceNodes, video],
    groups: [],
    edges: sourceNodes.map((reference, index) => ({
      id: `${reference.id}-edge`,
      source: reference.id,
      target: video.id,
      order: index,
      inputRole: reference.data.kind === "image" ? "first-frame" : reference.data.kind,
    })),
    camera: { x: 0, y: 0, zoom: 1 },
  };
  const runtime = {
    models: [{ id: "video-target", rawId: modelRawId, providerId: "cangyuan", capabilities: ["video-generate"] }],
    providers: [{ id: "cangyuan", platform: "cangyuan", videoTransport: "cangyuan-videos" }],
  };
  const synchronized = cangyuanVideoReferenceSync.syncCanvasVideoReferences(document, runtime);
  const target = synchronized.nodes.find((node) => node.id === video.id);
  const profile = getCangyuanVideoModelProfile(modelRawId);
  const resolvedInputs = canvasReferences.resolveCanvasVideoInputs(
    canvasModel.incomingReferences(synchronized, video.id),
    target.data.params.inputMode,
    canvasInputRoles.canvasInputRolesForTarget(synchronized, video.id),
    {
      maxReferenceImages: profile?.maxReferenceImages ?? 16,
      maxReferenceVideos: profile?.maxReferenceVideos ?? 10,
      maxAudios: profile?.maxReferenceAudios ?? 10,
      supportsAudio: Boolean(profile?.supportsReferenceAudios),
    },
  );
  const input = {
    prompt: "animate the connected reference",
    ...(resolvedInputs.referenceImages.length
      ? { referenceImages: resolvedInputs.referenceImages.map((node) => node.data.url) }
      : {}),
    ...(resolvedInputs.firstFrame ? { firstFrame: resolvedInputs.firstFrame.data.url } : {}),
    ...(resolvedInputs.lastFrame ? { lastFrame: resolvedInputs.lastFrame.data.url } : {}),
    ...(resolvedInputs.referenceVideos.length
      ? {
          referenceVideos: resolvedInputs.referenceVideos.map((node) => node.data.url),
          referenceVideo: resolvedInputs.referenceVideos[0].data.url,
        }
      : {}),
    ...(resolvedInputs.audios.length ? { audios: resolvedInputs.audios.map((node) => node.data.url) } : {}),
  };
  return { synchronized, target, payload: buildCangyuanVideoPayload(modelRawId, input) };
}

test("automatic Muse reference synchronization submits connected images in the provider reference field", () => {
  const result = createCangyuanVideoReferenceFixture({ automatic: true });
  assert.equal(result.target.data.params.inputMode, "reference");
  assert.equal(result.synchronized.edges[0].inputRole, "reference-image");
  assert.deepEqual(result.payload.reference_image_urls, ["https://assets.example/reference.png"]);
  assert.equal("first_image_url" in result.payload, false);
});

test("automatic Gemini reference synchronization does not downgrade an image to first-frame or text", () => {
  const result = createCangyuanVideoReferenceFixture({ automatic: true, modelRawId: "gf1-gemini-omni-1.2-flash" });
  assert.equal(result.target.data.params.inputMode, "reference");
  assert.deepEqual(result.payload.reference_image_urls, ["https://assets.example/reference.png"]);
  assert.equal("first_image_url" in result.payload, false);
});

test("manually selected Muse first-frame mode continues to use the provider first-frame field", () => {
  const result = createCangyuanVideoReferenceFixture({ automatic: false, inputMode: "first-frame" });
  assert.equal(result.target.data.params.inputMode, "first-frame");
  assert.equal(result.synchronized.edges[0].inputRole, "first-frame");
  assert.equal(result.payload.first_image_url, "https://assets.example/reference.png");
  assert.equal("reference_image_urls" in result.payload, false);
});

test("automatic mixed canvas references preserve every media type in the Cangyuan request", () => {
  const result = createCangyuanVideoReferenceFixture({
    automatic: true,
    modelRawId: "sd10-seedance-2.0",
    referenceKinds: ["image", "video", "audio"],
  });

  assert.equal(result.target.data.params.inputMode, "reference");
  assert.deepEqual(result.payload.reference_image_urls, ["https://assets.example/reference.png"]);
  assert.deepEqual(result.payload.reference_videos, ["https://assets.example/source.mp4"]);
  assert.deepEqual(result.payload.reference_audios, ["https://assets.example/soundtrack.wav"]);
  assert.equal("first_image_url" in result.payload, false);
});

test("video reference synchronization hydrates legacy generation params", () => {
  const node = {
    id: "video-1",
    type: "media",
    x: 0,
    y: 0,
    data: { kind: "video", generation: { params: { kind: "video", inputMode: "frames" } } },
  };
  assert.equal(videoMode.videoParamsForCanvasNode(node, null).inputMode, "frames");
  const document = { version: "1", nodes: [node], groups: [], edges: [], camera: { x: 0, y: 0, zoom: 1 } };
  assert.equal(videoMode.updateCanvasVideoMode(document, "video-1", "reference", null).nodes[0].data.params.inputMode, "reference");
  assert.doesNotMatch(component, /target\.data\.kind !== "video" \|\|[\s\S]{0,160}!target\.data\.params/);
  const synchronized = videoReferenceSync.syncCanvasVideoReferences(document, null);
  assert.equal(synchronized.nodes[0].data.params.inputMode, "text");
  assert.equal(synchronized.nodes[0].data.generation.params.inputMode, "text");
});
