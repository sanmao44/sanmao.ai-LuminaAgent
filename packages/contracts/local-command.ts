import type { VideoComposition, VideoFrameRate, VideoResolution } from './video-composition';

export const HYPERFRAMES_TOOL = 'hyperframes_render';
export const HYPERFRAMES_VERSION = '0.9.107';

export type HyperframesRequest = { project: string; output: string; composition?: VideoComposition; resolution?: VideoResolution; fps?: VideoFrameRate };

export type AgentCommandStep = {
  id: string;
  label: string;
  kind?: 'file';
  agentRunId?: string;
  started?: boolean;
  argumentsTruncated?: boolean;
  executable: string;
  args: readonly string[];
  directory: string;
  state: 'running' | 'succeeded' | 'failed' | 'timed_out' | 'cancelled' | 'unknown';
  exitCode: number | null;
  durationMs: number;
  stdout: string;
  stderr: string;
  outputTruncated: boolean;
  error?: string;
};

export type AgentCommandFile = { name: string; size: number; downloadUrl: string } & (
  { mimeType: 'video/mp4' } | { mimeType: 'text/html'; artifactId: string }
);
export type HyperframesResult = { ok: true; files: AgentCommandFile[] } | { ok: false; error: string; files?: AgentCommandFile[] };
export type AgentCommandStepListener = (step: AgentCommandStep) => void;
export type AgentCommandReceipt = { id: string; onStep: AgentCommandStepListener };
export type HyperframesPort = (
  input: HyperframesRequest,
  options: { callId: string; signal?: AbortSignal; onStep: AgentCommandStepListener },
) => Promise<HyperframesResult>;
