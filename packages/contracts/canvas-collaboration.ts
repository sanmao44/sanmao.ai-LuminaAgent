/** LAN collaboration is scoped to a single canvas. Cameras and history never travel. */
export type CanvasRows = {
  nodes: { id: string }[];
  edges: { id: string; source: string; target: string }[];
  groups: { id: string; nodeIds: string[] }[];
};
export type CanvasDelta<T extends CanvasRows> = {
  [K in keyof CanvasRows]?: { put: T[K]; remove: string[] };
};
export type CanvasPointer = { x: number; y: number };
export type CanvasPeer = { id: string; name: string; color: number; cursor?: CanvasPointer; locks: string[] };
export type CanvasExchange<T extends CanvasRows> = {
  action: 'inspect' | 'start' | 'join' | 'sync' | 'leave' | 'stop';
  canvasId: string;
  client: string;
  name?: string;
  room?: string;
  version?: number;
  cursor?: CanvasPointer;
  selection?: string[];
  delta?: CanvasDelta<T>;
};
export type CanvasReply<T extends CanvasRows> = {
  lan: boolean;
  host: boolean;
  room?: string;
  self?: string;
  peers?: CanvasPeer[];
  version?: number;
  snapshot?: T;
  changes?: CanvasDelta<T>[];
  rejected?: string;
};
