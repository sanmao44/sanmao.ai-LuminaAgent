import { FIGMA_LIMIT, type MotionFolder, type MotionPart } from '../contracts/figma-psd';

// Ignore auto-generated group names. Prefer the original design structure to a guess from pixels.
function labelFor(part: MotionPart, index: number, w: number, h: number, genericMode: boolean) {
  const title = part.name.replace(/^\d+\s+/, '').trim();
  const section = part.section?.trim();
  if (section && !/^(?:group|frame|layer|组|编组|图层|画框)[ _-]*\d*$/i.test(section)) {
    return { key: 'section:' + section, name: section, weight: 3 };
  }
  const match = (key: string) => ({ key, name: key, weight: 2 });
  if (/背景|底色|底图|底纹|底板|星群|background|\bbg\b/i.test(title)) return match('背景');
  if (/标志|商标|品牌|logo|brand/i.test(title)) return match('品牌标识');
  if (/标题|题头|标题字|title|heading|headline/i.test(title)) return match('标题');
  if (part.text || /正文|说明|文字|文案|注释|数字|标注|text|copy|caption/i.test(title)) return match('文字信息');
  if (part.image || /图片|插图|照片|配图|image|photo|picture/i.test(title)) return match('图片素材');
  if (/图标|图例|icon|符号|箭头/i.test(title)) return match('图标');
  if (/装饰|光效|粒子|点缀|星光|deco|spark|shadow/i.test(title)) return match('装饰');
  if (/产品|主图|主体|商品|product|hero/i.test(title)) return match('主体');
  const area = part.bounds.width * part.bounds.height;
  const canvas = w * h;
  const centerY = (part.bounds.top + part.bounds.height / 2) / h;
  if (index === 0 && part.bounds.width >= w * .94 && part.bounds.height >= h * .94) return match('背景');
  // Figma often exports a frame with no names at all. In that case, avoid one
  // useless catch-all folder by using stable visual bands, not arbitrary layer
  // numbers. Runs stay in painter order and are filtered below, so small noise
  // never becomes a folder of its own.
  if (genericMode) {
    if (area >= canvas * .72 && part.bounds.top <= h * .18) return match('背景');
    if (centerY <= .38) return match('主体图形');
    if (centerY >= .66) return match('信息图形');
    return match('装饰图形');
  }
  return { key: 'shapes', name: '图形', weight: 1 };
}

/** Only wrap contiguous runs. Never hoist a text layer across its mask, product or foreground. */
export function planMotionFolders(layers: readonly MotionPart[], width: number, height: number): MotionFolder[] {
  if (layers.length < 3) return [];
  const runs: (MotionFolder & { key: string; weight: number })[] = [];
  const automatic = layers.filter(layer => /^图形 \d+$/.test(layer.name.replace(/^\d+\s+/, '').trim())).length;
  const genericMode = automatic >= Math.max(6, Math.ceil(layers.length * .55));
  layers.forEach((layer, i) => {
    const label = labelFor(layer, i, width, height, genericMode);
    const previous = runs[runs.length - 1];
    if (previous?.key === label.key) previous.count++;
    else runs.push({ ...label, first: i, count: 1 });
  });
  const candidates = runs.filter(run => run.count >= (run.weight === 1 ? 3 : 2) && run.count < layers.length)
    .sort((a, b) => b.weight - a.weight || b.count - a.count || a.first - b.first);
  const selected = genericMode
    ? candidates.filter((run, index, all) => all.findIndex(item => item.key === run.key) === index).slice(0, Math.min(4, FIGMA_LIMIT.folders))
    : candidates.slice(0, FIGMA_LIMIT.folders);
  const counts = new Map<string, number>();
  return selected.sort((a, b) => a.first - b.first).map(({ first, count, name }) => {
    const ordinal = (counts.get(name) ?? 0) + 1;
    counts.set(name, ordinal);
    return { first, count, name: ordinal === 1 ? name : `${name} ${ordinal}` };
  });
}
