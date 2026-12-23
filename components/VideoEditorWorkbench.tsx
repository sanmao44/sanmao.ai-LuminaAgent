"use client";

import WorkspaceIcon from "@/components/WorkspaceIcon";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type WheelEvent as ReactWheelEvent } from "react";
import type {
  CanvasDocument,
  CanvasNode,
  CanvasVideoEditorClip,
  CanvasVideoEditorLayoutMode,
  CanvasVideoEditorState,
  CanvasVideoEditorTrack,
} from "@/lib/canvas/types";
import SelectMenu from "@/components/SelectMenu";
import {
  addVideoEditorCaption,
  addVideoEditorSpeechCaptions,
  clipEnd,
  clipsAtTime,
  moveVideoEditorClip,
  normalizeVideoEditorState,
  removeVideoEditorClip,
  splitVideoEditorClip,
  toggleVideoEditorTrackEnabled,
  toggleVideoEditorTrackMute,
  trimVideoEditorClip,
  updateVideoEditorClip,
  videoEditorAudioGain,
  videoEditorLayoutRegion,
  videoEditorMotionTransform,
  videoEditorTextBox,
} from "@/lib/canvas/video-editor";

type VideoEditorWorkbenchProps = {
  node: CanvasNode;
  document: CanvasDocument;
  onClose: () => void;
  onChange?: (state: CanvasVideoEditorState) => void;
  onCreate: (state: CanvasVideoEditorState, selectedClipId: string | null) => void | Promise<void>;
};

type TrimState = { clipId: string; edge: "start" | "end"; before: CanvasVideoEditorState } | null;
type MoveState = { clipId: string; track: CanvasVideoEditorTrack; offset: number; before: CanvasVideoEditorState } | null;
type PreviewMoveState = { clipId: string; startX: number; startY: number; pointerX: number; pointerY: number; before: CanvasVideoEditorState } | null;

const TRACKS: Array<{ id: CanvasVideoEditorTrack; label: string; icon: string }> = [
  { id: "video", label: "视频 · V1", icon: "video" },
  { id: "audio", label: "音频 · A1", icon: "audio" },
  { id: "reference-audio", label: "参考环境音 / 音乐 · A2", icon: "music" },
  { id: "caption", label: "字幕", icon: "caption" },
  { id: "graphics", label: "画面字卡", icon: "image" },
  { id: "broll", label: "B-roll", icon: "video" },
  { id: "effect", label: "动效", icon: "motion" },
];

const MIN_CLIP_DURATION = 0.05;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

/**
 * Drags inside the workbench end on window rather than on the element that
 * started them. The modal backdrop stops pointer propagation so the canvas
 * never reacts to editor input, and React's synthetic stopPropagation cancels
 * the native event before bubble-phase window listeners can see it. Capture
 * phase listeners still receive every move, so drags keep working.
 */
function watchPointerDrag(handleMove: (event: PointerEvent) => void, handleEnd: () => void) {
  window.addEventListener("pointermove", handleMove, true);
  window.addEventListener("pointerup", handleEnd, true);
  window.addEventListener("pointercancel", handleEnd, true);
  return () => {
    window.removeEventListener("pointermove", handleMove, true);
    window.removeEventListener("pointerup", handleEnd, true);
    window.removeEventListener("pointercancel", handleEnd, true);
  };
}

function secondsLabel(value: number, detailed = false) {
  const safe = Math.max(0, value);
  const minutes = Math.floor(safe / 60);
  const seconds = Math.floor(safe % 60);
  const tenths = Math.floor((safe * 10) % 10);
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}${detailed && tenths ? `.${tenths}` : ""}`;
}

function sourceNodeForClip(document: CanvasDocument, clip: CanvasVideoEditorClip) {
  return clip.sourceNodeId ? document.nodes.find((item) => item.id === clip.sourceNodeId) : undefined;
}

function clipLabel(clip: CanvasVideoEditorClip) {
  return clip.text?.trim() || clip.name || (clip.type === "caption" ? "字幕" : "素材");
}

function aspectRatioFromText(value: unknown) {
  const match = String(value || "").trim().match(/^(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)$/);
  if (!match) return null;
  const width = Number(match[1]);
  const height = Number(match[2]);
  const ratio = width / height;
  return Number.isFinite(ratio) && ratio > 0 ? ratio : null;
}

const ASPECT_PRESETS = ["16:9", "9:16", "1:1", "4:3", "21:9"] as const;
const RESOLUTION_PRESETS = ["720p", "1080p", "2K", "4K"] as const;

function projectDimensions(aspect: string, resolution: string | undefined) {
  const height = resolution === "720p" ? 720 : resolution === "2K" ? 1440 : resolution === "4K" ? 2160 : 1080;
  const ratio = aspectRatioFromText(aspect) || 16 / 9;
  const width = Math.max(1, Math.round(height * ratio));
  return { width, height };
}

function graphicsStyleFlags(value: string | undefined) {
  const style = String(value || "").toLocaleLowerCase();
  return {
    card: /card|box|solid|label|tag|banner|色块|卡片|标签|底板/u.test(style),
    outline: /outline|outlined|stroke|描边|空心/u.test(style),
  };
}

function effectFlags(value: string | undefined) {
  const effect = String(value || "").toLocaleLowerCase();
  return {
    flash: /flash|strobe|white|闪白|白闪|闪烁|闪光/iu.test(effect),
    dark: /black|dark|fade.?to.?black|变暗|黑场|暗场/iu.test(effect),
    grayscale: /gray|greyscale|grayscale|black.?and.?white|黑白|灰度/iu.test(effect),
    blur: /blur|soft|模糊|柔焦/iu.test(effect),
    vignette: /vignette|暗角/iu.test(effect),
  };
}

function graphicsPreviewPresentation(clip: CanvasVideoEditorClip, previewFontSize: number): CSSProperties {
  const flags = graphicsStyleFlags(clip.graphicsStyle);
  const backgroundOpacity = clip.captionBackgroundOpacity ?? (flags.card ? 0.72 : 0);
  return {
    background: `rgba(0, 0, 0, ${backgroundOpacity})`,
    fontWeight: 850,
    letterSpacing: flags.card ? "0.04em" : "0.02em",
    textShadow: flags.outline ? "none" : "0 2px 10px rgba(0,0,0,.72)",
    WebkitTextStroke: flags.outline ? `${Math.max(1, Math.round(previewFontSize * 0.045))}px rgba(0,0,0,.9)` : undefined,
  };
}

export default function VideoEditorWorkbench({ node, document, onClose, onChange, onCreate }: VideoEditorWorkbenchProps) {
  const persistedState = useMemo(() => normalizeVideoEditorState(node.data.videoEditor), [node.data.videoEditor]);
  const [draft, setDraft] = useState(persistedState);
  const [currentTime, setCurrentTime] = useState(0);
  const [selectedClipId, setSelectedClipId] = useState<string | null>(persistedState.clips.find((clip) => clip.track === "video")?.id || null);
  const [playing, setPlaying] = useState(false);
  const [transportRate, setTransportRate] = useState(1);
  const [toolMode, setToolMode] = useState<"select" | "razor">("select");
  const [timeDisplayMode, setTimeDisplayMode] = useState<"seconds" | "frames">("seconds");
  const [extraTrackIds, setExtraTrackIds] = useState<CanvasVideoEditorTrack[]>([]);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [inPoint, setInPoint] = useState<number | null>(null);
  const [outPoint, setOutPoint] = useState<number | null>(null);
  const [timelineZoom, setTimelineZoom] = useState(72);
  const [trim, setTrim] = useState<TrimState>(null);
  const [move, setMove] = useState<MoveState>(null);
  const [previewMove, setPreviewMove] = useState<PreviewMoveState>(null);
  const [scrubbing, setScrubbing] = useState(false);
  const [history, setHistory] = useState<CanvasVideoEditorState[]>([]);
  const [future, setFuture] = useState<CanvasVideoEditorState[]>([]);
  const [creating, setCreating] = useState(false);
  const [speechCaptionMessage, setSpeechCaptionMessage] = useState<string | null>(null);
  const [previewBounds, setPreviewBounds] = useState({ width: 0, height: 0, viewportWidth: 0, viewportHeight: 0 });
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const brollVideoRefs = useRef(new Map<string, HTMLVideoElement>());
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioRefs = useRef(new Map<string, HTMLAudioElement>());
  const draftRef = useRef(persistedState);
  const localDraftSignatureRef = useRef<string | null>(null);
  const workbenchNodeIdRef = useRef(node.id);
  const previewColumnRef = useRef<HTMLDivElement | null>(null);
  const timelineRef = useRef<HTMLDivElement | null>(null);
  const trackLabelsRef = useRef<HTMLDivElement | null>(null);
  const videoLaneRef = useRef<HTMLDivElement | null>(null);
  const suppressNextClipClickRef = useRef(false);
  const duration = Math.max(1, draft.projectDuration);
  const selectedClip = draft.clips.find((clip) => clip.id === selectedClipId) || null;
  const selectedSpeechSource = selectedClip && (selectedClip.track === "audio" || selectedClip.track === "reference-audio")
    ? sourceNodeForClip(document, selectedClip)
    : undefined;
  const selectedSpeechText = selectedSpeechSource?.data.speechGeneration?.text?.trim() || "";
  const selectedSpeechDurationMs = Number(selectedSpeechSource?.data.sourceDurationMs || selectedSpeechSource?.data.durationMs);
  const selectedSpeechDuration = Number.isFinite(selectedSpeechDurationMs) && selectedSpeechDurationMs > 0
    ? Math.max(0, Math.min(
      selectedClip?.duration || 0,
      Math.max(0, selectedSpeechDurationMs / 1000 - (selectedClip?.sourceOffset || 0)) / (selectedClip?.playbackRate || 1),
    ))
    : 0;
  const activeClips = clipsAtTime(draft, currentTime);
  const activeVideo = activeClips.find((clip) => clip.track === "video");
  const activeAudio = activeClips.find((clip) => clip.track === "audio" || clip.track === "reference-audio");
  const activeCaption = activeClips.filter((clip) => clip.track === "caption").at(-1);
  const activeGraphics = activeClips.filter((clip) => clip.track === "graphics").at(-1);
  const activeBrollClips = activeClips.filter((clip) => clip.track === "broll");
  const activeEffects = activeClips.filter((clip) => clip.track === "effect");
  const previewNode = activeVideo ? sourceNodeForClip(document, activeVideo) : undefined;
  const activeAudioClips = activeClips.filter((clip) => clip.track === "audio" || clip.track === "reference-audio");
  const videoSourceAvailable = draft.clips.some((clip) => {
    const source = sourceNodeForClip(document, clip);
    return clip.track === "video" && !draft.disabledTracks?.includes("video") && source?.type === "media" && (source.data.kind === "video" || source.data.kind === "image") && Boolean(source.data.url);
  });

  useEffect(() => {
    const column = previewColumnRef.current;
    if (!column) return;
    const syncBounds = () => {
      setPreviewBounds({
        width: column.clientWidth,
        height: column.clientHeight,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
      });
    };
    syncBounds();
    const observer = new ResizeObserver(syncBounds);
    observer.observe(column);
    window.addEventListener("resize", syncBounds);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", syncBounds);
    };
  }, []);

  useEffect(() => {
    const persistedSignature = JSON.stringify(persistedState);
    const draftSignature = JSON.stringify(draftRef.current);
    const nodeChanged = workbenchNodeIdRef.current !== node.id;
    // A local drag can update the draft before pointer-up commits it. Keep it
    // authoritative while the parent document catches up, otherwise a sibling
    // canvas update would unexpectedly restore the old timeline.
    if (!nodeChanged && localDraftSignatureRef.current !== null) {
      if (persistedSignature === localDraftSignatureRef.current) {
        localDraftSignatureRef.current = null;
      }
      return;
    }
    if (!nodeChanged && persistedSignature === draftSignature) return;

    workbenchNodeIdRef.current = node.id;
    localDraftSignatureRef.current = null;
    setDraft(persistedState);
    draftRef.current = persistedState;
    setHistory([]);
    setFuture([]);
    setCurrentTime(0);
    setPlaying(false);
    setTransportRate(1);
    setTimeDisplayMode("seconds");
    setExtraTrackIds([]);
    setInPoint(null);
    setOutPoint(null);
    setCreating(false);
    setTrim(null);
    setMove(null);
    setPreviewMove(null);
    setSelectedClipId(persistedState.clips.find((clip) => clip.track === "video")?.id || null);
  }, [node.id, persistedState]);

  useEffect(() => {
    if (selectedClipId && !draft.clips.some((clip) => clip.id === selectedClipId)) {
      setSelectedClipId(null);
    }
    setCurrentTime((value) => Math.min(value, Math.max(1, draft.projectDuration)));
  }, [draft.clips, draft.projectDuration, selectedClipId]);

  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => {
      setCurrentTime((value) => {
        const next = value + 0.08 * transportRate;
        if (next >= duration) {
          setPlaying(false);
          return duration;
        }
        if (next <= 0) {
          setPlaying(false);
          return 0;
        }
        return next;
      });
    }, 80);
    return () => window.clearInterval(timer);
  }, [duration, playing, transportRate]);

  useEffect(() => {
    const video = videoRef.current;
    if (video && activeVideo) {
      const playbackRate = activeVideo.playbackRate || 1;
      const nextTime = Math.max(0, (currentTime - activeVideo.start) * playbackRate + activeVideo.sourceOffset);
      try {
        if (Math.abs(video.currentTime - nextTime) > 0.12) video.currentTime = nextTime;
      } catch {
        // The source can be replaced while metadata is loading; playback will
        // be synchronized again on the next render once the element is ready.
      }
      video.playbackRate = playbackRate * (transportRate > 0 ? transportRate : 1);
      // A reference-video clip may carry the original soundtrack, but clone
      // projects expose that sound as the explicit A2 track. Keep V1 visual
      // only whenever A1/A2 is present so preview matches the exported mix.
      video.volume = draft.mutedTracks.includes("video") || activeAudioClips.length > 0
        ? 0
        : clamp(activeVideo.volume ?? 1, 0, 1);
      if (playing && transportRate > 0) void video.play().catch(() => setPlaying(false));
      else video.pause();
    } else {
      video?.pause();
    }
    const activeIds = new Set(activeAudioClips.map((clip) => clip.id));
    const primaryAudio = activeAudioClips[0];
    if (audioRef.current && primaryAudio) audioRefs.current.set(primaryAudio.id, audioRef.current);
    audioRefs.current.forEach((audio, id) => {
      const clip = activeAudioClips.find((item) => item.id === id);
      if (!clip) {
        audio.pause();
        audioRefs.current.delete(id);
        return;
      }
      const nextTime = Math.max(0, currentTime - clip.start + clip.sourceOffset);
      try {
        if (Math.abs(audio.currentTime - nextTime) > 0.12) audio.currentTime = nextTime;
      } catch {
        // Ignore transient media state errors while an audio source is loading.
      }
      audio.playbackRate = (clip.playbackRate || 1) * (transportRate > 0 ? transportRate : 1);
      audio.volume = draft.mutedTracks.includes(clip.track) ? 0 : videoEditorAudioGain(draft, clip, currentTime);
      if (playing && transportRate > 0) void audio.play().catch(() => setPlaying(false));
      else audio.pause();
    });
    if (!activeIds.size) audioRefs.current.forEach((audio) => audio.pause());
  }, [activeAudioClips, activeVideo, currentTime, draft.mutedTracks, playing, transportRate]);

  useEffect(() => {
    const activeIds = new Set(activeBrollClips.map((clip) => clip.id));
    brollVideoRefs.current.forEach((video, id) => {
      if (!activeIds.has(id)) {
        video.pause();
        brollVideoRefs.current.delete(id);
      }
    });
    activeBrollClips.forEach((clip) => {
      const video = brollVideoRefs.current.get(clip.id);
      if (!video) return;
      const nextTime = Math.max(0, (currentTime - clip.start) * (clip.playbackRate || 1) + clip.sourceOffset);
      try {
        if (Math.abs(video.currentTime - nextTime) > 0.12) video.currentTime = nextTime;
      } catch {
        // The B-roll source may still be loading metadata.
      }
      video.playbackRate = (clip.playbackRate || 1) * (transportRate > 0 ? transportRate : 1);
      if (playing && transportRate > 0) void video.play().catch(() => undefined);
      else video.pause();
    });
  }, [activeBrollClips, currentTime, playing, transportRate]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }
      const target = event.target instanceof HTMLElement ? event.target : null;
      const typing = Boolean(target?.matches("input, textarea, select, button, [role=\"button\"], [contenteditable=\"true\"]") || target?.isContentEditable);
      if (event.code !== "Space" || typing) return;
      event.preventDefault();
      event.stopPropagation();
      setPlaying((value) => {
        if (!value) setTransportRate(1);
        return !value;
      });
    };
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [onClose]);

  const sameDraft = (left: CanvasVideoEditorState, right: CanvasVideoEditorState) => JSON.stringify(left) === JSON.stringify(right);
  const applyDraft = (next: CanvasVideoEditorState) => {
    const normalized = normalizeVideoEditorState(next);
    draftRef.current = normalized;
    localDraftSignatureRef.current = JSON.stringify(normalized);
    setDraft(normalized);
  };
  const persistDraft = (next: CanvasVideoEditorState) => {
    const normalized = normalizeVideoEditorState(next);
    localDraftSignatureRef.current = JSON.stringify(normalized);
    onChange?.(normalized);
  };
  const commitHistory = (previous: CanvasVideoEditorState, next: CanvasVideoEditorState) => {
    if (sameDraft(previous, next)) return;
    setHistory((stack) => [...stack, previous].slice(-50));
    setFuture([]);
  };
  const emit = (next: CanvasVideoEditorState) => {
    const normalized = normalizeVideoEditorState(next);
    if (sameDraft(draftRef.current, normalized)) return;
    commitHistory(draftRef.current, normalized);
    applyDraft(normalized);
    persistDraft(normalized);
  };
  const generateSpeechCaptions = () => {
    if (!selectedClip || !selectedSpeechSource || !selectedSpeechText) {
      setSpeechCaptionMessage("这个音频片段没有可用的配音原文。");
      return;
    }
    if (selectedSpeechDuration < MIN_CLIP_DURATION) {
      setSpeechCaptionMessage("先播放一次音频，让系统读取时长后再生成字幕。");
      return;
    }
    const result = addVideoEditorSpeechCaptions(draft, {
      sourceNodeId: selectedClip.sourceNodeId || "",
      sourceClipId: selectedClip.id,
      start: selectedClip.start,
      durationSeconds: selectedSpeechDuration,
      sourceOffset: selectedClip.sourceOffset,
      sourceDurationSeconds: selectedSpeechDurationMs / 1000,
      playbackRate: selectedClip.playbackRate,
      text: selectedSpeechText,
    });
    if (result.reason) {
      const message = result.reason === "caption-overlap"
        ? "当前时间段已有其他字幕，请先移动或删除它们。"
        : result.reason === "invalid-duration"
          ? "音频时长还不可用，请稍后重试。"
          : "这条配音没有可生成的字幕文本。";
      setSpeechCaptionMessage(message);
      return;
    }
    emit(result.state);
    setSelectedClipId(result.clipIds[0] || null);
    setSpeechCaptionMessage("字幕时间按原文长度估算；再次生成会替换此音频片段的自动草稿。");
  };
  const undo = () => {
    const previous = history.at(-1);
    if (!previous) return;
    const current = draftRef.current;
    setHistory((stack) => stack.slice(0, -1));
    setFuture((stack) => [current, ...stack].slice(0, 50));
    applyDraft(previous);
    persistDraft(previous);
  };
  const redo = () => {
    const next = future[0];
    if (!next) return;
    const current = draftRef.current;
    setFuture((stack) => stack.slice(1));
    setHistory((stack) => [...stack, current].slice(-50));
    applyDraft(next);
    persistDraft(next);
  };
  const visibleTracks = TRACKS.filter((track) => track.id === "video" || draft.clips.some((clip) => clip.track === track.id));
  const visibleTrackIds = new Set<CanvasVideoEditorTrack>([
    ...visibleTracks.map((track) => track.id),
    ...extraTrackIds,
  ]);
  const allTracks = TRACKS.filter((track) => visibleTrackIds.has(track.id));
  const canAddTrack = allTracks.length < TRACKS.length;
  const addTrack = () => {
    const nextTrack = TRACKS.find((track) => !visibleTrackIds.has(track.id));
    if (nextTrack) setExtraTrackIds((current) => [...current, nextTrack.id]);
  };
  const timelineWidth = Math.max(560, duration * timelineZoom);
  const rulerInterval = timelineZoom < 56 ? 2 : 1;
  const timelineLabelWidth = () => {
    // Labels now live in a fixed sibling column; keep this helper for older
    // diagnostics while ensuring coordinates are always timeline-local.
    return 0;
  };
  const adjustTimelineZoom = (delta: number, anchorClientX?: number) => {
    const previous = timelineZoom;
    const next = clamp(previous + delta, 36, 180);
    if (next === previous) return;
    const timeline = timelineRef.current;
    const timelineRect = timeline?.getBoundingClientRect();
    const anchorX = timeline && timelineRect
      ? anchorClientX === undefined ? timeline.clientWidth / 2 : anchorClientX - timelineRect.left
      : 0;
    const anchorTime = timeline && timelineRect
      ? Math.max(0, (timeline.scrollLeft + anchorX - timelineLabelWidth()) / previous)
      : currentTime;
    setTimelineZoom(next);
    window.requestAnimationFrame(() => {
      if (!timeline) return;
       timeline.scrollLeft = Math.max(0, anchorTime * next + timelineLabelWidth() - anchorX);
    });
  };
  const projectAspect = aspectRatioFromText(draft.aspect) || 16 / 9;
  const projectSize = projectDimensions(draft.aspect, draft.resolution);
  const timecodeLabel = (value: number, detailed = false) => timeDisplayMode === "frames"
    ? `${Math.max(0, Math.round(value * draft.fps))}f`
    : secondsLabel(value, detailed);
  // The editor viewport is the project canvas. Keep it fixed to the project
  // aspect and let `contain` add letterboxing inside it; changing the viewport
  // to the source ratio makes a portrait clip look like it fills the canvas
  // and encourages accidental cropping.
  const previewAspect = projectAspect;
  const previewFrameStyle = useMemo<CSSProperties>(() => {
    if (!previewBounds.width) return { aspectRatio: String(previewAspect) };
    // Keep the project viewport ratio while giving the compact layout enough room
    // for the inspector and timeline. The body becomes a vertical scroller on
    // narrow viewports, so the preview never overlaps the inspector.
    const cssHeightLimit = previewBounds.viewportWidth <= 560 ? 220 : previewBounds.viewportWidth <= 820 ? 260 : 420;
    // Leave the transport row (43px) and its gap in the measured column when tracks are added.
    const availableHeight = previewBounds.viewportWidth >= 1024 ? Math.max(1, previewBounds.height - 56) : cssHeightLimit;
    const maxHeight = Math.min(availableHeight, Math.max(180, Math.min(cssHeightLimit, previewBounds.viewportHeight * 0.42)));
    const width = Math.min(previewBounds.width, maxHeight * previewAspect);
    return {
      width: `${Math.round(width)}px`,
      height: `${Math.round(width / previewAspect)}px`,
      aspectRatio: String(previewAspect),
    };
  }, [previewAspect, previewBounds]);
  const previewPlaybarStyle: CSSProperties = previewFrameStyle.width
    ? { width: `max(min(100%, 480px), ${previewFrameStyle.width})`, alignSelf: "center" }
    : {};
  const captionPreviewStyle: CSSProperties = activeCaption
    ? {
      left: `${50 + (activeCaption.x || 0) * 50}%`,
      bottom: `${17 + (activeCaption.y || 0) * 45}%`,
      maxWidth: "82%",
      transform: "translate(-50%, 50%)",
      fontSize: `${Math.max(10, Math.round((activeCaption.fontSize || 42) * Math.max(0.25, (Number.parseFloat(String(previewFrameStyle.width || 0)) || 0) / projectSize.width)))}px`,
      opacity: activeCaption.opacity ?? 1,
      background: `rgba(0, 0, 0, ${activeCaption.captionBackgroundOpacity ?? 0.68})`,
    }
    : {};
  const graphicsPreviewFontSize = Math.max(10, Math.round((activeGraphics?.fontSize || 48) * Math.max(0.25, (Number.parseFloat(String(previewFrameStyle.width || 0)) || 0) / projectSize.width)));
  const activeGraphicsTextBox = activeGraphics ? videoEditorTextBox(activeGraphics) : undefined;
  const graphicsPreviewStyle: CSSProperties = activeGraphics
    ? {
      ...(activeGraphicsTextBox
        ? {
          left: `${(activeGraphicsTextBox.x + activeGraphicsTextBox.width / 2) * 100}%`,
          top: `${(activeGraphicsTextBox.y + activeGraphicsTextBox.height / 2) * 100}%`,
          width: `${activeGraphicsTextBox.width * 100}%`,
          maxWidth: `${activeGraphicsTextBox.width * 100}%`,
          transform: "translate(-50%, -50%)",
        }
        : {
          left: `${50 + (activeGraphics.x || 0) * 50}%`,
          bottom: `${17 + (activeGraphics.y || 0) * 45}%`,
          maxWidth: "82%",
          transform: "translate(-50%, 50%)",
        }),
      fontSize: `${graphicsPreviewFontSize}px`,
      opacity: activeGraphics.opacity ?? 1,
      ...graphicsPreviewPresentation(activeGraphics, graphicsPreviewFontSize),
    }
    : {};
  const previewEffectFlags = activeEffects.reduce((result, clip) => {
    const next = effectFlags(clip.effect || clip.name);
    return {
      flash: result.flash || next.flash,
      dark: result.dark || next.dark,
      grayscale: result.grayscale || next.grayscale,
      blur: result.blur || next.blur,
      vignette: result.vignette || next.vignette,
    };
  }, { flash: false, dark: false, grayscale: false, blur: false, vignette: false });
  const previewEffectFilter = [
    previewEffectFlags.grayscale ? "grayscale(1)" : "",
    previewEffectFlags.blur ? "blur(5px)" : "",
  ].filter(Boolean).join(" ") || undefined;
  const activeLayout = activeVideo?.layout;
  const activeLayoutRegion = activeVideo ? videoEditorLayoutRegion(activeLayout) : { x: 0, y: 0, width: 1, height: 1, radius: 0 };
  // Kept as an explicit mode flag for backwards-compatible diagnostics; transforms now work in both fit modes.
  const previewContainsSource = false;
  const previewStyle: CSSProperties = {
    ...(() => {
      const motion = activeVideo ? videoEditorMotionTransform(activeVideo, currentTime) : { x: 0, y: 0, scale: 1 };
      return {
        transform: previewContainsSource
          ? "translate(0px, 0px) scale(1)"
          : `translate(${((activeVideo?.x || 0) + motion.x) * 50}%, ${((activeVideo?.y || 0) + motion.y) * 50}%) scale(${(activeVideo?.scale || 1) * motion.scale})`,
      };
    })(),
    transformOrigin: "center center",
    opacity: activeVideo?.opacity ?? 1,
    filter: previewEffectFilter,
    objectFit: activeVideo?.fit || "contain",
    position: "absolute",
    left: `${activeLayoutRegion.x * 100}%`,
    top: `${activeLayoutRegion.y * 100}%`,
    width: `${activeLayoutRegion.width * 100}%`,
    height: `${activeLayoutRegion.height * 100}%`,
    borderRadius: `${activeLayoutRegion.radius * 100}%`,
  };
  const brollPreviewStyle = (clip: CanvasVideoEditorClip): CSSProperties => ({
    position: "absolute",
    left: `${50 + (clip.x || 0) * 50}%`,
    top: `${50 + (clip.y || 0) * 50}%`,
    width: `${Math.max(10, (clip.scale || 1) * 100)}%`,
    height: `${Math.max(10, (clip.scale || 1) * 100)}%`,
    transform: "translate(-50%, -50%)",
    objectFit: clip.fit || "cover",
    opacity: clip.opacity ?? 1,
    filter: previewEffectFilter,
    pointerEvents: "none",
  });
  const previewLayoutStyle: CSSProperties = activeLayout
    ? { background: activeLayout.backgroundColor || "#000" }
    : {};

  const seek = (time: number, clearSelection = false) => {
    setPlaying(false);
    setCurrentTime(clamp(time, 0, duration));
    if (clearSelection) setSelectedClipId(null);
  };

  const playAtRate = (rate: number) => {
    setTransportRate(rate);
    setPlaying(true);
  };

  const togglePlayback = () => {
    if (playing) setPlaying(false);
    else playAtRate(1);
  };

  const setClipPatch = (patch: Partial<CanvasVideoEditorClip>) => {
    if (!selectedClip) return;
    emit(updateVideoEditorClip(draft, selectedClip.id, patch));
  };

  const splitCandidate = (() => {
    if (selectedClip && currentTime > selectedClip.start + MIN_CLIP_DURATION && currentTime < clipEnd(selectedClip) - MIN_CLIP_DURATION) return selectedClip;
    const active = draft.clips.find((clip) => (clip.track === "video" || clip.track === "broll") && currentTime > clip.start + MIN_CLIP_DURATION && currentTime < clipEnd(clip) - MIN_CLIP_DURATION);
    return active || draft.clips.find((clip) => (clip.track === "audio" || clip.track === "reference-audio") && currentTime > clip.start + MIN_CLIP_DURATION && currentTime < clipEnd(clip) - MIN_CLIP_DURATION) || null;
  })();

  const splitSelected = () => {
    if (!splitCandidate) return;
    const next = splitVideoEditorClip(draft, splitCandidate.id, currentTime);
    if (next === draft) return;
    emit(next);
    setSelectedClipId(`${splitCandidate.id}-split-${Math.round(currentTime * 1000)}`);
  };

  const deleteSelected = () => {
    if (!selectedClip) return;
    const next = removeVideoEditorClip(draft, selectedClip.id);
    emit(next);
    setSelectedClipId(next.clips.find((clip) => clip.track === selectedClip.track)?.id || null);
  };

  const canSplitSelected = Boolean(splitCandidate);

  const timeFromClientX = (clientX: number) => {
    const timeline = timelineRef.current;
    if (!timeline) return 0;
    const rect = timeline.getBoundingClientRect();
    return clamp((clientX - rect.left + timeline.scrollLeft - timelineLabelWidth()) / timelineZoom, 0, duration);
  };

  const scrubFromClientX = (clientX: number, clearSelection = false) => {
    seek(timeFromClientX(clientX), clearSelection);
  };

  const beginScrub = (event: ReactPointerEvent<HTMLDivElement>, clearSelection = false) => {
    if (event.button !== 0 || trim) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setScrubbing(true);
    scrubFromClientX(event.clientX, clearSelection);
  };

  const continueScrub = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!scrubbing || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
    scrubFromClientX(event.clientX);
  };

  const endScrub = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    setScrubbing(false);
  };

  const beginTrim = (event: ReactPointerEvent<HTMLButtonElement>, clipId: string, edge: "start" | "end") => {
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    setSelectedClipId(clipId);
    setTrim({ clipId, edge, before: draftRef.current });
  };

  const snapMoveStart = (clip: CanvasVideoEditorClip, requested: number) => {
    const candidates = [0, ...draft.clips
      .filter((item) => item.id !== clip.id && item.track === clip.track)
      .flatMap((item) => [item.start, clipEnd(item)])];
    const threshold = Math.max(0.08, 10 / timelineZoom);
    if (!snapEnabled) return Math.max(0, requested);
    const nearest = candidates.reduce<{ value: number; distance: number } | null>((best, value) => {
      const distance = Math.abs(value - requested);
      return distance <= threshold && (!best || distance < best.distance) ? { value, distance } : best;
    }, null);
    return Math.max(0, nearest?.value ?? requested);
  };

  const beginMove = (event: ReactPointerEvent<HTMLButtonElement>, clip: CanvasVideoEditorClip) => {
    if (event.button !== 0 || trim) return;
    event.preventDefault();
    event.stopPropagation();
    setSelectedClipId(clip.id);
    const point = timeFromClientX(event.clientX);
    if (toolMode === "razor") {
      const next = splitVideoEditorClip(draftRef.current, clip.id, point);
      if (next !== draftRef.current) {
        emit(next);
        setSelectedClipId(`${clip.id}-split-${Math.round(point * 1000)}`);
      }
      suppressNextClipClickRef.current = true;
      return;
    }
    setMove({ clipId: clip.id, track: clip.track, offset: point - clip.start, before: draftRef.current });
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const continueMove = (clientX: number) => {
    if (!move) return;
    const clip = draftRef.current.clips.find((item) => item.id === move.clipId);
    if (!clip) return;
    const requested = timeFromClientX(clientX) - move.offset;
    const nextStart = snapMoveStart(clip, requested);
    if (Math.abs(nextStart - clip.start) > 0.002) suppressNextClipClickRef.current = true;
    applyDraft(moveVideoEditorClip(draftRef.current, clip.id, nextStart));
  };

  const beginPreviewMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!activeVideo || event.button !== 0 || trim || move) return;
    const target = event.target as HTMLElement;
    if (target.closest("button, input, output")) return;
    event.preventDefault();
    event.stopPropagation();
    setPreviewMove({ clipId: activeVideo.id, startX: activeVideo.x || 0, startY: activeVideo.y || 0, pointerX: event.clientX, pointerY: event.clientY, before: draftRef.current });
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const continuePreviewMove = (clientX: number, clientY: number) => {
    if (!previewMove) return;
    const width = Math.max(1, Number.parseFloat(String(previewFrameStyle.width)) || previewBounds.width);
    const height = Math.max(1, previewFrameStyle.height ? Number.parseFloat(String(previewFrameStyle.height)) : width / projectAspect);
    const nextX = clamp(previewMove.startX + ((clientX - previewMove.pointerX) / width) * 2, -1, 1);
    const nextY = clamp(previewMove.startY + ((clientY - previewMove.pointerY) / height) * 2, -1, 1);
    applyDraft(updateVideoEditorClip(draftRef.current, previewMove.clipId, { x: nextX, y: nextY }));
  };

  const adjustPreviewScale = (event: ReactWheelEvent<HTMLDivElement>) => {
    if (!activeVideo) return;
    event.preventDefault();
    event.stopPropagation();
    const nextScale = clamp((activeVideo.scale || 1) * (event.deltaY > 0 ? 0.94 : 1.06), 0.1, 4);
    emit(updateVideoEditorClip(draft, activeVideo.id, { scale: Number(nextScale.toFixed(2)) }));
  };

  const handleTimelineWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    const timeline = timelineRef.current;
    if (!timeline) return;
    if (event.ctrlKey || event.metaKey || event.altKey) {
      event.preventDefault();
      event.stopPropagation();
      adjustTimelineZoom(event.deltaY > 0 ? -10 : 10, event.clientX);
      return;
    }
    if (event.shiftKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
      event.preventDefault();
      event.stopPropagation();
      timeline.scrollLeft += event.deltaX || event.deltaY;
    }
  };

  const continueTrim = (clientX: number) => {
    if (!trim) return;
    const clip = draft.clips.find((item) => item.id === trim.clipId);
    if (!clip) return;
    const source = sourceNodeForClip(document, clip);
    const sourceDurationMs = Number(source?.data.sourceDurationMs || source?.data.durationMs);
    const sourceDuration = Number.isFinite(sourceDurationMs) && sourceDurationMs > 0 ? sourceDurationMs / 1000 : 0;
    const playbackRate = clip.playbackRate || 1;
    const sourceEndOnTimeline = sourceDuration > clip.sourceOffset
      ? clip.start + (sourceDuration - clip.sourceOffset) / playbackRate
      : clipEnd(clip);
    const point = Math.min(timeFromClientX(clientX), duration, sourceEndOnTimeline);
    const start = trim.edge === "start" ? clamp(point, 0, clipEnd(clip) - MIN_CLIP_DURATION) : clip.start;
    const end = trim.edge === "end" ? Math.max(start + MIN_CLIP_DURATION, point) : clipEnd(clip);
    applyDraft(trimVideoEditorClip(draftRef.current, clip.id, start, end));
  };

  useEffect(() => {
    if (!trim) return;
    const handlePointerMove = (event: PointerEvent) => continueTrim(event.clientX);
    const handlePointerUp = () => {
      const current = draftRef.current;
      if (trim) commitHistory(trim.before, current);
      persistDraft(current);
      setTrim(null);
    };
    return watchPointerDrag(handlePointerMove, handlePointerUp);
  }, [trim, draft, duration, timelineZoom]);

  useEffect(() => {
    if (!move) return;
    const handlePointerMove = (event: PointerEvent) => continueMove(event.clientX);
    const handlePointerUp = () => {
      const current = draftRef.current;
      commitHistory(move.before, current);
      persistDraft(current);
      setMove(null);
    };
    return watchPointerDrag(handlePointerMove, handlePointerUp);
  }, [move, draft, timelineZoom, duration]);

  useEffect(() => {
    if (!previewMove) return;
    const handlePointerMove = (event: PointerEvent) => continuePreviewMove(event.clientX, event.clientY);
    const handlePointerUp = () => {
      const current = draftRef.current;
      commitHistory(previewMove.before, current);
      persistDraft(current);
      setPreviewMove(null);
    };
    return watchPointerDrag(handlePointerMove, handlePointerUp);
  }, [previewMove, previewBounds.width, previewFrameStyle.width, previewFrameStyle.height, projectAspect]);

  useEffect(() => {
    if (!scrubbing) return;
    const handlePointerMove = (event: PointerEvent) => scrubFromClientX(event.clientX);
    const handlePointerUp = () => setScrubbing(false);
    return watchPointerDrag(handlePointerMove, handlePointerUp);
  }, [scrubbing, duration, timelineZoom]);

  useEffect(() => {
    const handleEditingShortcuts = (event: KeyboardEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      const typing = Boolean(target?.matches("input, textarea, select, button, [role=\"button\"], [contenteditable=\"true\"]") || target?.isContentEditable);
      if (typing) return;
      if (event.ctrlKey || event.metaKey) {
        if (event.key.toLowerCase() === "z") {
          event.preventDefault();
          event.stopPropagation();
          if (event.shiftKey) redo();
          else undo();
          return;
        }
        if (event.key.toLowerCase() === "y") {
          event.preventDefault();
          event.stopPropagation();
          redo();
          return;
        }
        if (event.key.toLowerCase() === "k") {
          event.preventDefault();
          event.stopPropagation();
          splitSelected();
          return;
        }
      }
      if (event.ctrlKey || event.metaKey) return;
      const key = event.key.toLowerCase();
      if (key === "j") {
        event.preventDefault();
        event.stopPropagation();
        playAtRate(transportRate < 0 ? Math.max(-4, transportRate * 2) : -1);
      } else if (key === "k") {
        event.preventDefault();
        event.stopPropagation();
        setPlaying(false);
      } else if (key === "l") {
        event.preventDefault();
        event.stopPropagation();
        playAtRate(transportRate > 0 && playing ? Math.min(4, transportRate * 2) : 1);
      } else if (key === "i") {
        event.preventDefault();
        setInPoint(currentTime);
        setOutPoint((value) => value !== null && value <= currentTime ? null : value);
      } else if (key === "o") {
        event.preventDefault();
        setOutPoint(currentTime);
        setInPoint((value) => value !== null && value >= currentTime ? null : value);
      } else if (key === "c") {
        event.preventDefault();
        setToolMode("razor");
      } else if (key === "v") {
        event.preventDefault();
        setToolMode("select");
      } else if (key === "home") {
        event.preventDefault();
        seek(0);
      } else if (key === "end") {
        event.preventDefault();
        seek(duration);
      } else if (event.key.toLowerCase() === "s" && canSplitSelected) {
        event.preventDefault();
        splitSelected();
      } else if ((event.key === "Delete" || event.key === "Backspace") && selectedClip) {
        event.preventDefault();
        deleteSelected();
      } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        const step = (event.shiftKey ? 5 : 1) / Math.max(1, draft.fps);
        seek(currentTime + (event.key === "ArrowLeft" ? -step : step));
      }
    };
    window.addEventListener("keydown", handleEditingShortcuts, true);
    return () => window.removeEventListener("keydown", handleEditingShortcuts, true);
    }, [canSplitSelected, currentTime, deleteSelected, draft.fps, duration, playing, playAtRate, redo, selectedClip, splitSelected, transportRate, undo]);

  const createOutput = async () => {
    if (creating || !videoSourceAvailable) return;
    setCreating(true);
    try {
      await onCreate(draft, selectedClipId);
    } finally {
      setCreating(false);
    }
  };

  const clearMarks = () => {
    setInPoint(null);
    setOutPoint(null);
  };
  const markedRange = inPoint !== null && outPoint !== null && outPoint > inPoint
    ? { left: inPoint * timelineZoom, width: (outPoint - inPoint) * timelineZoom }
    : null;

  return (
    <div className="canvas-modal-backdrop canvas-video-editor-backdrop" onClick={(event) => event.stopPropagation()} onPointerDown={(event) => event.stopPropagation()} onPointerMove={(event) => event.stopPropagation()} onPointerUp={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()} onContextMenu={(event) => event.stopPropagation()} onWheel={(event) => event.stopPropagation()}>
      <section className={`canvas-workbench canvas-video-editor-workbench tool-${toolMode}`} role="dialog" aria-modal="true" aria-labelledby="canvas-video-editor-title" onPointerDown={(event) => event.stopPropagation()} onWheel={(event) => event.stopPropagation()} onClick={(event) => { const control = event.target instanceof Element ? event.target.closest("button, select") : null; if (control instanceof HTMLElement) control.blur(); }}>
        <header className="canvas-workbench-head">
          <div className="canvas-workbench-title"><span className="canvas-video-editor-icon" aria-hidden="true"><WorkspaceIcon name="cut" size={20} /></span><div><b id="canvas-video-editor-title">视频剪辑工作台</b><small>{String(node.data.name || "视频编辑节点")} · 草稿不会修改原视频</small></div></div>
          <div className="canvas-workbench-head-actions"><span className="canvas-video-editor-plan-badge">编辑草稿</span><button type="button" onClick={undo} disabled={!history.length} aria-label="撤销" title="撤销（Ctrl+Z）"><WorkspaceIcon name="undo" size={16} /></button><button type="button" onClick={redo} disabled={!future.length} aria-label="重做" title="重做（Ctrl+Shift+Z）"><WorkspaceIcon name="redo" size={16} /></button><button type="button" className="canvas-video-editor-create" onClick={() => void createOutput()} disabled={!videoSourceAvailable || creating} title="创建剪辑：将整条时间线导出为新节点">{creating ? "导出中…" : "导出成片"}</button><button type="button" onClick={onClose} disabled={creating} aria-label="关闭视频剪辑工作台" title="关闭"><WorkspaceIcon name="close" size={16} /></button></div>
        </header>

        <div className="canvas-video-editor-body">
          <div className="canvas-video-editor-preview-column" ref={previewColumnRef}>
            <div className="canvas-video-editor-preview" style={{ ...previewFrameStyle, ...previewLayoutStyle }} aria-label="视频剪辑预览" onPointerDown={beginPreviewMove} onWheel={adjustPreviewScale}>
              {previewNode?.data.url && previewNode.data.kind === "video" ? <video ref={videoRef} src={String(previewNode.data.url)} playsInline preload="metadata" style={previewStyle} onTimeUpdate={(event) => { if (!playing || transportRate < 0 || !activeVideo) return; const playbackRate = activeVideo.playbackRate || 1; const sourceElapsed = (event.currentTarget.currentTime - activeVideo.sourceOffset) / playbackRate; setCurrentTime(clamp(activeVideo.start + sourceElapsed / Math.max(1, transportRate), activeVideo.start, clipEnd(activeVideo))); }} /> : previewNode?.data.url && previewNode.data.kind === "image" ? <img src={String(previewNode.data.url)} alt={String(previewNode.data.name || "视频画面")} style={previewStyle} /> : <div className="canvas-video-editor-preview-empty"><span><WorkspaceIcon name="cut" size={28} /></span><b>等待视频素材</b><small>连接一个视频节点后即可裁剪和创建新片段</small></div>}
              {activeBrollClips.map((clip) => {
                const source = sourceNodeForClip(document, clip);
                if (!source?.data.url) return null;
                const style = brollPreviewStyle(clip);
                return source.data.kind === "video"
                  ? <video ref={(element) => { if (element) brollVideoRefs.current.set(clip.id, element); else brollVideoRefs.current.delete(clip.id); }} key={`broll-${clip.id}`} src={String(source.data.url)} playsInline muted preload="metadata" style={style} />
                  : <img key={`broll-${clip.id}`} src={String(source.data.url)} alt={String(source.data.name || "B-roll")} style={style} />;
              })}
              {previewEffectFlags.vignette && <div className="canvas-video-editor-effect-overlay vignette" aria-hidden="true" />}
              {previewEffectFlags.dark && <div className="canvas-video-editor-effect-overlay dark" aria-hidden="true" />}
              {previewEffectFlags.flash && <div className="canvas-video-editor-effect-overlay flash" aria-hidden="true" />}
              {activeCaption?.text && <div className="canvas-video-editor-caption-preview" style={captionPreviewStyle}>{activeCaption.text}</div>}
              {activeGraphics?.text && <div className="canvas-video-editor-caption-preview canvas-video-editor-graphics-preview" style={graphicsPreviewStyle}>{activeGraphics.text}</div>}
              <span className="canvas-video-editor-timecode">{timecodeLabel(currentTime, true)} / {timecodeLabel(duration, true)}</span>
            </div>
            <div className="canvas-video-editor-playbar" style={previewPlaybarStyle}><button type="button" onClick={() => seek(0)} title="回到开头（Home）" aria-label="回到开头"><WorkspaceIcon name="first" size={16} /></button><button type="button" className="primary" onClick={togglePlayback} title={playing ? "暂停（K / 空格）" : "播放（空格）"} aria-label={playing ? "暂停" : "播放"}><WorkspaceIcon name={playing ? "pause" : "play"} size={18} /></button><button type="button" onClick={() => seek(duration)} title="跳到结尾（End）" aria-label="跳到结尾"><WorkspaceIcon name="last" size={16} /></button><input type="range" min="0" max={duration} step="0.01" value={Math.min(currentTime, duration)} onChange={(event) => seek(Number(event.target.value))} aria-label="播放头位置"/><output>{timecodeLabel(currentTime, true)}</output><span className="canvas-video-editor-transport-hint">J {transportRate < 0 ? `${Math.abs(transportRate)}×` : "倒放"} · K 停止 · L {transportRate > 0 && playing ? `${transportRate}×` : "正放"}</span></div>
          </div>
          {(() => {
            const clip = activeAudioClips[0];
            const source = clip ? sourceNodeForClip(document, clip) : undefined;
            return clip && source?.data.url ? <audio ref={audioRef} key={clip.id} className="canvas-video-editor-audio-source" data-track={clip.track} src={String(source.data.url)} preload="metadata" aria-hidden="true" /> : null;
          })()}
          {activeAudioClips.slice(1).map((clip) => {
            const source = sourceNodeForClip(document, clip);
            if (!source?.data.url) return null;
            return <audio key={clip.id} ref={(element) => { if (element) audioRefs.current.set(clip.id, element); else audioRefs.current.delete(clip.id); }} className="canvas-video-editor-audio-source" data-track={clip.track} src={String(source.data.url)} preload="metadata" aria-hidden="true" />;
          })}

          <aside className="canvas-video-editor-inspector">
            <div className="canvas-video-editor-inspector-head"><b>检查器</b><small>{selectedClip ? clipLabel(selectedClip) : "剪辑草稿"}</small></div>
            {selectedClip ? <div className="canvas-video-editor-fields">
              <label><span>名称</span><input value={selectedClip.name} onChange={(event) => setClipPatch({ name: event.target.value })} /></label>
              {(selectedClip.track === "caption" || selectedClip.track === "graphics") && <label><span>{selectedClip.track === "graphics" ? "画面字卡" : "字幕"}</span><textarea value={selectedClip.text || ""} onChange={(event) => setClipPatch({ text: event.target.value })} /></label>}
              {selectedClip.track === "effect" && <div className="canvas-video-editor-effect-inspector"><div className="canvas-video-editor-section-title"><b>动效事件</b><small>与最终成片同步渲染</small></div><label><span>效果名称</span><input value={selectedClip.effect || selectedClip.name} onChange={(event) => setClipPatch({ effect: event.target.value, name: event.target.value })} /></label><label className="canvas-video-editor-toggle"><input type="checkbox" checked={selectedClip.enabled !== false} onChange={(event) => setClipPatch({ enabled: event.target.checked })} /><span>启用此动效</span></label></div>}
              <div className="canvas-video-editor-field-grid"><label><span>开始时间</span><output>{timecodeLabel(selectedClip.start, true)}</output></label><label><span>结束时间</span><output>{timecodeLabel(clipEnd(selectedClip), true)}</output></label><label><span>时长</span><output>{timecodeLabel(selectedClip.duration, true)}</output></label><label><span>源起点</span><output>{timecodeLabel(selectedClip.sourceOffset, true)}</output></label></div>
              {selectedClip.track !== "caption" && selectedClip.track !== "graphics" && <label className="canvas-video-editor-range-field"><span>音量</span><div><input aria-label="音量" type="range" min="0" max="1" step="0.05" value={Math.min(1, selectedClip.volume ?? 1)} onChange={(event) => setClipPatch({ volume: Number(event.target.value) })} /><output>{Math.round(Math.min(1, selectedClip.volume ?? 1) * 100)}%</output></div></label>}
              {selectedSpeechSource && <div className="canvas-video-editor-speech-captions">
                <div className="canvas-video-editor-section-title"><b>智能字幕</b><small>从配音原文生成可编辑草稿</small></div>
                <button
                  type="button"
                  className="canvas-video-editor-speech-caption-button"
                  onClick={generateSpeechCaptions}
                  disabled={!selectedSpeechText || selectedSpeechDuration < MIN_CLIP_DURATION}
                  title="字幕时间按原文长度估算；再次生成会替换此音频片段的自动草稿"
                >
                  {draft.clips.some((clip) => clip.generatedFromClipId === selectedClip.id) ? "重新生成字幕草稿" : "生成字幕草稿"}
                </button>
                <small className="canvas-video-editor-speech-caption-hint">
                  {!selectedSpeechText ? "这条音频没有保存配音原文。" : selectedSpeechDuration < MIN_CLIP_DURATION ? "等待音频时长读取完成。" : "时间按原文长度估算，可继续逐条校准和编辑。"}
                </small>
                {speechCaptionMessage && <small className="canvas-video-editor-speech-caption-message" role="status">{speechCaptionMessage}</small>}
              </div>}
              {selectedClip.track === "caption" && <div className="canvas-video-editor-caption-settings"><div className="canvas-video-editor-section-title"><b>字幕样式</b><small>可直接拖动预览调整位置</small></div><label className="canvas-video-editor-range-field"><span>字号</span><div><input aria-label="字幕字号" type="range" min="20" max="120" step="1" value={selectedClip.fontSize ?? 42} onChange={(event) => setClipPatch({ fontSize: Number(event.target.value) })} /><output>{selectedClip.fontSize ?? 42}px</output></div></label><label className="canvas-video-editor-range-field"><span>背景</span><div><input aria-label="字幕背景透明度" type="range" min="0" max="1" step="0.05" value={selectedClip.captionBackgroundOpacity ?? 0.68} onChange={(event) => setClipPatch({ captionBackgroundOpacity: Number(event.target.value) })} /><output>{Math.round((selectedClip.captionBackgroundOpacity ?? 0.68) * 100)}%</output></div></label><label className="canvas-video-editor-range-field"><span>X 位置</span><div><input aria-label="字幕 X 位置" type="range" min="-1" max="1" step="0.01" value={selectedClip.x ?? 0} onChange={(event) => setClipPatch({ x: Number(event.target.value) })} /><output>{(selectedClip.x ?? 0).toFixed(2)}</output></div></label><label className="canvas-video-editor-range-field"><span>Y 位置</span><div><input aria-label="字幕 Y 位置" type="range" min="-1" max="1" step="0.01" value={selectedClip.y ?? 0.35} onChange={(event) => setClipPatch({ y: Number(event.target.value) })} /><output>{(selectedClip.y ?? 0.35).toFixed(2)}</output></div></label><label className="canvas-video-editor-range-field"><span>不透明度</span><div><input aria-label="字幕不透明度" type="range" min="0" max="1" step="0.05" value={selectedClip.opacity ?? 1} onChange={(event) => setClipPatch({ opacity: Number(event.target.value) })} /><output>{Math.round((selectedClip.opacity ?? 1) * 100)}%</output></div></label><div className="canvas-video-editor-choice"><span>位置预设</span><div><button type="button" className={(selectedClip.y ?? 0.35) > 0.9 ? "active" : ""} onClick={() => setClipPatch({ y: 1 })}>上</button><button type="button" className={Math.abs((selectedClip.y ?? 0.35) - 0.73) < 0.08 ? "active" : ""} onClick={() => setClipPatch({ y: 0.73 })}>中</button><button type="button" className={(selectedClip.y ?? 0.35) < 0.2 ? "active" : ""} onClick={() => setClipPatch({ y: 0 })}>下</button></div></div><button type="button" className="canvas-video-editor-reset-transform" onClick={() => setClipPatch({ fontSize: 42, captionBackgroundOpacity: 0.68, x: 0, y: 0.35, opacity: 1, scale: 1 })}>重置字幕样式</button></div>}
              {selectedClip.track === "graphics" && <div className="canvas-video-editor-caption-settings canvas-video-editor-graphics-settings"><div className="canvas-video-editor-section-title"><b>画面字卡样式</b><small>独立于口播字幕，可直接拖动预览</small></div><div className="canvas-video-editor-choice"><span>预设</span><div><button type="button" className={!selectedClip.graphicsStyle ? "active" : ""} onClick={() => setClipPatch({ graphicsStyle: "plain" })}>纯文字</button><button type="button" className={graphicsStyleFlags(selectedClip.graphicsStyle).outline ? "active" : ""} onClick={() => setClipPatch({ graphicsStyle: "outlined" })}>描边</button><button type="button" className={graphicsStyleFlags(selectedClip.graphicsStyle).card ? "active" : ""} onClick={() => setClipPatch({ graphicsStyle: "card", captionBackgroundOpacity: selectedClip.captionBackgroundOpacity ?? 0.72 })}>色块卡</button></div></div><label className="canvas-video-editor-range-field"><span>字号</span><div><input aria-label="画面字卡字号" type="range" min="20" max="160" step="1" value={selectedClip.fontSize ?? 48} onChange={(event) => setClipPatch({ fontSize: Number(event.target.value) })} /><output>{selectedClip.fontSize ?? 48}px</output></div></label><label className="canvas-video-editor-range-field"><span>底板透明度</span><div><input aria-label="画面字卡底板透明度" type="range" min="0" max="1" step="0.05" value={selectedClip.captionBackgroundOpacity ?? 0} onChange={(event) => setClipPatch({ captionBackgroundOpacity: Number(event.target.value) })} /><output>{Math.round((selectedClip.captionBackgroundOpacity ?? 0) * 100)}%</output></div></label><label className="canvas-video-editor-range-field"><span>缩放</span><div><input aria-label="画面字卡缩放" type="range" min="0.5" max="2.5" step="0.05" value={selectedClip.scale ?? 1} onChange={(event) => setClipPatch({ scale: Number(event.target.value) })} /><output>{Math.round((selectedClip.scale ?? 1) * 100)}%</output></div></label><label className="canvas-video-editor-range-field"><span>X 位置</span><div><input aria-label="画面字卡 X 位置" type="range" min="-1" max="1" step="0.01" value={selectedClip.x ?? 0} onChange={(event) => setClipPatch({ x: Number(event.target.value) })} /><output>{(selectedClip.x ?? 0).toFixed(2)}</output></div></label><label className="canvas-video-editor-range-field"><span>Y 位置</span><div><input aria-label="画面字卡 Y 位置" type="range" min="-1" max="1" step="0.01" value={selectedClip.y ?? 0.73} onChange={(event) => setClipPatch({ y: Number(event.target.value) })} /><output>{(selectedClip.y ?? 0.73).toFixed(2)}</output></div></label><label className="canvas-video-editor-range-field"><span>不透明度</span><div><input aria-label="画面字卡不透明度" type="range" min="0" max="1" step="0.05" value={selectedClip.opacity ?? 1} onChange={(event) => setClipPatch({ opacity: Number(event.target.value) })} /><output>{Math.round((selectedClip.opacity ?? 1) * 100)}%</output></div></label><button type="button" className="canvas-video-editor-reset-transform" onClick={() => setClipPatch({ graphicsStyle: "plain", fontSize: 48, captionBackgroundOpacity: 0, scale: 1, x: 0, y: 0.73, opacity: 1 })}>重置字卡样式</button></div>}
              {selectedClip.track === "video" && selectedClip.layout && <div className="canvas-video-editor-transform canvas-video-editor-layout-settings"><div className="canvas-video-editor-section-title"><b>参考构图</b><small>布局与最终成片保持一致，可继续调整素材区域</small></div><div className="canvas-video-editor-choice"><span>版式</span><div>{(["full", "split-horizontal", "split-vertical", "picture-in-picture", "card"] as CanvasVideoEditorLayoutMode[]).map((mode) => <button type="button" key={mode} className={selectedClip.layout?.mode === mode ? "active" : ""} onClick={() => setClipPatch({ layout: { ...(selectedClip.layout || { mode: "full" }), mode } })}>{mode === "full" ? "全画面" : mode === "split-horizontal" ? "左右分栏" : mode === "split-vertical" ? "上下分区" : mode === "picture-in-picture" ? "画中画" : "卡片"}</button>)}</div></div><label className="canvas-video-editor-range-field"><span>内边距</span><div><input aria-label="参考构图内边距" type="range" min="0" max="0.2" step="0.01" value={selectedClip.layout.padding ?? 0.06} onChange={(event) => setClipPatch({ layout: { ...selectedClip.layout!, padding: Number(event.target.value) } })} /><output>{Math.round((selectedClip.layout.padding ?? 0.06) * 100)}%</output></div></label><label className="canvas-video-editor-range-field"><span>圆角</span><div><input aria-label="参考构图圆角" type="range" min="0" max="0.2" step="0.01" value={selectedClip.layout.radius ?? 0} onChange={(event) => setClipPatch({ layout: { ...selectedClip.layout!, radius: Number(event.target.value) } })} /><output>{Math.round((selectedClip.layout.radius ?? 0) * 100)}%</output></div></label></div>}
              {selectedClip.track === "video" && selectedClip.start > 0 && <div className="canvas-video-editor-transform canvas-video-editor-transition-settings"><div className="canvas-video-editor-section-title"><b>入场转场</b><small>保留参考片的镜头衔接</small></div><div className="canvas-video-editor-choice"><span>类型</span><div><button type="button" className={!selectedClip.transitionIn || selectedClip.transitionIn === "cut" ? "active" : ""} onClick={() => setClipPatch({ transitionIn: "cut", transitionDuration: 0 })}>硬切</button><button type="button" className={selectedClip.transitionIn === "fade" ? "active" : ""} onClick={() => setClipPatch({ transitionIn: "fade" })}>淡入</button><button type="button" className={selectedClip.transitionIn === "dissolve" ? "active" : ""} onClick={() => setClipPatch({ transitionIn: "dissolve" })}>叠化</button><button type="button" className={selectedClip.transitionIn === "wipe" ? "active" : ""} onClick={() => setClipPatch({ transitionIn: "wipe" })}>擦除</button><button type="button" className={selectedClip.transitionIn === "slide" ? "active" : ""} onClick={() => setClipPatch({ transitionIn: "slide" })}>滑入</button></div></div>{selectedClip.transitionIn && selectedClip.transitionIn !== "cut" && selectedClip.transitionIn !== "none" && <><label className="canvas-video-editor-range-field"><span>时长</span><div><input aria-label="转场时长" type="range" min="0.05" max="2" step="0.01" value={selectedClip.transitionDuration ?? 0.24} onChange={(event) => setClipPatch({ transitionDuration: Number(event.target.value) })} /><output>{(selectedClip.transitionDuration ?? 0.24).toFixed(2)}s</output></div></label><div className="canvas-video-editor-choice"><span>方向</span><div><button type="button" className={(selectedClip.transitionDirection || "left") === "left" ? "active" : ""} onClick={() => setClipPatch({ transitionDirection: "left" })}>左</button><button type="button" className={selectedClip.transitionDirection === "right" ? "active" : ""} onClick={() => setClipPatch({ transitionDirection: "right" })}>右</button><button type="button" className={selectedClip.transitionDirection === "up" ? "active" : ""} onClick={() => setClipPatch({ transitionDirection: "up" })}>上</button><button type="button" className={selectedClip.transitionDirection === "down" ? "active" : ""} onClick={() => setClipPatch({ transitionDirection: "down" })}>下</button></div></div></>}</div>}
              {selectedClip.track === "video" && <div className="canvas-video-editor-transform canvas-video-editor-motion-settings"><div className="canvas-video-editor-section-title"><b>运动路径</b><small>按参考镜头分析结果插值</small></div><div className="canvas-video-editor-choice"><span>类型</span><div><button type="button" className={!selectedClip.motionPath || selectedClip.motionPath === "none" ? "active" : ""} onClick={() => setClipPatch({ motionPath: "none" })}>静止</button><button type="button" className={selectedClip.motionPath === "pan-left" ? "active" : ""} onClick={() => setClipPatch({ motionPath: "pan-left" })}>左移</button><button type="button" className={selectedClip.motionPath === "pan-right" ? "active" : ""} onClick={() => setClipPatch({ motionPath: "pan-right" })}>右移</button><button type="button" className={selectedClip.motionPath === "zoom-in" ? "active" : ""} onClick={() => setClipPatch({ motionPath: "zoom-in" })}>推近</button><button type="button" className={selectedClip.motionPath === "zoom-out" ? "active" : ""} onClick={() => setClipPatch({ motionPath: "zoom-out" })}>拉远</button></div></div><div className="canvas-video-editor-choice"><span>垂直</span><div><button type="button" className={selectedClip.motionPath === "pan-up" ? "active" : ""} onClick={() => setClipPatch({ motionPath: "pan-up" })}>上移</button><button type="button" className={selectedClip.motionPath === "pan-down" ? "active" : ""} onClick={() => setClipPatch({ motionPath: "pan-down" })}>下移</button></div></div></div>}
              {selectedClip.track === "video" && <><div className="canvas-video-editor-choice"><span>速度</span><div>{([0.5, 1, 1.5, 2] as const).map((rate) => <button type="button" key={rate} className={(selectedClip.playbackRate || 1) === rate ? "active" : ""} onClick={() => setClipPatch({ playbackRate: rate })}>{rate}x</button>)}</div></div><div className="canvas-video-editor-choice"><span>显示方式</span><div><button type="button" className={(selectedClip.fit || "contain") === "contain" ? "active" : ""} onClick={() => setClipPatch({ fit: "contain" })}>适应</button><button type="button" className={selectedClip.fit === "cover" ? "active" : ""} onClick={() => setClipPatch({ fit: "cover" })}>填充</button></div></div><div className="canvas-video-editor-transform"><div className="canvas-video-editor-section-title"><b>画面变换</b><small>拖动预览或调整参数</small></div><label className="canvas-video-editor-range-field"><span>缩放</span><div><input aria-label="素材缩放" type="range" min="0.1" max="4" step="0.05" value={selectedClip.scale ?? 1} onChange={(event) => setClipPatch({ scale: Number(event.target.value) })} /><output>{Math.round((selectedClip.scale ?? 1) * 100)}%</output></div></label><label className="canvas-video-editor-range-field"><span>X 位置</span><div><input aria-label="素材 X 位置" type="range" min="-1" max="1" step="0.01" value={selectedClip.x ?? 0} onChange={(event) => setClipPatch({ x: Number(event.target.value) })} /><output>{(selectedClip.x ?? 0).toFixed(2)}</output></div></label><label className="canvas-video-editor-range-field"><span>Y 位置</span><div><input aria-label="素材 Y 位置" type="range" min="-1" max="1" step="0.01" value={selectedClip.y ?? 0} onChange={(event) => setClipPatch({ y: Number(event.target.value) })} /><output>{(selectedClip.y ?? 0).toFixed(2)}</output></div></label><label className="canvas-video-editor-range-field"><span>不透明度</span><div><input aria-label="素材不透明度" type="range" min="0" max="1" step="0.05" value={selectedClip.opacity ?? 1} onChange={(event) => setClipPatch({ opacity: Number(event.target.value) })} /><output>{Math.round((selectedClip.opacity ?? 1) * 100)}%</output></div></label><button type="button" className="canvas-video-editor-reset-transform" onClick={() => setClipPatch({ scale: 1, x: 0, y: 0, opacity: 1 })}>重置变换</button></div></>}
              <div className="canvas-video-editor-inspector-actions"><button type="button" onClick={splitSelected} disabled={!canSplitSelected} title="在播放头处分割"><WorkspaceIcon name="cut" size={16} /> 分割</button><button type="button" className="danger" onClick={deleteSelected} title="删除片段">删除</button></div>
            </div> : <div className="canvas-video-editor-inspector-empty"><b>未选择片段</b><small>点击时间轴中的片段查看属性，或点击空白查看项目状态。</small><div><span>项目时长</span><b>{timecodeLabel(duration, true)}</b></div><div><span>视频片段</span><b>{draft.clips.filter((clip) => clip.track === "video").length} 个</b></div></div>}
            <div className="canvas-video-editor-inspector-footer"><button type="button" onClick={() => { const next = addVideoEditorCaption(draft, "新字幕", currentTime, 3); emit(next); setSelectedClipId(next.clips.at(-1)?.id || null); }}><WorkspaceIcon name="plus" size={14} /> 添加字幕</button><span>{draft.clips.length} 个片段</span></div>
          </aside>
        </div>

        <div className="canvas-video-editor-timeline-shell">
          <div className="canvas-video-editor-timeline-toolbar">
            <div><b>时间线</b><small>{draft.aspect} · {projectSize.width}×{projectSize.height} · {draft.fps} fps · {timecodeLabel(duration)}</small></div>
            <div className="canvas-video-editor-timeline-actions">
              <div className="canvas-video-editor-tool-toggle" role="group" aria-label="编辑工具"><button type="button" className={toolMode === "select" ? "active" : ""} onClick={() => setToolMode("select")} aria-pressed={toolMode === "select"} aria-label="选择工具" title="选择工具（V）"><WorkspaceIcon name="pointer" size={16} /> V</button><button type="button" className={toolMode === "razor" ? "active" : ""} onClick={() => setToolMode("razor")} aria-pressed={toolMode === "razor"} aria-label="剃刀工具" title="剃刀工具（C）"><WorkspaceIcon name="cut" size={16} /> C</button></div>
              <button type="button" className={`canvas-video-editor-snap${snapEnabled ? " active" : ""}`} onClick={() => setSnapEnabled((value) => !value)} aria-pressed={snapEnabled} title="切换时间线吸附（拖动片段时）"><WorkspaceIcon name="snap" size={15} /> 吸附</button>
              <label className="canvas-video-editor-project-setting"><span>比例</span><SelectMenu ariaLabel="项目比例" className="canvas-video-editor-project-select" menuClassName="canvas-video-editor-project-menu" menuWidth={112} value={draft.aspect} options={ASPECT_PRESETS.map((aspect) => ({ value: aspect, label: aspect }))} onChange={(aspect) => emit({ ...draft, aspect })} /></label>
              <label className="canvas-video-editor-project-setting"><span>分辨率</span><SelectMenu ariaLabel="项目分辨率" className="canvas-video-editor-project-select" menuClassName="canvas-video-editor-project-menu" menuWidth={112} value={draft.resolution || "1080p"} options={RESOLUTION_PRESETS.map((resolution) => ({ value: resolution, label: resolution }))} onChange={(resolution) => emit({ ...draft, resolution: resolution as CanvasVideoEditorState["resolution"] })} /></label>
              {draft.clips.some((clip) => clip.track === "reference-audio") && <label className="canvas-video-editor-project-setting canvas-video-editor-ducking-setting"><input type="checkbox" checked={draft.referenceAudioDucking === true} onChange={(event) => emit({ ...draft, referenceAudioDucking: event.target.checked })} /><span>配音压低环境音</span></label>}
              <button type="button" onClick={splitSelected} disabled={!canSplitSelected} title="在播放头处分割（S）"><WorkspaceIcon name="cut" size={16} /> 分割 <kbd>S</kbd></button>
              <button type="button" onClick={deleteSelected} disabled={!selectedClip} title="删除所选片段（Delete）">删除 <kbd>Del</kbd></button>
              <button type="button" className="canvas-video-editor-icon-button" onClick={() => setTimeDisplayMode((value) => value === "seconds" ? "frames" : "seconds")} aria-label={timeDisplayMode === "seconds" ? "切换为按帧显示时间码" : "切换为按秒显示时间码"} title={timeDisplayMode === "seconds" ? "按秒显示时间码" : "按帧显示时间码"}>{timeDisplayMode === "seconds" ? "s" : <WorkspaceIcon name="grid" size={15} />}</button>
              <button type="button" className="canvas-video-editor-icon-button" onClick={addTrack} disabled={!canAddTrack} aria-label="添加轨道" title={canAddTrack ? "添加轨道" : "所有轨道已显示"}><WorkspaceIcon name="plus" size={15} /></button>
               <div className="canvas-video-editor-zoom"><button type="button" onClick={() => adjustTimelineZoom(-12)} aria-label="缩小时间线" title="缩小时间线"><WorkspaceIcon name="minus" size={15} /></button><span>{Math.round(timelineZoom)} px/{timeDisplayMode === "frames" ? "帧" : "s"}</span><button type="button" onClick={() => adjustTimelineZoom(12)} aria-label="放大时间线" title="放大时间线"><WorkspaceIcon name="plus" size={15} /></button></div>
            </div>
          </div>
          <div className="canvas-video-editor-shortcuts"><span><kbd>Space</kbd> 播放</span><span><kbd>J</kbd><kbd>K</kbd><kbd>L</kbd> 变速播放</span><span><kbd>I</kbd><kbd>O</kbd> 入点/出点</span><span><kbd>Alt/Ctrl+滚轮</kbd> 缩放</span><span><kbd>s/帧</kbd> 时间码</span><span className="canvas-video-editor-mark-readout">{inPoint === null ? "入点 —" : `入点 ${timecodeLabel(inPoint, true)}`} · {outPoint === null ? "出点 —" : `出点 ${timecodeLabel(outPoint, true)}`}<button type="button" onClick={clearMarks} disabled={inPoint === null && outPoint === null}>清除</button></span></div>
          <div className="canvas-video-editor-timeline-layout">
            <div ref={trackLabelsRef} className="canvas-video-editor-track-label-column" onWheel={(event) => {
              if (timelineRef.current && !event.ctrlKey && !event.metaKey && !event.altKey) {
                event.stopPropagation();
                timelineRef.current.scrollTop += event.deltaY;
              }
            }}>
              <div className="canvas-video-editor-ruler-label-spacer" />
              {allTracks.map((track) => {
                const muted = draft.mutedTracks.includes(track.id);
                const trackEnabled = !draft.disabledTracks?.includes(track.id);
                return <div className={`canvas-video-editor-track-label-row track-${track.id}`} key={track.id}><div className="canvas-video-editor-track-label"><span><WorkspaceIcon name={track.icon} size={15} /></span><b title={track.label}>{track.label}</b><button type="button" className="canvas-video-editor-track-toggle" onClick={() => emit(toggleVideoEditorTrackEnabled(draft, track.id))} aria-pressed={trackEnabled} aria-label={trackEnabled ? `关闭${track.label}` : `开启${track.label}`} title={trackEnabled ? "关闭轨道" : "开启轨道"}><WorkspaceIcon name={trackEnabled ? "preview" : "hidden"} size={14} /></button>{track.id !== "caption" && <button type="button" className="canvas-video-editor-track-mute" aria-pressed={muted} onClick={() => emit(toggleVideoEditorTrackMute(draft, track.id))} aria-label={muted ? `取消静音${track.label}` : `静音${track.label}`} title={muted ? "取消静音" : "静音"}><WorkspaceIcon name={muted ? "muted" : "volume"} size={14} /></button>}</div></div>;
              })}
            </div>
            <div ref={timelineRef} className="canvas-video-editor-timeline" data-canvas-wheel-isolate onWheel={handleTimelineWheel} onScroll={(event) => {
              if (trackLabelsRef.current) trackLabelsRef.current.scrollTop = event.currentTarget.scrollTop;
            }}>
              <div className="canvas-video-editor-timeline-content" style={{ width: timelineWidth, "--second-width": `${timelineZoom}px` } as CSSProperties}>
                <div className="canvas-video-editor-timeline-ruler" style={{ width: timelineWidth }} onPointerDown={(event) => beginScrub(event, true)} onPointerMove={continueScrub} onPointerUp={endScrub} onPointerCancel={endScrub}>{markedRange && <i className="canvas-video-editor-mark-range" style={markedRange} aria-hidden="true" />}{Array.from({ length: Math.floor(duration / rulerInterval) + 1 }, (_, index) => <span key={index} style={{ left: index * rulerInterval * timelineZoom }}>{timecodeLabel(index * rulerInterval)}</span>)}{inPoint !== null && <b className="canvas-video-editor-mark in" style={{ left: inPoint * timelineZoom }} aria-label="入点" />} {outPoint !== null && <b className="canvas-video-editor-mark out" style={{ left: outPoint * timelineZoom }} aria-label="出点" />}<i className="canvas-video-editor-playhead" style={{ left: currentTime * timelineZoom }} /></div>
                {allTracks.map((track) => {
              const trackClips = draft.clips.filter((clip) => clip.track === track.id);
              return <div className={`canvas-video-editor-track-row track-${track.id}`} key={track.id}><div ref={track.id === "video" ? videoLaneRef : undefined} className={`canvas-video-editor-track-lane${draft.disabledTracks?.includes(track.id) ? " disabled" : ""}`} style={{ width: timelineWidth }} onPointerDown={(event) => beginScrub(event, true)} onPointerMove={continueScrub} onPointerUp={endScrub} onPointerCancel={endScrub}>{markedRange && <i className="canvas-video-editor-mark-range" style={markedRange} aria-hidden="true" />}{trackClips.map((clip) => <div key={clip.id} className={`canvas-video-editor-clip clip-${clip.type}${clip.id === selectedClipId ? " selected" : ""}`} style={{ left: clip.start * timelineZoom, width: Math.max(30, clip.duration * timelineZoom) }}><button type="button" className="canvas-video-editor-clip-select" onPointerDown={(event) => beginMove(event, clip)} onClick={() => { if (suppressNextClipClickRef.current) { suppressNextClipClickRef.current = false; return; } setSelectedClipId(clip.id); }} title={`${clipLabel(clip)} · ${timecodeLabel(clip.duration, true)} · 拖动移动`}><span><WorkspaceIcon name={clip.type === "caption" ? "caption" : track.icon} size={14} /></span><b>{clipLabel(clip)}</b><small>{timecodeLabel(clip.duration, true)}</small></button>{clip.id === selectedClipId && clip.track !== "caption" && <><button type="button" className="canvas-video-editor-trim start" aria-label="裁剪开始时间" onPointerDown={(event) => beginTrim(event, clip.id, "start")} /><button type="button" className="canvas-video-editor-trim end" aria-label="裁剪结束时间" onPointerDown={(event) => beginTrim(event, clip.id, "end")} /></>}</div>)}<i className="canvas-video-editor-playhead" style={{ left: currentTime * timelineZoom }} /></div></div>;
              })}
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
