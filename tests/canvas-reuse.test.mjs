import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
import { createTsRequire } from "./ts-require.mjs";

async function loadReferenceDrafts() {
  const sourceUrl = new URL("../lib/canvas/reference-drafts.ts", import.meta.url);
  const source = await readFile(sourceUrl, "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    fileName: sourceUrl.pathname,
  }).outputText.replace(
    /^import \{ isCanvasReferenceableNode \} from [^\n]+;\s*$/m,
    'const isCanvasReferenceableNode = (node) => Boolean(node && (node.type === "media" || node.type === "upscale") && node.data?.kind && node.data?.url);',
  );
  return import(`data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`);
}

const reuse = createTsRequire(process.cwd())("./lib/canvas/reuse");
const referenceDrafts = await loadReferenceDrafts();

function reference(id, url = `data:image/png;base64,${id}`) {
  return { id, kind: "image", url, name: id, origin: "node", nodeId: id };
}

test("adds, deduplicates, removes and reorders draft references without mutating the source array", () => {
  const initial = [reference("one"), reference("two")];
  const result = reuse.addReferenceDrafts(initial, [reference("two"), reference("three")]);
  assert.deepEqual(result.added.map((item) => item.id), ["three"]);
  assert.deepEqual(result.references.map((item) => item.id), ["one", "two", "three"]);
  assert.deepEqual(initial.map((item) => item.id), ["one", "two"]);
  assert.deepEqual(reuse.removeReferenceDraft(result.references, "two").map((item) => item.id), ["one", "three"]);
  assert.deepEqual(reuse.reorderReferenceDrafts(result.references, 2, 0).map((item) => item.id), ["three", "one", "two"]);
});

test("caps new references at sixteen and keeps existing order", () => {
  const initial = Array.from({ length: 15 }, (_, index) => reference(`old-${index}`));
  const result = reuse.addReferenceDrafts(initial, [reference("new-1"), reference("new-2")]);
  assert.equal(result.references.length, 16);
  assert.deepEqual(result.references.slice(-1).map((item) => item.id), ["new-1"]);
  assert.deepEqual(result.rejected.map((item) => item.id), ["new-2"]);
});

test("clones a reuse draft including all parameter fields and reference metadata", () => {
  const draft = {
    sourceNodeId: "output-1",
    kind: "image",
    prompt: "保持主体，替换背景",
    params: {
      kind: "image",
      model: "image-model",
      aspect: "16:9",
      customAspectWidth: 16,
      customAspectHeight: 9,
      sizeMode: "custom",
      resolution: "4K",
      width: 1920,
      height: 1080,
      count: 3,
      quality: "high",
      outputFormat: "png",
      backgroundMode: "auto",
      upscaleScale: 2,
      upscaleTarget: "auto",
      upscaleSeed: 42,
      upscaleColorCorrection: "wavelet",
      upscaleAlgorithm: "lanczos",
      mask: { assetId: "mask-1", url: "data:image/png;base64,mask" },
    },
    references: [reference("one")],
    operation: "generate",
    dirty: false,
  };
  const copy = reuse.cloneReuseDraft(draft);
  assert.deepEqual(copy, draft);
  assert.notEqual(copy, draft);
  assert.notEqual(copy.params, draft.params);
  assert.notEqual(copy.references, draft.references);
  copy.references[0].name = "changed";
  assert.equal(draft.references[0].name, "one");
});

test("creates a reuse draft from a completed media node using saved generation parameters", () => {
  const node = {
    id: "output-1",
    type: "media",
    x: 0,
    y: 0,
    data: {
      kind: "video",
      url: "/video.mp4",
      generation: {
        kind: "video",
        prompt: "夜晚沙漠中的骆驼",
        params: { kind: "video", model: "video-model", operation: "extend", inputMode: "reference", duration: 5, aspect: "16:9", resolution: "720p", audio: true },
      },
    },
  };
  const draft = reuse.reuseDraftFromNode(node, [reference("ref-1")]);
  assert.equal(draft.sourceNodeId, "output-1");
  assert.equal(draft.prompt, "夜晚沙漠中的骆驼");
  assert.equal(draft.operation, "extend");
  assert.equal(draft.params.audio, true);
  assert.equal(draft.references[0].nodeId, "ref-1");
});

test("creates a reuse draft for an uploaded media node using fallback parameters", () => {
  const node = {
    id: "upload-1",
    type: "media",
    x: 0,
    y: 0,
    data: { kind: "image", url: "/uploaded.png", name: "上传图片" },
  };
  const fallback = {
    kind: "image",
    model: "image-model",
    aspect: "16:9",
    customAspectWidth: 16,
    customAspectHeight: 9,
    sizeMode: "system",
    resolution: "2K",
    width: 1024,
    height: 576,
    count: 2,
    quality: "high",
    outputFormat: "png",
    backgroundMode: "auto",
    upscaleScale: 2,
    upscaleTarget: "auto",
    upscaleSeed: 42,
    upscaleColorCorrection: "wavelet",
    upscaleAlgorithm: "lanczos",
  };
  const draft = reuse.reuseDraftFromNode(node, [], fallback);
  assert.equal(draft.sourceNodeId, "upload-1");
  assert.equal(draft.params.aspect, "16:9");
  assert.equal(draft.params.count, 2);
  assert.equal(draft.prompt, "");
});

test("creates a normal image-generation draft from a completed upscale result", () => {
  const node = {
    id: "upscale-1",
    type: "upscale",
    x: 0,
    y: 0,
    data: { kind: "image", url: "/upscaled.png", status: "completed", params: { kind: "upscale", scale: 4 } },
  };
  const fallback = {
    kind: "image",
    model: "image-model",
    aspect: "1:1",
    sizeMode: "system",
    resolution: "2K",
    width: 1024,
    height: 1024,
    count: 1,
    quality: "high",
    outputFormat: "png",
    backgroundMode: "auto",
    mask: { url: "/stale-mask.png" },
  };

  const draft = reuse.reuseDraftFromNode(node, [], fallback);

  assert.equal(draft.sourceNodeId, "upscale-1");
  assert.equal(draft.kind, "image");
  assert.equal(draft.operation, "generate");
  assert.deepEqual(draft.references, []);
  assert.equal(draft.params.model, "image-model");
  assert.equal(draft.params.mask, undefined);
  assert.equal(reuse.canvasReuseUsesSourceImage(draft), false);
  assert.equal(reuse.canvasReuseUsesSourceImage({ ...draft, operation: "edit" }), true);
  assert.equal(reuse.canvasReuseUsesSourceImage({ ...draft, operation: "edit" }, false), false);
  assert.equal(reuse.canvasReuseUsesSourceImage(draft, true), true);
});

test("does not create an image draft from a running or failed upscale result", () => {
  const makeNode = (status) => ({
    id: `upscale-${status}`,
    type: "upscale",
    x: 0,
    y: 0,
    data: { kind: "image", url: "/stale-output.png", status },
  });
  const fallback = { kind: "image", model: "auto" };

  assert.equal(reuse.reuseDraftFromNode(makeNode("running"), [], fallback), null);
  assert.equal(reuse.reuseDraftFromNode(makeNode("failed"), [], fallback), null);
  assert.equal(reuse.reuseDraftFromNode(makeNode("completed"), [], { kind: "video" }), null);
});

test("ignores invalid source nodes instead of creating a destructive partial draft", () => {
  assert.equal(reuse.reuseDraftFromNode({ id: "prompt", type: "prompt", x: 0, y: 0, data: { text: "hello" } }, []), null);
  assert.equal(reuse.reuseDraftFromNode({ id: "media", type: "media", x: 0, y: 0, data: { kind: "image", url: "/image.png" } }, []), null);
});

test("projects prompt, generator, and media nodes into one reference contract", () => {
  const isReferenceable = (node) => Boolean(
    node && (node.type === "media" || node.type === "upscale") && node.data.kind && node.data.url,
  );
  const prompt = { id: "prompt-1", type: "prompt", data: { text: "  上下文  ", role: "Agent 回复" } };
  const generator = { id: "generator-1", type: "generator", data: { prompt: "  变体提示  " } };
  const image = { id: "image-1", type: "media", data: { kind: "image", url: "/image.png", name: "原图", mimeType: "image/png" } };
  const audio = { id: "audio-1", type: "media", data: { kind: "audio", url: "/audio.mp3" } };
  assert.deepEqual(referenceDrafts.createCanvasReferenceDraft(prompt, isReferenceable), {
    id: "node-ref:prompt-1",
    nodeId: "prompt-1",
    kind: "text",
    text: "上下文",
    mimeType: "text/plain;charset=utf-8",
    name: "Agent 回复",
    origin: "node",
  });
  assert.equal(referenceDrafts.createCanvasReferenceDraft(generator, isReferenceable).text, "变体提示");
  assert.equal(referenceDrafts.createCanvasReferenceDraft(image, isReferenceable).url, "/image.png");
  assert.equal(referenceDrafts.createCanvasReferenceDraft(audio, isReferenceable).kind, "audio");
  assert.equal(referenceDrafts.isCanvasReferencePickerCandidate(prompt), true);
  assert.equal(referenceDrafts.isCanvasReferencePickerCandidate(image), true);
  assert.equal(referenceDrafts.isCanvasReferencePickerCandidate(audio), true);
  assert.equal(referenceDrafts.isCanvasReferencePickerCandidate({ id: "empty", type: "media", data: { kind: "image" } }), false);
  assert.deepEqual(referenceDrafts.createCanvasReferenceRecords([image, image, audio, prompt], isReferenceable), [
    { id: "image-1", kind: "image", name: "原图", url: "/image.png", mimeType: "image/png" },
    { id: "prompt-1", kind: "text", name: "Agent 回复", url: "", text: "上下文", mimeType: "text/plain;charset=utf-8" },
  ]);
});
