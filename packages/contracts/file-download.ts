import type { ArtifactDescriptor } from './artifact';

/** Public file download boundary. Network and artifact storage stay in the adapter. */
export type AgentFileDownloadRequest = {
  url: string;
  filename?: string;
};

export type AgentFileDownloadResult = {
  artifact: ArtifactDescriptor;
  sourceUrl: string;
  sha256: string;
  contentType: string;
};

export type AgentFileDownloadPort = {
  download(input: {
    url: string;
    filename?: string;
    signal: AbortSignal;
    onProgress?: (message: string) => void;
  }): Promise<AgentFileDownloadResult>;
};

