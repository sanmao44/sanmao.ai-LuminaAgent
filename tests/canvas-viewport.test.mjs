import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const sourceUrl = new URL("../lib/canvas/viewport.ts", import.meta.url);
const source = await readFile(sourceUrl, "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  fileName: sourceUrl.pathname,
}).outputText;
const viewport = await import(
  `data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`,
);

test("projects client coordinates into stage and world coordinates", () => {
  const stage = viewport.canvasClientToStagePoint(
    { x: 340, y: 260 },
    { left: 100, top: 80 },
  );
  assert.deepEqual(stage, { x: 240, y: 180 });
  assert.deepEqual(
    viewport.canvasStageToWorldPoint(stage, { x: 20, y: 30, zoom: 2 }),
    { x: 110, y: 75 },
  );
});

test("tracks marquee movement as client-coordinate deltas, including reverse drags", () => {
  const startClient = { x: 612, y: 340 };
  const startStage = { x: 272, y: 198 };
  const endStageDelta = viewport.canvasClientToStagePoint(
    { x: 445, y: 552 },
    { left: startClient.x, top: startClient.y },
  );

  assert.deepEqual(
    {
      x: startStage.x,
      y: startStage.y,
      w: endStageDelta.x,
      h: endStageDelta.y,
    },
    { x: 272, y: 198, w: -167, h: 212 },
  );
});

test("world to stage projection preserves the camera transform", () => {
  const camera = { x: -140, y: 72, zoom: 0.5 };
  const world = { x: 320, y: 180 };
  const stage = viewport.canvasWorldToStagePoint(world, camera);
  assert.deepEqual(stage, { x: 20, y: 162 });
  assert.deepEqual(viewport.canvasStageToWorldPoint(stage, camera), world);
});

test("viewport world bounds account for camera zoom and overscan", () => {
  assert.deepEqual(
    viewport.canvasViewportWorldBounds(
      { x: 100, y: 60, zoom: 2 },
      { width: 800, height: 600 },
      100,
    ),
    { x: -100, y: -80, w: 500, h: 400 },
  );
  assert.equal(
    viewport.canvasBoundsIntersect(
      { x: 200, y: 200, w: 40, h: 40 },
      { x: 0, y: 0, w: 100, h: 100 },
    ),
    false,
  );
  assert.equal(
    viewport.canvasBoundsIntersect(
      { x: 90, y: 90, w: 40, h: 40 },
      { x: 0, y: 0, w: 100, h: 100 },
    ),
    true,
  );
});

test("zoom keeps the anchored world point stable and clamps the zoom", () => {
  const camera = { x: 20, y: -10, zoom: 1 };
  const anchor = { x: 240, y: 180 };
  const next = viewport.canvasZoomCameraAtPoint(anchor, camera, 2);
  assert.deepEqual(next, { x: -200, y: -200, zoom: 2 });
  assert.deepEqual(
    viewport.canvasStageToWorldPoint(anchor, next),
    viewport.canvasStageToWorldPoint(anchor, camera),
  );
  assert.equal(viewport.canvasZoomCameraAtPoint(anchor, camera, 100).zoom, 3);
  assert.equal(viewport.canvasZoomCameraAtPoint(anchor, camera, 0).zoom, 0.12);
  const fittedCamera = { x: 12, y: -8, zoom: 0.04 };
  const zoomedOut = viewport.canvasZoomCameraAtPoint(anchor, fittedCamera, 0.8, 0.005);
  assert.equal(zoomedOut.zoom, 0.032);
});

test("fit camera centers bounds in the visible stage and respects the inset", () => {
  const camera = viewport.canvasFitCamera(
    [{ x: 100, y: 80, w: 300, h: 200 }],
    { width: 1200, height: 760 },
    240,
  );
  assert.deepEqual(camera, { x: 167.5, y: 95, zoom: 1.25 });
  assert.deepEqual(
    viewport.canvasFitCamera([], { width: 1000, height: 600 }, 200),
    { x: 400, y: 300, zoom: 1 },
  );
});

test("fit camera zooms below the interactive floor to include large boards", () => {
  const bounds = { x: -12_000, y: 5_000, w: 16_000, h: 20_000 };
  const camera = viewport.canvasFitCamera([bounds], { width: 1200, height: 760 });

  assert.ok(camera.zoom < 0.12);
  assert.ok(camera.zoom >= 0.005);
  const topLeft = viewport.canvasWorldToStagePoint({ x: bounds.x, y: bounds.y }, camera);
  const bottomRight = viewport.canvasWorldToStagePoint(
    { x: bounds.x + bounds.w, y: bounds.y + bounds.h },
    camera,
  );
  assert.ok(topLeft.x >= 90 && bottomRight.x <= 1110);
  assert.ok(topLeft.y >= 60 && bottomRight.y <= 580);
});

test("fit camera recovers content positioned far from the world origin", () => {
  const bounds = { x: -18_000, y: 22_000, w: 440, h: 260 };
  const camera = viewport.canvasFitCamera([bounds], { width: 1200, height: 760 });
  const center = viewport.canvasWorldToStagePoint(
    { x: bounds.x + bounds.w / 2, y: bounds.y + bounds.h / 2 },
    camera,
  );

  assert.deepEqual(center, { x: 600, y: 320 });
  assert.ok(camera.zoom >= 0.005 && camera.zoom <= 1.25);
});
