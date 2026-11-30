import assert from "node:assert/strict";
import test from "node:test";
import { createTsRequire } from "./ts-require.mjs";

function createGenerateRoute(task, onGenerate = () => {}) {
  const modules = {
    "@/lib/auth": { isTrustedAppRequest: () => true },
    "@/apps/worker/task-entry": { runVideoGeneration: async (options) => { onGenerate(options); return task; } },
    "@/lib/generation-source": { normalizeGenerationSource: (source, fallback) => source || fallback },
    "@/lib/runtime-operation": {
      beginRuntimeRequest: async () => async () => {},
      RuntimeDrainingError: class RuntimeDrainingError extends Error {},
    },
  };
  return createTsRequire(process.cwd(), modules)("./app/api/video/generate/route");
}

function generateRequest(input = { prompt: "a test video" }) {
  return new Request("http://localhost:3210/api/video/generate", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ input }),
  });
}

test("video generate route exposes the failed task reason in its HTTP error", async () => {
  const task = {
    id: "video-task-failed",
    status: "failed",
    error: "图片暂时无法提交：应用的自动中转服务尚未连接。",
  };
  const { POST } = createGenerateRoute(task);

  const response = await POST(generateRequest());

  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), {
    ok: false,
    error: task.error,
    task,
  });
});

test("video generate route still acknowledges a submitted task", async () => {
  const task = { id: "video-task-pending", status: "pending" };
  const { POST } = createGenerateRoute(task);

  const response = await POST(generateRequest());

  assert.equal(response.status, 202);
  assert.deepEqual(await response.json(), { ok: true, task });
});

test("video generate route forwards canvas ownership context to the worker", async () => {
  const task = { id: "video-task-pending", status: "pending" };
  let received;
  const { POST } = createGenerateRoute(task, (options) => { received = options; });

  const response = await POST(new Request("http://localhost:3210/api/video/generate", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      projectId: "creative-project-1",
      canvasId: "canvas-1",
      nodeId: "video-node-1",
      input: { prompt: "a test video" },
    }),
  }));

  assert.equal(response.status, 202);
  assert.deepEqual({ projectId: received.projectId, canvasId: received.canvasId, nodeId: received.nodeId }, {
    projectId: "creative-project-1",
    canvasId: "canvas-1",
    nodeId: "video-node-1",
  });
});

test("video generate route preserves the native audio boolean for the worker", async () => {
  const task = { id: "video-task-pending", status: "pending" };
  let received;
  const { POST } = createGenerateRoute(task, (options) => { received = options.input; });

  const response = await POST(generateRequest({ prompt: "a test video", generate_audio: false }));

  assert.equal(response.status, 202);
  assert.equal(received.generateAudio, false);
});

test("video generate route parses and preserves model-specific parameter values", async () => {
  const task = { id: "video-task-pending", status: "pending" };
  let received;
  const { POST } = createGenerateRoute(task, (options) => { received = options.input; });

  const response = await POST(generateRequest({
    prompt: "a test video",
    modelParameters: { camera_movement: "slow orbit", mute_voice: "true" },
  }));

  assert.equal(response.status, 202);
  assert.deepEqual(received.modelParameters, { camera_movement: "slow orbit", mute_voice: "true" });
});

test('video generate route preserves snake_case media when camelCase is empty', async () => {
  const task = { id: 'video-task-pending', status: 'pending' };
  let received;
  const { POST } = createGenerateRoute(task, (options) => { received = options.input; });

  const response = await POST(generateRequest({
    prompt: 'use the reference image',
    referenceImages: [],
    reference_image_urls: ['https://assets.example/reference.png'],
  }));

  assert.equal(response.status, 202);
  assert.deepEqual(received.referenceImages, ['https://assets.example/reference.png']);
});

test('video generate route rejects conflicting media aliases instead of dropping one', async () => {
  const task = { id: 'video-task-pending', status: 'pending' };
  let called = false;
  const { POST } = createGenerateRoute(task, () => { called = true; });

  const response = await POST(generateRequest({
    prompt: 'conflicting references',
    referenceImages: ['https://assets.example/one.png'],
    reference_image_urls: ['https://assets.example/two.png'],
  }));

  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /参考图片字段冲突/);
  assert.equal(called, false);
});
