import { shouldAnnounceTaskResult, type AnnouncedTaskResult, type TaskResultOutcome } from "./task-result-sound";

const PREFERENCE_KEY = "sanmao-success-sound";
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
  const announced = new Map<string, AnnouncedTaskResult>();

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

  function playTone(outcome: TaskResultOutcome, automatic: boolean) {
    if (!taskResultSoundEnabled()) return;
    if (automatic && nowMs() - lastResultSoundAt < RESULT_SOUND_GAP_MS) return;
    const audioContext = getContext();
    if (!audioContext) return;
    const playNow = () => {
      if (audioContext.state !== "running" || !taskResultSoundEnabled()) return;
      const playedAt = nowMs();
      if (automatic && playedAt - lastResultSoundAt < RESULT_SOUND_GAP_MS) return;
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
      if (automatic) lastResultSoundAt = playedAt;
    };
    if (audioContext.state !== "running") {
      void audioContext.resume().then(playNow).catch(() => undefined);
    } else {
      try { playNow(); } catch { /* Audio is optional. */ }
    }
  }

  return {
    prime,
    play(outcome: TaskResultOutcome, taskId?: string) {
      if (!taskId || shouldAnnounceTaskResult(announced, taskId, outcome, nowMs())) playTone(outcome, true);
    },
    preview: () => playTone("success", false),
  };
}

/** Reuse the unlocked context when switching between workspace surfaces in this document. */
export const taskResultSoundPlayer = createTaskResultSoundPlayer();
