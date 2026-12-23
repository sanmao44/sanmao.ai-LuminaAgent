/** The script is data, never persisted shell text. Only a closed set of checks is eligible. */
export type ProjectRetestStamp = { projectSha256: string; scriptSha256: string };
export type ProjectRetest = ProjectRetestStamp & {
  directory: string;
  script: string;
  repairCallId: string;
};
export type ProjectRetestReceipt = ProjectRetest & {
  checkpointSequence: number;
  repairOutputDigest: string;
};
export type ProjectRetestPort = {
  /** Revalidate the exact grant and full execution policy on every call. */
  authorize(directory: string): Promise<boolean>;
  fingerprint(directory: string, script: string, signal: AbortSignal): Promise<ProjectRetestStamp | null>;
};
