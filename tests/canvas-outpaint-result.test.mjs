import assert from "node:assert/strict";
import test from "node:test";
import { createTsRequire } from "./ts-require.mjs";

const originalRect = { x: 200, y: 100, width: 1000, height: 700 };

function outpaintOperation(overrides = {}) {
  return {
    operation: "outpaint",
    sourceNodeId: "original-image",
    inputWidth: 1000,
    inputHeight: 700,
    outputWidth: 1500,
    outputHeight: 1000,
    sourceRect: { ...originalRect },
    params: { left: 200, top: 100, right: 300, bottom: 200 },
    ...overrides,
  };
}

function resultNode(operation = outpaintOperation()) {
  return {
    id: "outpaint-result",
    type: "media",
    data: {
      kind: "image",
      imageOperation: operation,
      generation: { reuseSourceNodeId: "padded-image", parentNodeId: "padded-image" },
    },
  };
}

function documentWithSource(url = "/padded.png") {
  return { nodes: [{ id: "padded-image", type: "media", data: { url } }] };
}

function harness(t, imageSizes = {}) {
  const loaded = [];
  const images = new Map(Object.entries({
    "/padded.png": { naturalWidth: 1500, naturalHeight: 1000 },
    "/generated.png": { naturalWidth: 3000, naturalHeight: 2000 },
    ...imageSizes,
  }).map(([url, size]) => [url, { ...size, url }]));
  const operations = createTsRequire(process.cwd(), {
    "./image-operations": {
      CANVAS_IMAGE_OPERATION_MAX_EDGE: 6144,
      async loadCanvasOperationImage(url) {
        loaded.push(url);
        const image = images.get(url);
        if (!image) throw new Error(`Missing test image: ${url}`);
        return image;
      },
    },
  })("./lib/canvas/outpaint-result");
  const canvases = [];
  let nextCanvasId = 0;
  const previousDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: {
      createElement(tag) {
        assert.equal(tag, "canvas");
        const calls = [];
        const context = {
          globalCompositeOperation: "source-over",
          fillRect(...args) {
            calls.push({ kind: "fill", args, color: this.fillStyle, composite: this.globalCompositeOperation });
          },
          createLinearGradient(...coordinates) {
            const gradient = {
              coordinates,
              stops: [],
              addColorStop(offset, color) { this.stops.push({ offset, color }); },
            };
            calls.push({ kind: "gradient", gradient });
            return gradient;
          },
          drawImage(image, ...args) {
            calls.push({
              kind: "draw",
              image,
              args,
              smoothing: this.imageSmoothingEnabled,
              composite: this.globalCompositeOperation,
            });
          },
        };
        const canvas = {
          id: nextCanvasId++,
          width: 0,
          height: 0,
          getContext(kind) { assert.equal(kind, "2d"); return context; },
          toDataURL(type) {
            calls.push({ kind: "data-url", type });
            return `data:${type};base64,canvas-${nextCanvasId - 1}`;
          },
          toBlob(callback, type) {
            calls.push({ kind: "export", type });
            callback(new Blob(["protected-result"], { type }));
          },
        };
        canvases.push({ canvas, context, calls });
        return canvas;
      },
    },
  });
  t.after(() => {
    if (previousDocument) Object.defineProperty(globalThis, "document", previousDocument);
    else delete globalThis.document;
  });
  return { operations, loaded, images, canvases };
}

test("outpaint rectangles support explicit coordinates and legacy margin metadata", (t) => {
  const { operations } = harness(t);
  assert.deepEqual(operations.canvasOutpaintSourceRect(outpaintOperation()), originalRect);
  assert.deepEqual(operations.canvasOutpaintSourceRect(outpaintOperation({ sourceRect: undefined })), originalRect);
  assert.deepEqual(operations.canvasOutpaintSourceRect(outpaintOperation({ params: { left: -99, top: -99 } })), originalRect);
  assert.equal(operations.canvasOutpaintSourceRect(undefined), null);
  assert.equal(operations.canvasOutpaintSourceRect(null), null);
  assert.equal(operations.canvasOutpaintSourceRect({ operation: "crop" }), null);
});

test("outpaint rejects missing, fractional, overflowing, or inconsistent original rectangles", (t) => {
  const { operations } = harness(t);
  const invalid = [
    { inputWidth: 0 },
    { inputHeight: 700.5 },
    { outputWidth: 6145 },
    { outputHeight: 0 },
    { sourceRect: { ...originalRect, x: -1 } },
    { sourceRect: { ...originalRect, y: 0.5 } },
    { sourceRect: { ...originalRect, x: 501 } },
    { sourceRect: { ...originalRect, y: 301 } },
    { sourceRect: { ...originalRect, width: 999 } },
    { sourceRect: { ...originalRect, height: 699 } },
    { sourceRect: undefined, params: { left: 200 } },
  ];
  for (const patch of invalid) {
    assert.throws(() => operations.canvasOutpaintSourceRect(outpaintOperation(patch)), /原图区域信息无效/);
  }
});

test("outpaint separates the provider edit area from the local source-preservation fade", (t) => {
  const providerFixture = harness(t);
  const providerMask = providerFixture.operations.canvasOutpaintProviderMaskDataUrl(outpaintOperation());
  assert.equal(providerMask, "data:image/png;base64,canvas-0");
  const providerCanvas = providerFixture.canvases[0];
  assert.equal(providerCanvas.canvas.width, 1500);
  assert.equal(providerCanvas.canvas.height, 1000);
  assert.deepEqual(providerCanvas.calls[0], {
    kind: "fill",
    args: [326, 226, 748, 448],
    color: "#000000",
    composite: "source-over",
  });
  assert.deepEqual(providerCanvas.calls[1], { kind: "data-url", type: "image/png" });

  const preservationFixture = harness(t);
  const preservationMask = preservationFixture.operations.canvasOutpaintPreservationMaskDataUrl(outpaintOperation());
  assert.equal(preservationMask, "data:image/png;base64,canvas-0");
  const preservationCalls = preservationFixture.canvases[0].calls;
  assert.deepEqual(preservationCalls[0], {
    kind: "fill",
    args: [200, 100, 1000, 700],
    color: "#000000",
    composite: "source-over",
  });
  assert.deepEqual(preservationCalls[1].gradient.coordinates, [200, 0, 1200, 0]);
  assert.deepEqual(preservationCalls[1].gradient.stops, [
    { offset: 0, color: "rgba(255,255,255,0)" },
    { offset: 0.0315, color: "rgba(255,255,255,0.15625)" },
    { offset: 0.063, color: "rgba(255,255,255,0.5)" },
    { offset: 0.0945, color: "rgba(255,255,255,0.84375)" },
    { offset: 0.126, color: "rgba(255,255,255,1)" },
    { offset: 0.874, color: "rgba(255,255,255,1)" },
    { offset: 0.9055, color: "rgba(255,255,255,0.84375)" },
    { offset: 0.937, color: "rgba(255,255,255,0.5)" },
    { offset: 0.9685, color: "rgba(255,255,255,0.15625)" },
    { offset: 1, color: "rgba(255,255,255,0)" },
  ]);
  assert.deepEqual(preservationCalls[3].gradient.coordinates, [0, 100, 0, 800]);
  assert.equal(preservationCalls[2].composite, "destination-in");
  assert.equal(preservationCalls[4].composite, "destination-in");
  assert.deepEqual(preservationCalls.at(-1), { kind: "data-url", type: "image/png" });
});

test("outpaint aspect is reduced or bounded without materially changing the canvas ratio", (t) => {
  const { operations } = harness(t);
  assert.deepEqual(operations.canvasOutpaintAspect(1920, 1080), { width: 16, height: 9 });
  assert.deepEqual(operations.canvasOutpaintAspect(1500, 1000), { width: 3, height: 2 });
  for (const [width, height] of [[4093, 2731], [2731, 4093], [6143, 3001]]) {
    const aspect = operations.canvasOutpaintAspect(width, height);
    assert.ok(Number.isInteger(aspect.width) && aspect.width >= 1 && aspect.width <= 999);
    assert.ok(Number.isInteger(aspect.height) && aspect.height >= 1 && aspect.height <= 999);
    assert.ok(Math.abs(aspect.width / aspect.height - width / height) / (width / height) < 0.005);
  }
  for (const [width, height] of [[0, 10], [10, -1], [1.5, 10], [NaN, 10], [10, Infinity]]) {
    assert.throws(() => operations.canvasOutpaintAspect(width, height), /目标尺寸无效/);
  }
});

test("outpaint keeps the source core exact and feathers only a narrow band at all four edges", async (t) => {
  const fixture = harness(t);
  assert.equal(fixture.operations.canvasOutpaintFeatherWidth(originalRect), 14);
  assert.equal(fixture.operations.canvasOutpaintFeatherWidth({ x: 0, y: 0, width: 128, height: 128 }), 3);
  assert.equal(fixture.operations.canvasOutpaintFeatherWidth({ x: 0, y: 0, width: 8, height: 8 }), 1);
  const result = await fixture.operations.compositeCanvasOutpaintResult(
    "/padded.png", "/generated.png", outpaintOperation(),
  );
  assert.deepEqual(result.size, { width: 1500, height: 1000 });
  assert.deepEqual(result.sourceRect, originalRect);
  assert.equal(result.blob.type, "image/png");
  const { canvas, calls } = fixture.canvases[0];
  assert.equal(canvas.width, 1500);
  assert.equal(canvas.height, 1000);
  assert.equal(calls[0].kind, "fill");
  assert.deepEqual(calls[0].args, [0, 0, 1500, 1000]);
  assert.equal(calls[1].image, fixture.images.get("/generated.png"));
  assert.deepEqual(calls[1].args, [0, 0, 1500, 1000]);
  assert.equal(calls[1].smoothing, true);
  assert.deepEqual(calls[2], {
    kind: "draw",
    image: fixture.images.get("/padded.png"),
    args: [214, 114, 972, 672, 214, 114, 972, 672],
    smoothing: false,
    composite: "source-over",
  });

  const expectedTiles = [
    { x: 214, y: 100, width: 972, height: 14, gradients: [[0, 0, 0, 14]] },
    { x: 214, y: 786, width: 972, height: 14, gradients: [[0, 14, 0, 0]] },
    { x: 200, y: 114, width: 14, height: 672, gradients: [[0, 0, 14, 0]] },
    { x: 1186, y: 114, width: 14, height: 672, gradients: [[14, 0, 0, 0]] },
    { x: 200, y: 100, width: 14, height: 14, gradients: [[0, 0, 14, 0], [0, 0, 0, 14]] },
    { x: 1186, y: 100, width: 14, height: 14, gradients: [[14, 0, 0, 0], [0, 0, 0, 14]] },
    { x: 200, y: 786, width: 14, height: 14, gradients: [[0, 0, 14, 0], [0, 14, 0, 0]] },
    { x: 1186, y: 786, width: 14, height: 14, gradients: [[14, 0, 0, 0], [0, 14, 0, 0]] },
  ];
  assert.equal(fixture.canvases.length, expectedTiles.length + 1);
  for (const [index, expected] of expectedTiles.entries()) {
    const tile = fixture.canvases[index + 1];
    assert.deepEqual([tile.canvas.width, tile.canvas.height], [expected.width, expected.height]);
    const sourceDraw = tile.calls.find((call) => call.kind === "draw");
    assert.equal(sourceDraw.image, fixture.images.get("/padded.png"));
    assert.deepEqual(sourceDraw.args, [expected.x, expected.y, expected.width, expected.height, 0, 0, expected.width, expected.height]);
    const masks = tile.calls.filter((call) => call.kind === "fill");
    assert.equal(masks.length, expected.gradients.length);
    assert.ok(masks.every((mask) => mask.composite === "destination-in"));
    for (const [maskIndex, mask] of masks.entries()) {
      assert.deepEqual(mask.args, [0, 0, expected.width, expected.height]);
      assert.deepEqual(mask.color.coordinates, expected.gradients[maskIndex]);
      assert.deepEqual(mask.color.stops, [
        { offset: 0, color: "rgba(255,255,255,0)" },
        { offset: 1, color: "rgba(255,255,255,1)" },
      ]);
    }
  }
  assert.equal(calls.at(-1).kind, "export");
  assert.equal(calls.at(-1).type, "image/png");
});

test("outpaint refuses a changed padded canvas before drawing any output", async (t) => {
  const fixture = harness(t, { "/padded.png": { naturalWidth: 1499, naturalHeight: 1000 } });
  await assert.rejects(
    fixture.operations.compositeCanvasOutpaintResult("/padded.png", "/generated.png", outpaintOperation()),
    /底图尺寸已变化/,
  );
  assert.equal(fixture.canvases.length, 0);
});

test("outpaint refuses generated images with mismatched or unavailable dimensions", async (t) => {
  const fixture = harness(t, {
    "/square.png": { naturalWidth: 1024, naturalHeight: 1024 },
    "/empty.png": { naturalWidth: 0, naturalHeight: 0 },
  });
  for (const url of ["/square.png", "/empty.png"]) {
    await assert.rejects(
      fixture.operations.compositeCanvasOutpaintResult("/padded.png", url, outpaintOperation()),
      /不匹配的画幅/,
    );
  }
  assert.equal(fixture.canvases.length, 0);
});

test("outpaint finalization shares one saved image across concurrent HTTP and recovery results", async (t) => {
  const fixture = harness(t);
  let saveCount = 0;
  let releaseSave;
  let saveStarted;
  const saved = new Promise((resolve) => { releaseSave = resolve; });
  const started = new Promise((resolve) => { saveStarted = resolve; });
  const finalize = fixture.operations.createCanvasOutpaintFinalizer(async (blob) => {
    saveCount += 1;
    assert.equal(blob.type, "image/png");
    saveStarted();
    await saved;
    return "/protected.png";
  });
  const node = resultNode();
  const first = finalize(documentWithSource(), node, ["/generated.png"]);
  const second = finalize(documentWithSource(), node, ["/generated.png"]);
  await started;
  assert.equal(saveCount, 1);
  assert.equal(fixture.canvases.length, 9);
  releaseSave();
  assert.deepEqual(await Promise.all([first, second]), [["/protected.png"], ["/protected.png"]]);
  assert.deepEqual(await finalize(documentWithSource(), node, ["/generated.png"]), ["/protected.png"]);
  assert.equal(saveCount, 1);
  assert.deepEqual(fixture.loaded, ["/padded.png", "/generated.png"]);
});

test("outpaint recovery uses its immutable padded canvas URL after source nodes are removed", async (t) => {
  const fixture = harness(t, { "/immutable.png": { naturalWidth: 1500, naturalHeight: 1000 } });
  let saves = 0;
  const finalize = fixture.operations.createCanvasOutpaintFinalizer(async () => {
    saves += 1;
    return "/recovered.png";
  });
  const node = resultNode(outpaintOperation({ sourceCanvasUrl: "/immutable.png" }));
  assert.deepEqual(await finalize({ nodes: [] }, node, ["/generated.png"]), ["/recovered.png"]);
  assert.deepEqual(fixture.loaded, ["/immutable.png", "/generated.png"]);
  assert.equal(saves, 1);
});

test("legacy outpaint recovery falls back to its parent canvas and rejects missing sources", async (t) => {
  const fixture = harness(t);
  const finalize = fixture.operations.createCanvasOutpaintFinalizer(async () => "/protected.png");
  const node = resultNode();
  delete node.data.generation.reuseSourceNodeId;
  assert.deepEqual(await finalize(documentWithSource(), node, ["/generated.png"]), ["/protected.png"]);
  await assert.rejects(finalize({ nodes: [] }, node, ["/generated.png"]), /底图已不可用/);
});

test("ordinary image results and empty outpaint batches pass through without loading or saving", async (t) => {
  const fixture = harness(t);
  let saves = 0;
  const finalize = fixture.operations.createCanvasOutpaintFinalizer(async () => {
    saves += 1;
    throw new Error("Ordinary results must not be saved again");
  });
  const urls = ["/first.png", "/second.png"];
  assert.deepEqual(await finalize({ nodes: [] }, { data: {} }, urls), urls);
  assert.deepEqual(await finalize({ nodes: [] }, resultNode({ operation: "crop" }), urls), urls);
  assert.deepEqual(await finalize({ nodes: [] }, resultNode(), []), []);
  assert.deepEqual(fixture.loaded, []);
  assert.equal(saves, 0);
});

test("outpaint finalization retries saving after failure instead of caching a rejected result", async (t) => {
  const fixture = harness(t);
  let saves = 0;
  const finalize = fixture.operations.createCanvasOutpaintFinalizer(async () => {
    saves += 1;
    if (saves === 1) throw new Error("Disk unavailable");
    return "/retried.png";
  });
  await assert.rejects(finalize(documentWithSource(), resultNode(), ["/generated.png"]), /Disk unavailable/);
  assert.deepEqual(await finalize(documentWithSource(), resultNode(), ["/generated.png"]), ["/retried.png"]);
  assert.equal(saves, 2);
  assert.equal(fixture.canvases.length, 18);
});
