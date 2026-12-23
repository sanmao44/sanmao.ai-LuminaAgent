type VideoLayer = {
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
  kind: 'rect' | 'ellipse' | 'path' | 'text';
  path?: string;
  text?: string;
  size?: number;
  glow?: number;
  rotation?: number;
  opacity?: number;
  sequence?: { values: string[]; seconds: number };
  motion?: {
    type: 'rise' | 'fold' | 'fade' | 'move' | 'sway' | 'zoom';
    delay: number;
    seconds: number;
    x?: number;
    y?: number;
  };
};

export type VideoComposition = {
  aspect: '9:16' | '16:9' | '1:1';
  treatment: 'flat' | 'paper';
  subtitles: boolean;
  speech: 'none' | 'zh' | 'en';
  scenes: { seconds: number; background: [string, string]; line?: string; layers: VideoLayer[] }[];
};

export const videoDimensions = { '9:16': [720, 1280], '16:9': [1280, 720], '1:1': [960, 960] } as const;

export type VideoResolution = '720p' | '1080p';
export type VideoFrameRate = 24 | 25 | 30 | 50 | 60;

export function videoDimensionsFor(aspect: VideoComposition['aspect'], resolution: VideoResolution = '720p') {
  if (resolution === '1080p') {
    if (aspect === '9:16') return [1080, 1920] as const;
    if (aspect === '1:1') return [1080, 1080] as const;
    return [1920, 1080] as const;
  }
  return videoDimensions[aspect];
}
