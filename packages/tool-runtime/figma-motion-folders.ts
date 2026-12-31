import { FIGMA_LIMIT, type MotionBoard, type MotionFolder, type MotionLayer, type MotionPart } from '../contracts/figma-psd';

const generated = /^(?:group|frame|layer|mask group|clip path group|vector|ellipse|rectangle|polygon|path|shape|组|编组|图层|画框|图形|矩形|椭圆|路径|蒙版组)[ _-]*\d*$/i;
export function sectionName(label: string) {
  const name = label.replace(/^[*＊]\s*/, '').trim();
  return generated.test(name) || /^\d+$/.test(name) ? '' : name;
}
function titleOf(part: MotionPart) {
  return part.name.replace(/^\d+\s+/, '').replace(/^[*＊]\s*/, '').trim();
}

// A text layer may pass a foreground layer only if they do not paint even one common pixel.
// A shared probe budget keeps a pathological stack of nearly empty full-size layers bounded.
function collectText(layers: MotionLayer[]) {
  let remaining = FIGMA_LIMIT.pixels;
  function overlaps(a: MotionLayer, b: MotionLayer) {
    const p = a.bounds, q = b.bounds;
    const x = Math.max(p.left, q.left), y = Math.max(p.top, q.top);
    const right = Math.min(p.left + p.width, q.left + q.width), bottom = Math.min(p.top + p.height, q.top + q.height);
    if (right <= x || bottom <= y) return false;
    for (let row = y; row < bottom; row++) {
      remaining -= right - x;
      if (remaining < 0) return true;
      let i = ((row - p.top) * p.width + x - p.left) * 4 + 3;
      let j = ((row - q.top) * q.width + x - q.left) * 4 + 3;
      for (let col = x; col < right; col++, i += 4, j += 4) if (a.pixels[i] && b.pixels[j]) return true;
    }
    return false;
  }
  const kept: MotionLayer[] = [], text: MotionLayer[] = [];
  for (let i = layers.length - 1; i >= 0; i--) {
    const item = layers[i];
    if (item.text && !kept.some(front => overlaps(item, front))) text.push(item);
    else kept.push(item);
  }
  return text.length >= 2 ? [...kept.reverse(), ...text.reverse()] : layers;
}

type Label = { key: string; name: string; weight: number };
const category = (name: string, weight = 2): Label => ({ key: name, name, weight });
const background = /背景|底色|底图|底纹|底板|星群|background|^bg(?:[\s_\d-]|$)/i;
function semantic(title: string) {
  if (background.test(title)) return '背景';
  if (/标志|商标|品牌|logo|brand/i.test(title)) return '品牌标识';
  if (/标题|题头|title|heading|headline/i.test(title)) return '标题';
  if (/正文|说明|文字|文案|注释|数字|标注|\b(?:text|copy|caption)\b/i.test(title)) return '文字信息';
  if (/图标|图例|icon|符号|箭头/i.test(title)) return '图标';
  if (/装饰|光效|粒子|点缀|星光|deco|spark|shadow/i.test(title)) return '装饰';
  if (/产品|主图|主体|商品|product|hero/i.test(title)) return '主体';
  if (/图片|插图|照片|配图|image|photo|picture/i.test(title)) return '图片素材';
  return '';
}

// Find whitespace between panels, not fixed thirds. A full-height backing image must not join
// every panel. These labels only identify candidates: non-adjacent runs are never stitched.
function visualPanels(layers: readonly MotionPart[], w: number, h: number) {
  const result = new Map<MotionPart, Label>();
  const shapes = layers.filter(l => !l.text);
  if (shapes.length < 6 || shapes.filter(l => generated.test(titleOf(l)) || l.image).length < shapes.length / 2) return result;
  let first = 0;
  for (const layer of layers) {
    const b = layer.bounds, title = titleOf(layer);
    const edge = b.left <= 1 || b.top <= 1 || b.left + b.width >= w - 1 || b.top + b.height >= h - 1;
    const full = b.width >= w * .94 && b.height >= h * .94;
    const accent = first > 0 && edge && (generated.test(title) || layer.image) && b.width * b.height >= w * h * .06;
    if (layer.text || sectionName(layer.section || '') || !(background.test(title) || (full && !semantic(title)) || (accent && !semantic(title)))) break;
    result.set(layer, category('背景', 4)); first++;
  }
  const items = shapes.filter(l => !result.has(l) && !sectionName(l.section || '') && !semantic(titleOf(l)) && l.bounds.height < h * .65);
  const bands: { bottom: number; entries: MotionPart[] }[] = [];
  for (const item of items.sort((a, b) => a.bounds.top - b.bounds.top)) {
    const { top, height } = item.bounds;
    let band = bands[bands.length - 1];
    if (!band || top - band.bottom > h * .04) { band = { bottom: 0, entries: [] }; bands.push(band); }
    band.bottom = Math.max(band.bottom, top + height); band.entries.push(item);
  }
  for (const [i, { entries, bottom }] of bands.entries()) {
    if (entries.length < 3 || (bands.length === 1 && !first)) continue;
    const center = (bottom + entries[0].bounds.top) / 2 / h;
    const images = entries.filter(l => l.image).length;
    const strips = entries.filter(l => l.bounds.width >= w * .1 && l.bounds.height <= h * .025).length;
    const name = images >= 2 ? (entries.length === images ? '图片素材' : '图片与卡片') :
      strips >= 3 && strips >= entries.length / 2 ? '数据图表' :
      center <= .38 ? '主体图形' : center >= .66 ? '信息图形' : '中部图形';
    for (const layer of entries) result.set(layer, { key: 'panel:' + i, name, weight: 2 });
  }
  return result;
}

/** Folder ranges are always contiguous and in the same order as the layers written to PSD. */
export function planMotionFolders(layers: readonly MotionPart[], width: number, height: number, fidelity = false): MotionFolder[] {
  if (layers.length < 3) return [];
  const runs: (MotionFolder & Label)[] = [];
  const panels = visualPanels(layers, width, height);
  function labelFor(part: MotionPart): Label {
    if (part.text && fidelity) return category('文字', 5);
    const section = sectionName(part.section || '');
    if (section) return { key: 'section:' + section, name: section, weight: 4 };
    const title = titleOf(part);
    if (part.text) return category(/标题|题头|title|heading|headline/i.test(title) ? '标题' : '文字信息', 3);
    const panel = panels.get(part);
    if (panel) return panel;
    const role = semantic(title);
    if (role) return category(role);
    if (part.image) return category('图片素材');
    return category('图形', 1);
  }
  layers.forEach((layer, i) => {
    const label = labelFor(layer), last = runs[runs.length - 1];
    if (last?.key === label.key) last.count++;
    else runs.push({ ...label, first: i, count: 1 });
  });
  const selected = runs.filter(r => r.count >= (r.weight === 1 ? 3 : 2) && r.count < layers.length)
    .sort((a, b) => b.weight - a.weight || b.count - a.count || a.first - b.first)
    .slice(0, FIGMA_LIMIT.folders);
  const used = new Set<string>();
  return selected.sort((a, b) => a.first - b.first).map(({ first, count, name }) => {
    let distinct = name, ordinal = 1;
    while (used.has(distinct)) distinct = `${name} ${++ordinal}`;
    used.add(distinct);
    return { first, count, name: distinct };
  });
}

export function organizeMotionBoard(board: MotionBoard, fidelity: boolean): MotionBoard {
  const layers = fidelity ? collectText(board.layers) : board.layers;
  const folders = planMotionFolders(layers, board.width, board.height, fidelity);
  return { ...board, layers, folders };
}
