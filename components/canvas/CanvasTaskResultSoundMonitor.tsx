"use client";

import { useEffect } from "react";
import { listGenerationLogs } from "@/lib/generation-log-client";
import { taskResultSoundPlayer } from "@/lib/task-result-audio";
import { createTaskResultObserver } from "@/lib/task-result-sound";
import { readCangyuanTaskResults, readCloneTaskResults, readLocalGenerateTaskResults, readVideoTaskResults, refreshUpscaleTaskLogs, watchTaskResultSources } from "@/lib/task-result-sources";

const REFRESH_INTERVAL_MS = 5_000;

export default function CanvasTaskResultSoundMonitor() {
  useEffect(() => {
    const localTasks = readLocalGenerateTaskResults();
    const parentIds = new Set(localTasks.map((task) => String(task.id || '').trim()).filter(Boolean));
    const observe = createTaskResultObserver((source, id, outcome) => {
      if (source === 'generation' && [...parentIds].some((parentId) => id.startsWith(`${parentId}-`))) return;
      taskResultSoundPlayer.play(outcome, id);
    });
    // Establish the persisted local-task baseline immediately. A task that was
    // already terminal before the canvas opened must not replay its sound, but
    // later local status changes still need to be observed if the log request
    // is slow or unavailable.
    observe('local-generation', localTasks, localTasks);
    let disposed = false;

    const refreshGenerationLogs = async () => {
      const logs = await listGenerationLogs(200);
      if (disposed) return;
      const latest = await refreshUpscaleTaskLogs(logs);
      if (!disposed) {
        const currentLocalTasks = readLocalGenerateTaskResults();
        for (const task of currentLocalTasks) {
          if (typeof task.id === 'string' && !parentIds.has(task.id)) parentIds.add(task.id);
        }
        observe('local-generation', currentLocalTasks);
        observe('generation', latest, logs);
      }
    };

    const refreshVideoTasks = async () => {
      const snapshot = await readVideoTaskResults();
      if (!disposed && snapshot) observe('video', snapshot.latest, snapshot.initial);
    };

    const refreshCangyuanTasks = async (kind: 'music' | '3d') => {
      const { initial, latest } = await readCangyuanTaskResults(kind);
      if (!disposed) observe(kind, latest, initial);
    };

    const refreshCloneTasks = async () => {
      const jobs = await readCloneTaskResults();
      if (!disposed) observe('clone', jobs);
    };

    const stop = watchTaskResultSources([
      refreshGenerationLogs,
      refreshVideoTasks,
      () => refreshCangyuanTasks("music"),
      () => refreshCangyuanTasks("3d"),
      refreshCloneTasks,
    ], REFRESH_INTERVAL_MS);

    const unlock = taskResultSoundPlayer.prime;
    window.addEventListener("click", unlock, true);
    window.addEventListener("keydown", unlock, true);

    return () => {
      disposed = true;
      stop();
      window.removeEventListener("click", unlock, true);
      window.removeEventListener("keydown", unlock, true);
    };
  }, []);

  return null;
}
