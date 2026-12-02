import type { CreativeReviewEvidence, CreativeReviewReport } from './creative-review';

export type CreativeImageReviewRequest = {
  artifactRef: string;
  expectedAspectRatio?: string;
  storagePath?: string;
  brief?: string;
  generationPrompt?: string;
  autoCorrectAspectRatio?: boolean;
  signal?: AbortSignal;
  /** Production local review on a bounded, single-image Canvas delivery. */
  localReview?: { edit: boolean; editReference?: string };
};

export type CreativeImageReviewer = (input: CreativeImageReviewRequest) => Promise<CreativeReviewReport>;

/** Global token followed by a row-major grid of feature tokens. Never persisted. */
export type CreativeImageFeatures = {
  model: string;
  grid: number;
  width: number;
  tokens: Float32Array;
};

export type CreativeImageConsistencyReviewer = (input: {
  reference: Uint8Array;
  artifact: Uint8Array;
  signal?: AbortSignal;
}) => Promise<readonly CreativeReviewEvidence[]>;
