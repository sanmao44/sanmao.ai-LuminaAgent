import type { TaskResultOutcome } from "./task-result-sound";

const PREFERENCE_KEY = "sanmao-success-sound";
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
export function createTaskResultSoundPlayer() {
  let context: AudioContext | null = null;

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

  function play(outcome: TaskResultOutcome) {
    if (!taskResultSoundEnabled()) return;
    const audioContext = getContext();
    if (!audioContext) return;
    const playNow = () => {
      if (audioContext.state !== "running" || !taskResultSoundEnabled()) return;
      const now = audioContext.currentTime;
      const oscillator = audioContext.createOscillator();
      const gain = audioContext.createGain();
      const success = outcome === "success";
      oscillator.type = success ? "sine" : "triangle";
      oscillator.frequency.setValueAtTime(success ? 660 : 420, now);
      oscillator.frequency.exponentialRampToValueAtTime(success ? 990 : 220, now + (success ? 0.16 : 0.2));
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.12, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + (success ? 0.38 : 0.42));
      oscillator.connect(gain);
      gain.connect(audioContext.destination);
      oscillator.start(now);
      oscillator.stop(now + (success ? 0.4 : 0.44));
    };
    if (audioContext.state !== "running") {
      void audioContext.resume().then(playNow).catch(() => undefined);
    } else {
      try { playNow(); } catch { /* Audio is optional. */ }
    }
  }

  return { prime, play };
}

/** Reuse the unlocked context when switching between workspace surfaces in this document. */
export const taskResultSoundPlayer = createTaskResultSoundPlayer();
