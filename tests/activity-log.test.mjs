import assert from "node:assert/strict";
import test from "node:test";
import { createTsRequire } from "./ts-require.mjs";

const load = createTsRequire(process.cwd());
const activityLog = load("./lib/canvas/activity-log");
const { canvasActiveTaskIds } = load("./lib/canvas/task-recovery");
const { canvasVariantVideoTaskData } = load("./lib/canvas/variant-batch");

test("generation log status labels describe each task state", () => {
  assert.equal(activityLog.generationLogStatusLabel("pending"), "进行中");
  assert.equal(activityLog.generationLogStatusLabel("success"), "成功");
  assert.equal(activityLog.generationLogStatusLabel("error"), "失败");
});

test("activity navigation prefers an explicit node target", () => {
  const result = activityLog.resolveCanvasActivityNavigation(
    { nodeId: "node-7", taskId: "task-7" },
    [{ id: "task-7", taskId: "task-7", status: "success" }],
  );
  assert.deepEqual(result, { kind: "node", nodeId: "node-7" });
});

test("activity navigation falls back to the matching task record", () => {
  const log = { id: "log-8", taskId: "task-8", status: "error" };
  const result = activityLog.resolveCanvasActivityNavigation({ taskId: "task-8" }, [log]);
  assert.deepEqual(result, { kind: "task", log });
});

test("activity navigation reports no target when the record is stale", () => {
  assert.deepEqual(
    activityLog.resolveCanvasActivityNavigation({ taskId: "missing" }, []),
    { kind: "none" },
  );
});

test("activity empty state links to current canvas task history when available", () => {
  assert.deepEqual(activityLog.deriveCanvasActivityEmptyState(3, 8, 12), {
    title: "本次会话暂无独立画布操作",
    detail: "当前画布有 3 条创作任务记录，可在任务视图查看结果与恢复操作。",
    taskScope: "canvas",
  });
});

test("activity empty state links to project history when the current canvas is empty", () => {
  assert.deepEqual(activityLog.deriveCanvasActivityEmptyState(0, 4, 6), {
    title: "本次会话暂无独立画布操作",
    detail: "当前项目有 4 条创作任务记录，可在任务视图查看结果与恢复操作。",
    taskScope: "project",
  });
});

test("activity empty state offers all-project task history when the current project is empty", () => {
  assert.deepEqual(activityLog.deriveCanvasActivityEmptyState(0, 0, 4), {
    title: "本项目暂无画布操作记录",
    detail: "其他项目有 4 条创作任务记录，可切换范围查看。",
    taskScope: "all",
  });
});

test("activity empty state stays informational when there is no task history", () => {
  assert.deepEqual(activityLog.deriveCanvasActivityEmptyState(0, 0), {
    title: "暂无活动记录",
    detail: "生成历史会显示在任务视图；导入素材或整理画布后的操作会记录在这里。",
    taskScope: null,
  });
});

test("unconfirmed provider results stay distinct from running and failed tasks", () => {
  assert.equal(activityLog.generationLogDisplayStatus({ status: "error", errorCode: "provider_result_unconfirmed" }), "unconfirmed");
  assert.equal(activityLog.generationLogDisplayStatus({ status: "error", errorCode: "provider_rejected" }), "error");
  assert.equal(activityLog.generationLogDisplayStatus({ status: "success" }), "success");
});

test("legacy generation status projection also keeps unconfirmed receipts out of running", () => {
  assert.equal(activityLog.displayGenerationLogStatus({ status: "error", errorCode: "provider_result_unconfirmed" }), "unconfirmed");
  assert.equal(activityLog.displayGenerationLogStatus({ status: "error", errorCode: "provider_rejected" }), "error");
});
test("generation log kind labels describe each output type", () => {
  assert.equal(activityLog.generationLogKindLabel({ mode: "generate" }), "图片");
  assert.equal(activityLog.generationLogKindLabel({ mode: "generate", mediaKind: "video" }), "视频");
  assert.equal(activityLog.generationLogKindLabel({ mode: "generate", mediaKind: "audio" }), "音频");
  assert.equal(activityLog.generationLogKindLabel({ mode: "llm", taskKind: "llm" }), "LLM");
});

test("Canvas LLM metadata labels successful Search/Fetch requests without inventing zero counts", () => {
  assert.equal(activityLog.generationLogWebSearchRequestLabel({ webSearchRequestCount: 3 }), " · 搜索/抓取 3 次");
  assert.equal(activityLog.generationLogWebSearchRequestLabel({ webSearchRequestCount: 0 }), "");
  assert.equal(activityLog.generationLogWebSearchRequestLabel({ webSearchRequestCount: -1 }), "");
  assert.equal(activityLog.generationLogWebSearchRequestLabel({ webSearchRequestCount: Number.NaN }), "");
});

test("audio task logs do not pretend to have image output URLs", () => {
  assert.deepEqual(activityLog.generationLogOutputUrls({ mode: "audio", mediaKind: "audio", imageUrls: ["wrong-image.png"] }), []);
  assert.deepEqual(activityLog.generationLogOutputUrls({ mode: "audio", mediaKind: "audio", audioUrl: "/api/storage/audio?name=speech.mp3" }), ["/api/storage/audio?name=speech.mp3"]);
});

test("generation log duration distinguishes active, missing, and recorded time", () => {
  assert.equal(activityLog.generationLogDuration({ status: "pending" }), "计时中");
  assert.equal(activityLog.generationLogDuration({ status: "error", errorCode: "provider_result_unconfirmed", durationMs: 1200 }), "1.2s");
  assert.equal(activityLog.generationLogDuration({ status: "error", errorCode: "provider_result_unconfirmed" }), "未核验");
  assert.equal(activityLog.generationLogNeedsAttention({ status: "error", errorCode: "provider_result_unconfirmed" }), true);
  assert.equal(activityLog.generationLogDuration({ status: "success" }), "未记录");
  assert.equal(activityLog.generationLogDuration({ status: "error", durationMs: 0 }), "0.0s");
  assert.equal(activityLog.generationLogDuration({ status: "success", durationMs: 1250 }), "1.3s");
});

test("long-running records need attention and show elapsed time instead of an endless timer", () => {
  const now = Date.parse("2026-11-09T00:00:00.000Z");
  const stale = { status: "pending", createdAt: new Date(now - 65 * 60_000).toISOString() };
  const recent = { status: "pending", createdAt: new Date(now - 5 * 60_000).toISOString() };
  assert.equal(activityLog.generationLogNeedsAttention(stale, now), true);
  assert.equal(activityLog.generationLogNeedsAttention(recent, now), false);
  assert.equal(activityLog.generationLogDuration(stale, now), "等待 1:05:00");
  assert.equal(activityLog.generationLogNeedsAttention({ ...stale, status: "success" }, now), false);
});

test("the same video remains in progress at 18:35 and its original node receives the result", () => {
  const now = Date.now();
  const log = { id: "video", mode: "video", status: "pending", prompt: "fixture", createdAt: new Date(now - 1_115_000).toISOString(), nodeId: "node" };
  const retryAt = now + 15 * 60_000;
  const queued = { ...log, videoWait: { phase: "queue-full", nextAttemptAt: retryAt } };
  const waiting = canvasVariantVideoTaskData({ kind: "video", jobId: log.id }, {
    status: "pending", errorCode: "VIDEO_SUBMISSION_RETRY", nextPollAt: retryAt,
    providerResponse: { code: "AGNES_VIDEO_QUEUE_FULL" },
  }, now);
  const node = { id: "node", type: "media", data: waiting };
  const activeTaskIds = canvasActiveTaskIds([node], [queued]);
  assert.equal(waiting.status, "queued");
  assert.match(waiting.statusLabel, /服务商队列已满.*再试/);
  assert.equal(activityLog.generationLogNeedsAttention(queued, now), false);
  assert.equal(activityLog.generationLogDuration(queued, now), "等待 18:35");
  assert.equal(activityLog.generationLogTaskWaitNote(queued, undefined, now), waiting.statusLabel);
  assert.match(activityLog.generationLogTaskWaitNote({ ...log, videoWait: { phase: "accepted" } }), /服务商已接收.*结果/);
  assert.deepEqual(activityLog.filterCanvasGenerationLogs([queued], { status: "pending", activeTaskIds }), [queued]);
  assert.deepEqual(activityLog.filterCanvasGenerationLogs([queued], { status: "attention", activeTaskIds }), []);

  const accepted = canvasVariantVideoTaskData(waiting, { status: "running", providerTaskId: "upstream" }, now + 1_000);
  assert.equal(accepted.status, "running");
  const done = canvasVariantVideoTaskData(accepted, { status: "done", videoUrls: ["/result.mp4"] }, now + 2_000);
  assert.equal(done.jobId, log.id);
  assert.equal(done.status, "completed");
  assert.equal(done.url, "/result.mp4");
  const records = activityLog.projectCanvasTaskLogs([queued], [{ ...node, data: done }]);
  assert.equal(records[0].status, "success");
  assert.equal(records[0].nodeId, node.id);
});

test("only an original, attached video can resume a stale local wait", () => {
  const now = Date.now();
  const createdAt = new Date(now - 1_115_000).toISOString();
  const log = { id: "video", mode: "video", status: "pending", prompt: "fixture", createdAt, projectId: "project", canvasId: "canvas", nodeId: "node" };
  const queued = { ...log, videoWait: { phase: "queue-full" } };
  const node = { id: "node", type: "media", data: { kind: "video", status: "queued", jobId: log.id, generation: { taskId: log.id } } };
  assert.deepEqual(activityLog.filterCanvasGenerationLogs([log], {
    status: "pending", activeTaskIds: canvasActiveTaskIds([node], [log]),
  }), [log]);

  const stale = { ...node, data: { ...node.data, status: "failed", taskTracking: "stale" } };
  const staleTracking = activityLog.canvasTaskTrackingById([stale]);
  assert.equal(activityLog.generationLogNeedsAttention(log, now, "stale"), true);
  assert.equal(activityLog.generationLogNeedsAttention(queued, now, "stale"), false);
  assert.equal(activityLog.generationLogTaskWaitNote(queued, "stale", now), "服务商队列已满，等待后台自动再试");
  assert.deepEqual(activityLog.projectCanvasTaskLogs([queued], [stale]), [queued]);
  for (const [record, expected] of [[queued, "pending"], [log, "attention"]]) {
    const filters = { taskTrackingById: staleTracking, activeTaskIds: canvasActiveTaskIds([stale], [record]) };
    assert.deepEqual(activityLog.filterCanvasGenerationLogs([record], { ...filters, status: expected }), [record]);
    assert.deepEqual(activityLog.filterCanvasGenerationLogs([record], {
      ...filters, status: expected === "pending" ? "attention" : "pending",
    }), []);
  }

  const stopped = { ...stale, data: { ...stale.data, taskTracking: "stopped" } };
  const stoppedFilters = { taskTrackingById: activityLog.canvasTaskTrackingById([stopped]), activeTaskIds: canvasActiveTaskIds([stopped], [queued]) };
  assert.deepEqual(activityLog.filterCanvasGenerationLogs([queued], { ...stoppedFilters, status: "pending" }), []);
  assert.deepEqual(activityLog.filterCanvasGenerationLogs([queued], { ...stoppedFilters, status: "attention" }), [queued]);
  assert.match(activityLog.generationLogTaskWaitNote(queued, "stopped", now), /已停止画布中的等待.*服务商队列已满/);

  const replaced = { ...stale, data: { ...stale.data, jobId: "new-task" } };
  const replacementRunning = { ...replaced, data: { ...replaced.data, status: "running", taskTracking: undefined } };
  for (const nodes of [[], [replaced], [replacementRunning]]) {
    assert.equal(canvasActiveTaskIds(nodes, [queued]).has(log.id), false);
    assert.deepEqual(activityLog.filterCanvasGenerationLogs([queued], {
      status: "pending", activeTaskIds: canvasActiveTaskIds(nodes, [queued]),
    }), []);
  }
  const detached = { canvasId: "canvas", projectId: "project", nodeIds: new Set(), taskIds: new Set() };
  assert.deepEqual(activityLog.filterCanvasTaskLogsByScope([queued], "canvas", detached), []);
  assert.deepEqual(activityLog.filterCanvasTaskLogsByScope([queued], "project", detached), [queued]);
});

test("canvas task scope matches project, canvas, node, or task lineage", () => {
  const scope = {
    projectId: "project-1",
    canvasId: "canvas-1",
    nodeIds: new Set(["node-1"]),
    taskIds: new Set(["task-1"]),
  };
  assert.equal(activityLog.canvasTaskBelongsToProject({ projectId: "project-1" }, scope), true);
  assert.equal(activityLog.canvasTaskBelongsToProject({ canvasId: "canvas-1" }, scope), true);
  assert.equal(activityLog.canvasTaskBelongsToProject({ nodeId: "node-1" }, scope), true);
  assert.equal(activityLog.canvasTaskBelongsToProject({ taskId: "task-1" }, scope), true);
});

test("canvas task scope does not match unrelated or empty lineage", () => {
  const scope = {
    projectId: "project-1",
    canvasId: "canvas-1",
    nodeIds: new Set(["node-1"]),
    taskIds: new Set(["task-1"]),
  };
  assert.equal(activityLog.canvasTaskBelongsToProject({ projectId: "project-2", canvasId: "canvas-2", nodeId: "node-2", taskId: "task-2" }, scope), false);
  assert.equal(activityLog.canvasTaskBelongsToProject({ projectId: "project-1" }, {}), false);
  assert.equal(activityLog.canvasTaskBelongsToProject({ nodeId: "node-1" }, { nodeIds: new Set() }), false);
});

test("canvas task scope falls back to the log id when taskId is absent", () => {
  const scope = { taskIds: new Set(["canvas-task-1"]) };
  assert.equal(activityLog.canvasTaskBelongsToProject({ id: "canvas-task-1" }, scope), true);
  assert.equal(activityLog.canvasTaskBelongsToProject({ id: "other-task", projectId: "other-project" }, scope), false);
});

test("persisted canvas failures fill missing task logs and participate in the project failure filter", () => {
  const nodes = [
    {
      id: "failed-image-node",
      type: "media",
      data: {
        kind: "image",
        status: "failed",
        statusLabel: "服务商额度不足",
        jobId: "failed-image-task",
        generation: { kind: "image", taskId: "failed-image-task", prompt: "red fox", createdAt: Date.parse("2026-11-10T00:00:00.000Z") },
      },
    },
    { id: "stopped-node", type: "media", data: { kind: "image", status: "failed", taskTracking: "stopped", generation: { taskId: "stopped-task" } } },
    { id: "stale-node", type: "media", data: { kind: "image", status: "failed", taskTracking: "stale", generation: { taskId: "stale-task" } } },
    { id: "completed-node", type: "media", data: { kind: "image", status: "failed", url: "/image.png", generation: { taskId: "completed-task" } } },
  ];
  const log = {
    id: "failed-image-task",
    taskId: "failed-image-task",
    createdAt: "2026-11-10T00:00:00.000Z",
    status: "error",
    mode: "generate",
    prompt: "red fox",
  };
  const fallback = activityLog.canvasFailureTaskLogs([log], nodes, { projectId: "project-1", canvasId: "canvas-1" });
  assert.deepEqual(fallback.map((item) => item.id).sort(), ["stale-task", "stopped-task"]);

  const missing = activityLog.canvasFailureTaskLogs([], nodes, { projectId: "project-1", canvasId: "canvas-1" });
  assert.equal(missing.length, 3);
  const failedImage = missing.find((item) => item.id === "failed-image-task");
  assert.equal(failedImage.error, "服务商额度不足");
  assert.equal(missing[0].projectId, "project-1");
  assert.deepEqual(
    activityLog.filterCanvasGenerationLogs(missing, { status: "error" }).map((task) => task.id),
    ["failed-image-task"],
  );
});

test("variant task tracking applies only to the latest attempt id", () => {
  const tracking = activityLog.canvasTaskTrackingById([
    {
      id: "generator-1",
      type: "generator",
      data: { variantStates: [{ taskIds: ["old-task", "latest-task"], taskTracking: "stopped" }] },
    },
  ]);
  assert.equal(tracking.get("latest-task"), "stopped");
  assert.equal(tracking.has("old-task"), false);
});

test("activity rows explain stopped or stale local waiting states even when server logs remain pending", () => {
  const log = { status: "pending", mode: "generate", mediaKind: "image", createdAt: new Date().toISOString() };
  assert.match(activityLog.generationLogTaskWaitNote(log, "stopped"), /已停止画布中的等待/);
  assert.match(activityLog.generationLogTaskWaitNote(log, "stale"), /本机等待已结束/);
  assert.equal(activityLog.generationLogTaskWaitNote(log), "正在等待服务商返回结果");
  assert.equal(activityLog.generationLogTaskWaitNote({ ...log, status: "success" }, "stopped"), undefined);
  assert.equal(activityLog.generationLogTaskWaitNote({ ...log, status: "error" }, "stale"), undefined);
});
test("current canvas scope excludes deleted nodes while project history retains their task logs", () => {
  const logs = [
    { id: "current-task", taskId: "current-task", projectId: "project-1", canvasId: "canvas-1", nodeId: "current-node", status: "error", mode: "video" },
    { id: "deleted-task", taskId: "deleted-task", projectId: "project-1", canvasId: "canvas-1", nodeId: "deleted-node", status: "error", mode: "video" },
    { id: "other-task", taskId: "other-task", projectId: "project-2", canvasId: "canvas-2", nodeId: "other-node", status: "error", mode: "video" },
  ];
  const scope = { projectId: "project-1", canvasId: "canvas-1", nodeIds: new Set(["current-node"]), taskIds: new Set(["current-task"]) };

  assert.deepEqual(activityLog.filterCanvasTaskLogsByScope(logs, "canvas", scope).map((log) => log.id), ["current-task"]);
  assert.deepEqual(activityLog.filterCanvasTaskLogsByScope(logs, "project", scope).map((log) => log.id), ["current-task", "deleted-task"]);
  assert.deepEqual(activityLog.filterCanvasTaskLogsByScope(logs, "all", scope).map((log) => log.id), ["current-task", "deleted-task", "other-task"]);
});

test("a failed video node supplies a missing media failure record", () => {
  const nodes = [{
    id: "failed-video-node",
    type: "media",
    data: {
      kind: "video",
      status: "failed",
      statusLabel: "服务商拒绝请求",
      jobId: "failed-video-task",
      generation: { kind: "video", taskId: "failed-video-task", prompt: "night city" },
    },
  }];
  const records = activityLog.projectCanvasTaskLogs([], nodes, { projectId: "project-1", canvasId: "canvas-1" });
  assert.equal(records.length, 1);
  assert.equal(records[0].id, "failed-video-task");
  assert.equal(records[0].mediaKind, "video");
  assert.equal(records[0].status, "error");
});

test("a completed canvas node does not count its old media error as a current failure", () => {
  const node = {
    id: "video-node",
    type: "media",
    data: { kind: "video", status: "completed", url: "/video.mp4", jobId: "video-task", generation: { taskId: "video-task" } },
  };
  const [record] = activityLog.projectCanvasTaskLogs([{
    id: "video-task", taskId: "video-task", status: "error", mode: "video", mediaKind: "video", prompt: "old attempt",
  }], [node], { projectId: "project-1", canvasId: "canvas-1" });
  assert.equal(record.status, "success");
  assert.equal(activityLog.canvasTaskIsCurrentFailure(record, [node]), false);
});

test("a retried node keeps the old failure in history without counting it as current failure", () => {
  const node = {
    id: "video-node",
    type: "media",
    data: { kind: "video", status: "completed", url: "/video.mp4", jobId: "new-video-task", generation: { taskId: "new-video-task" } },
  };
  const records = activityLog.projectCanvasTaskLogs([{
    id: "old-video-task", taskId: "old-video-task", nodeId: "video-node", canvasId: "canvas-1", status: "error", mode: "video", mediaKind: "video", prompt: "old attempt",
  }], [node], { projectId: "project-1", canvasId: "canvas-1" });
  assert.deepEqual(records.map((record) => record.id), ["old-video-task"]);
  assert.deepEqual(
    activityLog.filterCanvasGenerationLogs(records, { status: "error", currentFailureLogIds: new Set() }),
    [],
  );
  assert.deepEqual(
    activityLog.filterCanvasGenerationLogs(records, { status: "error", currentFailureLogIds: new Set(["old-video-task"]) }).map((record) => record.id),
    ["old-video-task"],
  );
});

test("task log filters apply media and search before status counts", () => {
  const tasks = [
    { id: "image-1", mode: "generate", mediaKind: "image", status: "success", prompt: "blue village" },
    { id: "video-1", mode: "video", mediaKind: "video", status: "success", prompt: "blue village flythrough" },
    { id: "video-2", mode: "video", mediaKind: "video", status: "error", prompt: "night highway" },
  ];
  const matching = activityLog.filterCanvasGenerationLogs(tasks, { media: "video", query: "blue" });
  assert.deepEqual(matching.map((task) => task.id), ["video-1"]);
  assert.deepEqual(
    activityLog.filterCanvasGenerationLogs(tasks, { media: "video", status: "success" }).map((task) => task.id),
    ["video-1"],
  );
  assert.deepEqual(
    activityLog.filterCanvasGenerationLogs(tasks, { status: "recoverable", recoverableTaskIds: new Set(["video-2"]) }).map((task) => task.id),
    ["video-2"],
  );
});

test("task attention filter separates old pending requests from active work", () => {
  const now = Date.now();
  const tasks = [
    { id: "old", mode: "generate", status: "pending", createdAt: new Date(now - 60 * 60_000).toISOString() },
    { id: "recent", mode: "generate", status: "pending", createdAt: new Date(now - 60_000).toISOString() },
    { id: "unconfirmed", mode: "generate", status: "error", errorCode: "provider_result_unconfirmed", createdAt: new Date(now - 60_000).toISOString() },
  ];
  assert.deepEqual(activityLog.filterCanvasGenerationLogs(tasks, { status: "attention" }).map((task) => task.id), ["old", "unconfirmed"]);
  assert.deepEqual(activityLog.filterCanvasGenerationLogs(tasks, { status: "pending" }).map((task) => task.id), ["recent"]);
  assert.deepEqual(activityLog.filterCanvasGenerationLogs(tasks, { status: "pending", activeTaskIds: new Set() }).map((task) => task.id), []);
});
