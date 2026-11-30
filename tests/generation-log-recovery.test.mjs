import assert from "node:assert/strict";
import { appendFile, mkdtemp, rm } from "node:fs/promises";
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
