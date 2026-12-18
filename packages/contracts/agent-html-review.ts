import type { CreativeReviewStatus } from './creative-review';

export type HtmlReviewIssue = 'script-error' | 'blank-frame' | 'still-frame' | 'wrong-direction' | 'visual-mismatch';
export type HtmlReview = {
  runtime: CreativeReviewStatus;
  motion: CreativeReviewStatus | 'not-requested';
  direction?: CreativeReviewStatus;
  visual: CreativeReviewStatus;
  issues: HtmlReviewIssue[];
};

export type HtmlReviewPort = (input: {
  html: string;
  brief: string;
  animation: boolean;
  signal: AbortSignal;
}) => Promise<HtmlReview>;
