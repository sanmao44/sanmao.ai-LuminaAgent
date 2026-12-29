import type { Ps2AeLayer, Ps2AePreview, Ps2AeRule } from '@/packages/contracts/ps2ae-motion';

export const layerActionLabels: Record<Ps2AeLayer['action'], string> = {
  board: '画板', page: '独立版面', boundary: '包含版面', panel: '留组', unwrap: '拆组', retain: '原结构', smart: '智能对象',
  text: '文字', dual: '外观 + 字稿', bake: '合并外观', split: '拆分效果', keep: '保留', adjustment: '调整层',
  opacity: '透明度', empty: '空图层', remove: '清理', inside: '随组处理', unknown: '未处理', matte: '独立遮罩', decoration: '合并装饰',
};

export const ruleLabels: Record<Ps2AeRule['action'], string> = {
  protect: '保护原结构', group: '保留组和文字', ungroup: '安全拆组', composite: '合并为一个智能对象', matte: '拆成独立 Alpha 遮罩',
};

export function fidelitySummary(preview: Ps2AePreview) {
  if (preview.total !== preview.layers.length) return '';
  let text = 0, baked = 0, decorated = 0, mattes = 0;
  for (const l of preview.layers) {
    if (l.hidden) continue;
    if (l.action === 'text') text++;
    if (l.action === 'bake' || l.action === 'dual') baked++;
    if (l.action === 'decoration') decorated++;
    if (l.action === 'matte') mattes++;
  }
  const parts = [baked && '合并外观 ' + baked + ' 处', text && '文字 ' + text + ' 层',
    decorated && '归并 ' + decorated + ' 层装饰', mattes && '独立遮罩 ' + mattes + ' 组'].filter(Boolean);
  return parts.length ? '预计' + parts.join(' · ') : '';
}

export function canMoveLayer(layer: Ps2AeLayer) {
  const [left, top, right, bottom] = layer.bounds;
  return !layer.hidden && !['board', 'page', 'boundary'].includes(layer.action) && layer.kind !== 2 && right > left && bottom > top;
}

export function inspectionType(l: Ps2AeLayer) {
  if (l.group) return l.action === 'board' ? '画板' : '组';
  if (l.kind === 3) return 'PS 文字';
  if (l.kind === 2) return '调整层';
  if (l.kind === 4) return '形状';
  if (l.kind === 5) return l.linked ? '外链智能对象' : '智能对象';
  if ([9, 10, 11].includes(l.kind)) return '填充层';
  return l.kind === 1 ? '像素层' : '图层';
}

// Photoshop's Action Manager emits identifiers independently of the UI language.
const modes: Record<string, string> = {
  darken: '变暗', multiply: '正片叠底', colorBurn: '颜色加深', linearBurn: '线性加深', darkerColor: '深色',
  lighten: '变亮', screen: '滤色', colorDodge: '颜色减淡', linearDodge: '线性减淡（添加）', lighterColor: '浅色',
  overlay: '叠加', softLight: '柔光', hardLight: '强光', vividLight: '亮光', linearLight: '线性光',
  pinLight: '点光', hardMix: '实色混合', difference: '差值', exclusion: '排除', subtract: '减去',
  divide: '划分', hue: '色相', saturation: '饱和度', color: '颜色', luminosity: '明度', dissolve: '溶解',
};
const blended = (l: Ps2AeLayer) => l.blendMode !== 'normal' && l.blendMode !== 'passThrough';
const colorDependent = (l: Ps2AeLayer) => blended(l) || l.fill < 255 || l.opacity < 255 || l.kind === 2;
const percent = (value: number) => Math.round(value * 100 / 255) + '%';

export function inspectionTags(l: Ps2AeLayer) {
  return [inspectionType(l), l.pixelMask && (l.maskDisabled ? '像素蒙版已停用' : '像素蒙版'),
    l.maskUnlinked && '未链接', l.maskDensity !== undefined && l.maskDensity < 255 && '浓度 ' + percent(l.maskDensity),
    !!l.maskFeather && '羽化 ' + l.maskFeather + ' px', l.vectorMask && '矢量蒙版',
    l.style && '图层样式', l.filter && '智能滤镜',
    blended(l) && (Object.hasOwn(modes, l.blendMode) ? modes[l.blendMode] : '混合模式 ' + l.blendMode),
    l.opacity < 255 && '不透明度 ' + percent(l.opacity), l.fill < 255 && '填充 ' + percent(l.fill),
    l.clip ? '剪贴层' : l.clipBase ? '剪贴基底' : '', l.locked && '含锁定'].filter(Boolean).join(' · ');
}

export function needsReview(l: Ps2AeLayer) {
  return l.linked || l.effects || l.clip || colorDependent(l) ||
    ['remove', 'inside', 'bake'].includes(l.action);
}

// Tips describe the original design and the *projected* operation. Actual
// exports can still keep the source structure if the visual check fails.
export function handoffTip(l: Ps2AeLayer, stale: boolean) {
  if (!stale && l.action === 'remove') return '当前会清理这个图层。还要做动画时，选「保护原结构」。';
  if (!stale && l.action === 'decoration') return '连续同类刻度、网格或装饰点会合成一个可回 PS 编辑的智能对象。要单独动这一层，选「保护原结构」。';
  if (l.maskDisabled) return '蒙版在原稿中已停用，按当前可见画面处理。';
  if (!stale && l.action === 'matte') return '发送到 AE 后，进入同名预合成，分别给蒙版和原图做动画。可切回外观层。';
  if (l.canSplitMask) return '默认保留蒙版外观。要做擦除或框内平移，可在上方单独设置中拆成独立 Alpha 遮罩。';
  if (!stale && l.action === 'inside') return '这个部件将随上级一起处理。需要单独动时，检查上级组或剪贴设置。';
  if (l.linked) return '先在 PS 核对外链是否最新。若报告显示仍有外链，交付时附上原素材。';
  if (l.clip || l.clipBase) return l.clip
    ? '做扫光时只移本层，整体入场时连同基底试移。进 AE 后展开基底同名预合成。'
    : '上方有剪贴层。连同剪贴层试移，检查纹理、高光和主体能否一起移动。';
  if (l.kind === 2) return '先临时隐藏，核对调色影响了哪些图层。进 AE 后检查调整范围。';
  if (!stale && l.action === 'dual') return '外观层保留字效，隐藏字稿可做文字动画。切换字稿时先关闭外观层。';
  if (l.kind === 3) return '要逐字动画，保留 PS 文字。到 AE 选中素材，再生成可编辑的文字副本。';
  if (l.pixelMask) return '此层按原有蒙版效果处理。像素蒙版在 AE 中通常并入透明度，无法直接编辑路径点。';
  if (!stale && l.action === 'bake') return '将合并外观。要继续编辑矢量蒙版或样式，可保护原结构并核对 AE 画面。';
  if (l.vectorMask) return '进 AE 后展开蒙版。若有路径，可在动效工具中生成可修剪的形状描边。';
  if (l.fill < 255 && l.style) return '填充和不透明度对样式的影响不同。进 AE 后复核投影、描边和发光。';
  if (colorDependent(l)) return '效果依赖下方画面。试移到不同底色，核对高光和阴影。';
  if (l.filter || l.style) return '滤镜或样式可能改变边缘。进 AE 后放大检查投影、发光与描边。';
  if (l.hidden) return '隐藏素材可用作替换版本。在 AE 中勾选「含隐藏」查找。';
  if (l.group) return '整体运动用预合成。要让组内元素错时入场，保留组和文字。';
  return '';
}

export function layerAtPoint(layers: Ps2AeLayer[], x: number, y: number, previous?: number) {
  // Walk the paint order, offering each group after its children but before
  // the backdrop. A folder's box says nothing about the opacity of its pixels.
  const hits: Ps2AeLayer[] = [], groups: Ps2AeLayer[] = [];
  const byId = new Map(layers.map(layer => [layer.id, layer]));
  for (const layer of layers) {
    while (groups.length && groups[groups.length - 1].depth >= layer.depth) hits.push(groups.pop()!);
    if (layer.clip && layer.clipBase) {
      const base = byId.get(layer.clipBase);
      if (!base || base.hidden || x < base.bounds[0] || x >= base.bounds[2] || y < base.bounds[1] || y >= base.bounds[3]) continue;
    }
    const [l, t, r, b] = layer.bounds;
    if (canMoveLayer(layer) && x >= l && x < r && y >= t && y < b) (layer.group ? groups : hits).push(layer);
  }
  hits.push(...groups.reverse());
  if (!hits.length) return undefined;
  const index = hits.findIndex(layer => layer.id === previous);
  return hits[(index + 1) % hits.length];
}

export function trialOffset(dx: number, dy: number, constrain: boolean) {
  const pixels = (n: number) => Math.max(-30000, Math.min(30000, Math.round(n)));
  const vertical = Math.abs(dy) > Math.abs(dx);
  return { x: constrain && vertical ? 0 : pixels(dx), y: constrain && !vertical ? 0 : pixels(dy) };
}

export function ruleProblem(layers: Ps2AeLayer[], rules: Ps2AeRule[], layer: Ps2AeLayer, action: Ps2AeRule['action'], keepHidden = true) {
  if (['board', 'page', 'boundary', 'unknown'].includes(layer.action)) return '画板和独立版面始终保留。';
  if (action === 'matte' && (!layer.canSplitMask || layer.clipBase || layer.hidden)) return '此层需要保留蒙版外观。';
  if (action !== 'protect' && action !== 'matte' && (!layer.group || layer.hidden || layer.clip)) return '只可调整可见且独立的组。';
  const byId = new Map(layers.map(l => [l.id, l]));
  if (action !== 'protect') {
    const siblings = layers.filter(l => l.parent === layer.parent);
    if (siblings[siblings.findIndex(l => l.id === layer.id) - 1]?.clip) return '此组是剪贴基底，请先保留整组的剪贴关系。';
  }
  for (let parent = byId.get(layer.parent); parent; parent = byId.get(parent.parent)) {
    if (action === 'matte' && (parent.clip || parent.clipBase)) return '上级组有剪贴关系，需保留整个剪贴组。';
    const outer = rules.find(r => r.id === parent.id);
    if (outer?.action === 'protect' || outer?.action === 'composite' || outer?.action === 'matte') return '请先取消上级组的保护、合并或独立遮罩。';
  }
  if (action === 'protect' || action === 'composite' || action === 'matte') {
    for (const rule of rules) {
      let item = byId.get(rule.id);
      while (item?.parent) {
        if (item.parent === layer.id) return '请先取消这个组内的单独设置。';
        item = byId.get(item.parent);
      }
    }
  }
  if ((action === 'composite' || action === 'matte') && keepHidden) {
    const index = layers.findIndex(l => l.id === layer.id);
    for (let i = index + 1; i < layers.length && layers[i].depth > layer.depth; i++) {
      if (layers[i].hidden) return '组内含隐藏备选。已开启「保留隐藏素材」，本组将保持分层。';
    }
  }
  return '';
}

export function filterPs2AeLayers(layers: Ps2AeLayer[], query: string, type: string) {
  const words = query.trim().toLowerCase().split(/\s+/);
  return layers.filter(l => {
    if (type === 'text' && l.kind !== 3) return false;
    if (type === 'groups' && !l.group) return false;
    if (type === 'hidden' && !l.hidden) return false;
    if (type === 'review' && !needsReview(l)) return false;
    if (type === 'clip' && !l.clip && !l.clipBase) return false;
    if (type === 'mask' && !l.pixelMask && !l.vectorMask) return false;
    if (type === 'matte' && !l.canSplitMask) return false;
    if (type === 'vector' && l.kind !== 4 && !l.vectorMask) return false;
    if (type === 'color' && !colorDependent(l)) return false;
    if (type === 'smart' && l.kind !== 5) return false;
    if (!words[0]) return true;
    const text = (l.name + ' ' + inspectionTags(l)).toLowerCase();
    return words.every(word => text.includes(word));
  });
}

// A revision comparison is a review aid, never a license to rewrite an AE timeline.
export function comparePs2AeLayers(before: Ps2AePreview, after: Ps2AePreview) {
  const old = new Map(before.layers.map(l => [l.id, l]));
  const changed = new Map<number, string>();
  for (const layer of after.layers) {
    const prior = old.get(layer.id);
    if (!prior) { changed.set(layer.id, '新增'); continue; }
    old.delete(layer.id);
    const differences = [];
    if (layer.kind !== prior.kind || layer.group !== prior.group) differences.push('类型变化');
    if (layer.parent !== prior.parent) differences.push('换组');
    if (layer.name !== prior.name) differences.push('更名');
    if (layer.hidden !== prior.hidden) differences.push('显隐');
    if (layer.clipBase !== prior.clipBase || layer.clip !== prior.clip || layer.effects !== prior.effects ||
      layer.maskDensity !== prior.maskDensity || layer.maskFeather !== prior.maskFeather ||
      layer.linked !== prior.linked || layer.opacity !== prior.opacity || layer.fill !== prior.fill ||
      layer.blendMode !== prior.blendMode || inspectionTags(layer) !== inspectionTags(prior)) differences.push('效果');
    if (layer.bounds.some((v, i) => v !== prior.bounds[i])) differences.push('位置或尺寸');
    if (differences.length) changed.set(layer.id, differences.join('、'));
  }
  return { changed, removed: [...old.values()], partial: before.total > before.layers.length || after.total > after.layers.length };
}
