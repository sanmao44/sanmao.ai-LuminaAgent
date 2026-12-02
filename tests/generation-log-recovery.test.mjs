import assert from "node:assert/strict";
import { appendFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createTsRequire } from "./ts-require.mjs";

const previousDataDir = process.env.SANMAO_DATA_DIR;
const dataDir = await mkdtemp(path.join(os.tmpdir(), "sanmao-generation-log-recovery-"));
process.env.SANMAO_DATA_DIR = dataDir;
const { findGenerationLog, listGenerationLogs, listGenerationLogsPage } = createTsRequire(process.cwd())("./lib/generation-log");

test.after(async () => {
  if (previousDataDir === undefined) delete process.env.SANMAO_DATA_DIR;
  else process.env.SANMAO_DATA_DIR = previousDataDir;
  await rm(dataDir, { recursive: true, force: true });
});

test("stale image logs preserve an unconfirmed provider state instead of implying a terminal failure", async () => {
  const staleDate = new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString();
  const logs = [
    { id: "stale-edit-log", taskId: "edit-client-task", createdAt: staleDate, status: "pending", mode: "edit", prompt: "synthetic edit" },
    { id: "stale-generate-log", createdAt: staleDate, status: "pending", mode: "generate", prompt: "synthetic generation" },
    { id: "stale-audio-log", createdAt: staleDate, status: "pending", mode: "audio", prompt: "synthetic narration" },
  ];
  await appendFile(path.join(dataDir, "generation-logs.jsonl"), `${logs.map((log) => JSON.stringify(log)).join("\n")}\n`, "utf8");

  const listed = await listGenerationLogs(10);
  const edit = listed.find((log) => log.id === "stale-edit-log");
  const generate = listed.find((log) => log.id === "stale-generate-log");
  assert.equal(edit.status, "error");
  assert.equal(edit.errorCode, "provider_result_unconfirmed");
  assert.equal(generate.status, "error");
  assert.equal(generate.errorCode, "provider_result_unconfirmed");
  const audio = listed.find((log) => log.id === "stale-audio-log");
  assert.equal(audio.status, "error");
  assert.equal(audio.errorCode, "provider_result_unconfirmed");

  const recovered = await findGenerationLog("edit-client-task");
  assert.equal(recovered.errorCode, "provider_result_unconfirmed");
});

test("generation log pages expose the complete ordered history beyond one page", async () => {
  const pageLogs = Array.from({ length: 5 }, (_, index) => ({
    id: `page-${index}`,
    createdAt: new Date(Date.now() + index).toISOString(),
    status: "success",
    mode: "video",
    prompt: `page-${index}`,
  }));
  await appendFile(path.join(dataDir, "generation-logs.jsonl"), `${pageLogs.map((log) => JSON.stringify(log)).join("\n")}\n`, "utf8");

  const first = await listGenerationLogsPage(2, 0);
  const second = await listGenerationLogsPage(2, 2);
  assert.equal(first.total, 8);
  assert.equal(first.offset, 0);
  assert.equal(first.limit, 2);
  assert.equal(first.hasMore, true);
  assert.deepEqual(first.logs.map((log) => log.id), ["page-4", "page-3"]);
  assert.equal(second.offset, 2);
  assert.equal(second.hasMore, true);
  assert.deepEqual(second.logs.map((log) => log.id), ["page-2", "page-1"]);
  assert.deepEqual((await listGenerationLogs(2, 4)).map((log) => log.id), ["page-0", "stale-audio-log"]);
});

test("video logs follow the same Worker task through a long queue wait, acceptance and completion", async () => {
  const logPath = path.join(dataDir, "generation-logs.jsonl");
  const now = Date.now();
  const createdAt = new Date(now - 3 * 60 * 60_000).toISOString();
  const task = {
    id: "long-video-task", status: "pending", createdAt,
    errorCode: "VIDEO_SUBMISSION_RETRY", providerResponse: { httpStatus: 503, code: "AGNES_VIDEO_QUEUE_FULL" },
    nextPollAt: now + 15 * 60_000, videoUrls: [], remoteVideoUrls: [],
  };
  const writeTask = (value) => writeFile(path.join(dataDir, "video-tasks.json"), JSON.stringify([value]));
  const oldError = { id: task.id, status: "error", error: "任务超时或服务中断，未收到服务商完成回执", durationMs: 7_200_001 };
  await appendFile(logPath, `${JSON.stringify({ id: task.id, createdAt, status: "pending", mode: "video", prompt: "fixture" })}\n`, "utf8");
  await writeTask(task);
  const initialText = await readFile(logPath, "utf8");
  const listed = (await listGenerationLogsPage(10)).logs.find((log) => log.id === task.id);
  assert.equal(listed.status, "pending");
  assert.deepEqual(listed.videoWait, { phase: "queue-full", nextAttemptAt: task.nextPollAt });
  assert.equal(await readFile(logPath, "utf8"), initialText);

  await appendFile(logPath, `${JSON.stringify(oldError)}\n`, "utf8");
  const queue = await findGenerationLog(task.id);
  assert.equal(queue.status, "pending");
  assert.equal(queue.error, undefined);
  assert.equal(queue.durationMs, undefined);

  await writeTask({ ...task, startedAt: new Date(now).toISOString(), providerTaskId: "agnes-upstream-1" });
  const accepted = await findGenerationLog(task.id);
  assert.equal(accepted.status, "pending");
  assert.deepEqual(accepted.videoWait, { phase: "accepted" });

  await writeTask({ ...task, status: "done", providerTaskId: "agnes-upstream-1", remoteVideoUrls: ["https://example.test/result.mp4"] });
  const completed = await findGenerationLog(task.id);
  assert.equal(completed.status, "success");
  assert.deepEqual(completed.videoUrls, ["https://example.test/result.mp4"]);
  assert.equal(completed.videoWait, undefined);
  assert.equal(completed.error, undefined);

  await writeTask({ ...task, status: "cancelled" });
  const cancelled = await findGenerationLog(task.id);
  assert.equal(cancelled.status, "error");
  assert.equal(cancelled.errorCode, "CANCELLED");

  await writeFile(path.join(dataDir, "video-tasks.json"), "[]");
  const history = await findGenerationLog(task.id);
  assert.equal(history.status, "error");
  assert.equal(history.videoWait, undefined);
});
