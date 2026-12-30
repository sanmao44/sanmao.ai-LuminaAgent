"use client";

import { useCallback, useRef, useState } from "react";
import { startWorkspaceSync, type WorkspaceSyncStatus } from "@/lib/workspace";

/** Presentation only: a later autosave must not bring back first-load guidance. */
export function useCanvasWorkspaceSync() {
  const [status, setStatus] = useState<WorkspaceSyncStatus>("idle");
  const [initial, setInitial] = useState(true);
  const paused = useRef(false);
  const session = useRef<ReturnType<typeof startWorkspaceSync> | null>(null);
  const start = useCallback((onRestored: () => void) => {
    const stop = startWorkspaceSync({
      onRestored,
      paused: () => paused.current,
      onStatus(next) {
        setStatus(next);
        if (next === "synced") setInitial(false);
      },
    });
    session.current = stop;
    return () => {
      session.current = null;
      stop();
    };
  }, []);
  const retry = useCallback(() => session.current?.retry(), []);
  const continueLocally = useCallback(() => setInitial(false), []);
  return { status, initial, start, retry, continueLocally, paused };
}
