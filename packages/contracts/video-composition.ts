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
  rotation?: number;
  opacity?: number;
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
