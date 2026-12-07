import { MAX_ANNOUNCED_TASK_RESULTS, taskResultAnnouncementKey, type TaskResultOutcome } from "./task-result-sound";

const PREFERENCE_KEY = "sanmao-success-sound";
const ANNOUNCED_KEY = "sanmao-task-result-announcements-v1";
const LAST_PLAYED_KEY = "sanmao-task-result-last-played-at";
// Cover adjacent polls from both the Agent workspace and the Canvas.
const RESULT_SOUND_GAP_MS = 12_000;
const TONE_DURATION_SECONDS = 0.18;
let enabledWithoutStorage = true;

export function taskResultSoundEnabled() {
  try {
    return window.localStorage.getItem(PREFERENCE_KEY) !== "0";
  } catch {
    return enabledWithoutStorage;
  }
}

export function setTaskResultSoundEnabled(enabled: boolean) {
  enabledWithoutStorage = enabled;
  try {
    window.localStorage.setItem(PREFERENCE_KEY, enabled ? "1" : "0");
  } catch {
    // The current browser document still respects the preference.
  }
}

/** Create the browser's best-effort audio player. Task results must survive unavailable audio. */
export function createTaskResultSoundPlayer(nowMs = Date.now) {
  let context: AudioContext | null = null;
  let lastResultSoundAt = -Infinity;
  const announced = new Set<string>();

  function claim(key: string) {
    if (!key) return true;
    if (announced.has(key)) return false;
    announced.add(key);
    if (announced.size > MAX_ANNOUNCED_TASK_RESULTS) {
      const oldest = announced.values().next().value;
      if (oldest !== undefined) announced.delete(oldest);
    }
    try {
      const stored: unknown = JSON.parse(window.localStorage.getItem(ANNOUNCED_KEY) || "[]");
      const keys = Array.isArray(stored) ? stored.filter((item) => typeof item === "string") : [];
      if (keys.includes(key)) return false;
      window.localStorage.setItem(ANNOUNCED_KEY, JSON.stringify([...keys.slice(1 - MAX_ANNOUNCED_TASK_RESULTS), key]));
    } catch {
      // Storage is optional. The current document still deduplicates results.
    }
    return true;
  }

  function getContext() {
    if (typeof window === "undefined" || typeof window.AudioContext === "undefined") return null;
    try {
      if (!context || context.state === "closed") context = new window.AudioContext();
    } catch {
      return null;
    }
    return context;
  }

  function prime() {
    if (!taskResultSoundEnabled()) return;
    const audioContext = getContext();
    if (audioContext && audioContext.state !== "running") void audioContext.resume().catch(() => undefined);
  }

  function playTone(outcome: TaskResultOutcome, automatic: boolean, key = "") {
    if (!taskResultSoundEnabled()) return;
    if (key && announced.has(key)) return;
    const audioContext = getContext();
    if (!audioContext) return;
    const playNow = () => {
      if (audioContext.state !== "running" || !taskResultSoundEnabled() || !claim(key)) return;
      const playedAt = nowMs();
      if (automatic) {
        const recentlyPlayed = (previous: number) => previous <= playedAt && playedAt - previous < RESULT_SOUND_GAP_MS;
        if (recentlyPlayed(lastResultSoundAt)) return;
        try {
          const previous = window.localStorage.getItem(LAST_PLAYED_KEY);
          if (previous !== null && recentlyPlayed(Number(previous))) return;
        } catch { /* The in-document cooldown still applies. */ }
      }
      const now = audioContext.currentTime;
      const oscillator = audioContext.createOscillator();
      const gain = audioContext.createGain();
      const success = outcome === "success";
      oscillator.type = "sine";
      oscillator.frequency.setValueAtTime(success ? 720 : 400, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.12, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + TONE_DURATION_SECONDS);
      oscillator.connect(gain);
      gain.connect(audioContext.destination);
      oscillator.start(now);
      oscillator.stop(now + TONE_DURATION_SECONDS);
      if (automatic) {
        lastResultSoundAt = playedAt;
        try { window.localStorage.setItem(LAST_PLAYED_KEY, String(playedAt)); }
        catch { /* The in-document cooldown still applies. */ }
      }
    };
    const announce = () => {
      // Share both the task claim and the burst cooldown across tabs.
      const locks = automatic && window.navigator?.locks;
      if (locks) return locks.request(ANNOUNCED_KEY, playNow);
      playNow();
    };
    if (audioContext.state !== "running") {
      void audioContext.resume().then(announce).catch(() => undefined);
    } else {
      try { void announce()?.catch(() => undefined); } catch { /* Audio is optional. */ }
    }
  }

  return {
    prime,
    play(outcome: TaskResultOutcome, taskId?: string) {
      playTone(outcome, true, taskResultAnnouncementKey(taskId, outcome));
    },
    preview: () => playTone("success", false),
  };
}

/** Reuse the unlocked context when switching between workspace surfaces in this document. */
export const taskResultSoundPlayer = createTaskResultSoundPlayer();
