export const FIGMA_LIMIT = Object.freeze({ assetUrl:8192, folders:5, boards:48, layers:600, pixels:24_000_000, svg:48*1024**2, layerBytes:160*1024**2, batchBytes:360*1024**2 });
export const FIGMA_PSD = { id: 'builtin-figma-ae', name: 'Figma → AE 动画分层', command: '/figmaae', page: '/figma-psd' } as const;
export type DesignLink = { key: string; node?: string };
export type ArtworkText = {
  value: string; font?: string; size?: number; color?: number[]; leading?: number; tracking?: number;
  alignment?: 'LEFT' | 'CENTER' | 'RIGHT' | 'JUSTIFIED'; preserveAppearance?: boolean;
};
export type DesignRect = { x:number; y:number; width:number; height:number };
export type DesignNode = {
  id:string; name:string; type:string; visible?:boolean; children?:DesignNode[];
  absoluteBoundingBox?:DesignRect; absoluteRenderBounds?:DesignRect | null;
  characters?:string; characterStyleOverrides?:number[]; rotation?:number; opacity?:number;
  style?:{fontFamily?:string;fontPostScriptName?:string;fontSize?:number;lineHeightPx?:number;letterSpacing?:number;textAlignHorizontal?:string};
  fills?:{type:string;visible?:boolean;opacity?:number;color?:{r:number;g:number;b:number}}[];
  effects?:{visible?:boolean}[]; strokes?:{visible?:boolean}[];
};
export type PixelBounds = {left:number;top:number;width:number;height:number};
/** Run of consecutive paint-order indices. No layer may belong to two folders. */
export type MotionFolder = { name: string; first: number; count: number };
export type MotionPart = {name:string;bounds:PixelBounds;text?:ArtworkText;section?:string;image?:boolean};
export type MotionLayer = MotionPart & {pixels:Uint8ClampedArray};
export type MotionBoard = {name:string;width:number;height:number;layers:MotionLayer[];folders?:MotionFolder[];warnings:string[]};
export type DesignOptions = {scale:1|2;split:'elements'|'groups'|'fidelity';organize?:boolean};
export type ExportStatus = (message:string)=>void;
export type ArtworkSource = {name:string;root?:DesignNode;read:(signal:AbortSignal,report?:ExportStatus)=>Promise<string>};
export type DesignPorts = {resolve:(link:DesignLink,signal:AbortSignal)=>Promise<ArtworkSource[]>;render:(svg:string,source:ArtworkSource,options:DesignOptions,signal:AbortSignal,report:ExportStatus)=>Promise<MotionBoard>};
export type FigmaAssetPort = (url: string, signal: AbortSignal) => Promise<
  | { status: 200; stream: ReadableStream<Uint8Array>; size?: number }
  | { status: 413 | 502 | 504 }
>;
export type FigSource = {link:string}|{files:ArtworkSource[]};
export type MotionExport = {name:string;width:number;height:number;parts:MotionPart[];folders?:MotionFolder[];psd:Uint8Array};
