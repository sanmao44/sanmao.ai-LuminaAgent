/** Only these finite choices cross the browser → local Photoshop boundary. */
export type Ps2AeMode = 'motion' | 'detail' | 'fidelity';
export type Ps2AeSettings = {
  mode: Ps2AeMode;
  keepHidden: boolean;
  keepText: boolean;
  keepClips: boolean;
  keepNames: boolean;
  dualText: boolean;
  splitMasks: boolean;
};

export const PS2AE_PRESETS: Readonly<Record<Ps2AeMode, Readonly<Ps2AeSettings>>> = {
  motion: { mode: 'motion', keepHidden: true, keepText: true, keepClips: true, keepNames: false, dualText: true, splitMasks: false },
  detail: { mode: 'detail', keepHidden: true, keepText: true, keepClips: true, keepNames: true, dualText: false, splitMasks: false },
  fidelity: { mode: 'fidelity', keepHidden: false, keepText: false, keepClips: false, keepNames: false, dualText: false, splitMasks: false },
};

export const PS2AE_DEFAULT = PS2AE_PRESETS.fidelity;
export const PS2AE_PLAN_HEADER = 'X-Sanmao-PS2AE-Plan';
export const PS2AE_RULE_LIMIT = 64;
export const PS2AE_LAYER_LIMIT = 3000;
export type Ps2AeRule = { id: number; action: 'protect' | 'group' | 'ungroup' | 'composite' | 'matte' };
export type Ps2AeMove = {
  id: number; x: number; y: number;
  stack?: true; hide?: true;
  mask?: 'move' | 'content' | 'disable';
};
export type Ps2AePlan = {
  settings: Ps2AeSettings;
  inspect?: true;
  current?: true;
  revision?: string;
  rules?: Ps2AeRule[];
  move?: Ps2AeMove;
};
export const PS2AE_LAYER_ACTIONS = [
  'board', 'page', 'boundary', 'panel', 'unwrap', 'retain', 'smart', 'text', 'dual', 'bake', 'split',
  'keep', 'adjustment', 'opacity', 'empty', 'remove', 'inside', 'unknown', 'matte', 'decoration',
] as const;
export type Ps2AeLayer = {
  id: number;
  parent: number;
  depth: number;
  name: string;
  bounds: [number, number, number, number];
  kind: number;
  group: boolean;
  hidden: boolean;
  clip: boolean;
  effects: boolean;
  linked: boolean;
  pixelMask: boolean;
  canSplitMask?: boolean;
  maskDisabled?: boolean;
  maskUnlinked?: boolean;
  maskDensity?: number;
  maskFeather?: number;
  vectorMask: boolean;
  style: boolean;
  filter: boolean;
  blendMode: string;
  opacity: number;
  fill: number;
  locked: boolean;
  clipBase: number;
  action: typeof PS2AE_LAYER_ACTIONS[number];
};
export type Ps2AePreview = {
  name: string;
  revision: string;
  width: number;
  height: number;
  total: number;
  layers: Ps2AeLayer[];
  image: string;
  movedImage?: string;
};
export type Ps2AeInspection = { status: 'inspected'; preview: Ps2AePreview; message: string };

const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const only = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).every(key => keys.includes(key));
const layerId = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v > 0 && v <= 0x7fffffff;
const delta = (v: unknown) => typeof v === 'number' && Number.isInteger(v) && Math.abs(v) <= 30000;

export function validPs2AeRevision(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9]{1,12}-[a-z0-9]{1,12}$/.test(value);
}

// Undefined keeps the original no-options entry point. Null rejects invalid/ambiguous plans.
export function parsePs2AePlan(header: string | null, files: number): Ps2AePlan | undefined | null {
  if (header === null) return undefined;
  if (!header.length || header.length > 4096) return null;
  try {
    const v: unknown = JSON.parse(header);
    if (!record(v) || !only(v, ['settings', 'inspect', 'current', 'revision', 'rules', 'move'])) return null;
    const s = v.settings;
    if (!record(s)) return null;
    // A plan from an already-open tab must not expose additional source pixels.
    if (!Object.hasOwn(s, 'splitMasks')) s.splitMasks = false;
    if (!only(s, Object.keys(PS2AE_PRESETS.motion)) ||
      (s.mode !== 'motion' && s.mode !== 'detail' && s.mode !== 'fidelity') ||
      Object.keys(PS2AE_PRESETS.motion).some(k => k !== 'mode' && typeof s[k] !== 'boolean')) return null;
    if ('inspect' in v && v.inspect !== true) return null;
    if ('current' in v && (v.current !== true || files !== 0)) return null;
    if (v.inspect && !v.current && files !== 1) return null;
    if (v.current && !v.inspect && !v.revision) return null;
    if ('revision' in v && (!validPs2AeRevision(v.revision) || (!v.current && files !== 1))) return null;
    if ('rules' in v) {
      if (!v.revision || !Array.isArray(v.rules) || !v.rules.length || v.rules.length > PS2AE_RULE_LIMIT) return null;
      const seen = new Set<unknown>();
      for (const rule of v.rules) {
        if (!record(rule) || !only(rule, ['id', 'action']) || !layerId(rule.id) || seen.has(rule.id) ||
          !['protect', 'group', 'ungroup', 'composite', 'matte'].some(k => k === rule.action)) return null;
        seen.add(rule.id);
      }
    }
    if ('move' in v) {
      const m = v.move;
      if (!v.inspect || !v.revision || !record(m) || !only(m, ['id', 'x', 'y', 'stack', 'hide', 'mask']) ||
        !layerId(m.id) || !delta(m.x) || !delta(m.y) || ('stack' in m && m.stack !== true) ||
        ('hide' in m && m.hide !== true) || ('mask' in m && (m.hide || m.stack || (m.mask !== 'move' && m.mask !== 'content' && m.mask !== 'disable'))) ||
         ((!!m.hide || m.mask === 'disable') !== (!m.x && !m.y))) return null;
    }
    return v as Ps2AePlan;
  } catch { return null; }
}
