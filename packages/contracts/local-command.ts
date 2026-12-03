import type { VideoComposition } from './video-composition';

export const HYPERFRAMES_TOOL = 'hyperframes_render';
export const HYPERFRAMES_VERSION = '0.9.107';

export type HyperframesRequest = { project: string; output: string; composition?: VideoComposition };

export type AgentCommandStep = {
  id: string;
  label: string;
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

export type AgentCommandFile = { name: string; mimeType: 'video/mp4'; size: number; downloadUrl: string };
export type HyperframesResult = { ok: true; file: AgentCommandFile } | { ok: false; error: string };
export type AgentCommandStepListener = (step: AgentCommandStep) => void;
export type AgentCommandReceipt = { id: string; onStep: AgentCommandStepListener };
export type HyperframesPort = (
  input: HyperframesRequest,
  options: { callId: string; signal?: AbortSignal; onStep: AgentCommandStepListener },
) => Promise<HyperframesResult>;
