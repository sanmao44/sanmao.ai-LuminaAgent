import assert from "node:assert/strict";
import test from "node:test";
import { createTsRequire } from "./ts-require.mjs";

const model = createTsRequire(process.cwd())("./lib/canvas/model");
const visibility = createTsRequire(process.cwd())("./lib/canvas/visibility");

test("a large selection does not render off-screen canvas nodes", () => {
  const visible = model.createPrompt({ x: 0, y: 0 }, "Visible");
  const distant = Array.from({ length: 80 }, (_, index) =>
    model.createPrompt({ x: 3_000 + index * 400, y: 0 }, `Distant ${index}`),
  );
  const nodes = [visible, ...distant];
  const document = model.normalizeDocument({
    nodes,
    camera: { x: 0, y: 0, zoom: 1 },
  });
  const selectedIds = new Set(nodes.map((node) => node.id));

  assert.deepEqual(
    visibility.visibleCanvasNodeProjection(
      document,
      nodes,
      { width: 800, height: 600 },
      new Set(),
    ).map((node) => node.id),
    [visible.id],
  );
  assert.equal(selectedIds.size, nodes.length, "off-screen nodes stay selected in CanvasCore");
});

test("an off-screen node being dragged remains mounted", () => {
  const node = model.createPrompt({ x: 3_000, y: 0 }, "Dragged");
  const document = model.normalizeDocument({
    nodes: [node],
    camera: { x: 0, y: 0, zoom: 1 },
  });

  assert.deepEqual(
    visibility.visibleCanvasNodeProjection(
      document,
      [node],
      { width: 800, height: 600 },
      new Set([node.id]),
    ).map((item) => item.id),
    [node.id],
  );
});

test("selected off-screen groups do not expand the rendered projection", () => {
  const first = model.createPrompt({ x: 3_000, y: 0 }, "First");
  const second = model.createPrompt({ x: 3_400, y: 0 }, "Second");
  const document = model.createGroup(
    model.normalizeDocument({
      nodes: [first, second],
      camera: { x: 0, y: 0, zoom: 1 },
    }),
    [first.id, second.id],
    "Distant",
  );

  assert.deepEqual(
    visibility.visibleCanvasGroupProjection(
      document,
      document.groups,
      { width: 800, height: 600 },
      new Set(),
    ),
    [],
  );
});
