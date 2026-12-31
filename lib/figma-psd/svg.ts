import { FIGMA_LIMIT, type ArtworkText, type DesignNode, type DesignOptions, type PixelBounds } from '@/packages/contracts/figma-psd';
import { cleanLabel } from '@/packages/tool-runtime/figma-psd';
import { sectionName } from '@/packages/tool-runtime/figma-motion-folders';
import { textInfo } from './svg-text';
import { measureReadback } from './svg-readback';
import { figmaDropShadowAlphaRepairs } from './fidelity';

const namespace = 'http://www.w3.org/2000/svg';
const graphic = new Set(['g', 'svg', 'a', 'rect', 'path', 'image', 'text', 'circle', 'ellipse', 'line', 'polygon', 'polyline', 'use', 'switch']);
const group = new Set(['svg', 'a', 'g']);
const atomic = new Set(['TEXT', 'VECTOR', 'STAR', 'POLYGON', 'RECTANGLE', 'ELLIPSE', 'BOOLEAN_OPERATION', 'LINE']);
type Part = { item: Element; node?: DesignNode; name: string; text?: ArtworkText; section?: string; image?: boolean; rasterBounds?: PixelBounds };

export function filteredShapeRendering(value: string | null) {
  return value?.trim().toLowerCase() === 'crispedges' ? 'geometricPrecision' : value;
}

type SvgFilterPrimitive = { localName: string; input?: string | null; input2?: string | null; result?: string | null };
type FilterFlow = { alpha: boolean; morphology: boolean; blur: boolean };

export function filterHasSoftAlphaDependency(primitives: readonly SvgFilterPrimitive[]) {
  const sourceAlpha: FilterFlow = { alpha: true, morphology: false, blur: false };
  const sourceGraphic: FilterFlow = { alpha: false, morphology: false, blur: false };
  const results = new Map<string, FilterFlow>([['SourceAlpha', sourceAlpha], ['SourceGraphic', sourceGraphic]]);
  let previous = sourceGraphic;
  for (const primitive of primitives) {
    const first = primitive.input ? results.get(primitive.input) : previous;
    const second = primitive.input2 ? results.get(primitive.input2) : undefined;
    const inputs = [first, second].filter((flow): flow is FilterFlow => !!flow);
    const alpha = inputs.some(flow => flow.alpha);
    const morphology = inputs.some(flow => flow.morphology) || (primitive.localName === 'feMorphology' && alpha);
    const blur = inputs.some(flow => flow.blur) || (primitive.localName === 'feGaussianBlur' && alpha && inputs.some(flow => flow.morphology));
    previous = { alpha, morphology, blur };
    if (primitive.result) results.set(primitive.result, previous);
  }
  return previous.blur;
}

function usesSoftAlphaFilter(element: Element, definitions: ReadonlyMap<string, Element>) {
  const inline = element.getAttribute('style') || '';
  const value = element.getAttribute('filter') || /(?:^|;)\s*filter\s*:\s*([^;]+)/i.exec(inline)?.[1] || '';
  const reference = /url\(\s*["']?#([a-z_][\w.-]*)["']?\s*\)/i.exec(value);
  const filter = reference && definitions.get(reference[1]);
  if (!filter || filter.namespaceURI !== namespace || filter.localName !== 'filter') return false;
  return filterHasSoftAlphaDependency([...filter.children].map(primitive => ({
    localName: primitive.localName,
    input: primitive.getAttribute('in'),
    input2: primitive.getAttribute('in2'),
    result: primitive.getAttribute('result'),
  })));
}

const filterDefinitions = new Set(['defs', 'filter', 'clipPath', 'linearGradient', 'radialGradient', 'pattern', 'marker', 'symbol']);
function isFilterPaintSource(element: Element, source: Element) {
  for (let current: Element | null = element; current; current = current.parentElement) {
    if (current !== source && filterDefinitions.has(current.localName)) return false;
    if (current === source) return true;
  }
  return false;
}

function softenFilteredGeometry(source: Element, definitions: ReadonlyMap<string, Element>) {
  if (!usesSoftAlphaFilter(source, definitions)) return;
  for (const shape of [source, ...source.querySelectorAll('[shape-rendering], [style]')]) {
    if (!graphic.has(shape.localName) || !isFilterPaintSource(shape, source)) continue;
    const rendering = shape.getAttribute('shape-rendering');
    const adjusted = filteredShapeRendering(rendering);
    if (adjusted !== rendering && adjusted) shape.setAttribute('shape-rendering', adjusted);
    const inline = shape.getAttribute('style');
    if (inline) {
      const next = inline.replace(/(^|;)(\s*shape-rendering\s*:\s*)crispEdges(?=\s*(?:;|$))/gi, '$1$2geometricPrecision');
      if (next !== inline) shape.setAttribute('style', next);
    }
  }
}

function repairReferencedFilters(root: Element, definitions: ReadonlyMap<string, Element>) {
  const visited = new Set<string>();
  const pending: string[] = [];
  function enqueue(element: Element) {
    for (const attribute of Array.from(element.attributes)) {
      for (const match of attribute.value.matchAll(/url\(\s*["']?#([a-z_][\w.-]*)["']?\s*\)/gi)) pending.push(match[1]);
      if (/^(?:href|xlink:href)$/i.test(attribute.name)) {
        const match = /^#([a-z_][\w.-]*)$/i.exec(attribute.value);
        if (match) pending.push(match[1]);
      }
    }
  }
  for (const element of root.querySelectorAll('*')) {
    let definitionContent = false;
    for (let parent = element.parentElement; parent && parent !== root; parent = parent.parentElement) {
      if (filterDefinitions.has(parent.localName)) { definitionContent = true; break; }
    }
    if (definitionContent) continue;
    enqueue(element);
    const style = element.getAttribute('style') || '';
    if (element.hasAttribute('filter') || /(?:^|;)\s*filter\s*:/.test(style)) softenFilteredGeometry(element, definitions);
  }
  for (let index = 0; index < pending.length && visited.size < 60000; index++) {
    const id = pending[index];
    if (visited.has(id)) continue;
    visited.add(id);
    const definition = definitions.get(id);
    if (!definition) continue;
    const elements = [definition, ...definition.querySelectorAll('*')];
    for (const element of elements) {
      const style = element.getAttribute('style') || '';
      if (element.hasAttribute('filter') || /(?:^|;)\s*filter\s*:/.test(style)) softenFilteredGeometry(element, definitions);
      enqueue(element);
    }
  }
}

function repairFigmaDropShadowAlpha(definitions: ReadonlyMap<string, Element>) {
  for (const definition of definitions.values()) {
    if (definition.namespaceURI !== namespace || definition.localName !== 'filter') continue;
    const primitives = [...definition.children];
    const repairs = figmaDropShadowAlphaRepairs(primitives.map(primitive => ({
      localName: primitive.localName,
      input: primitive.getAttribute('in'),
      input2: primitive.getAttribute('in2'),
      result: primitive.getAttribute('result'),
      operator: primitive.getAttribute('operator'),
      values: primitive.getAttribute('values'),
    })));
    for (const [index, input] of repairs) primitives[index].setAttribute('in', input);
  }
}

function checkLinks(value: string) {
  const clean = value.replace(/\/\*[\s\S]*?\*\//g, '');
  if (/@import|@font-face|\\|image-set\s*\(/i.test(clean)) throw new Error('请使用不含外部样式或字体的 SVG。');
  for (const [, target] of clean.matchAll(/url\s*\(\s*([^)]*)\)/gi)) {
    if (!/^['"]?#[^'"()]+['"]?$/.test(target.trim())) throw new Error('含外部资源引用，请改用图片已嵌入的 SVG。');
  }
}

// Parse inert XML only. The document is never inserted into the page. Rasterization uses an image,
// not an iframe or object, and is limited to inline images and same-document references.
function parse(source: string, warnings: Set<string>) {
  if (source.length > FIGMA_LIMIT.svg || /<!ENTITY|<!DOCTYPE/i.test(source)) throw new Error('仅支持不含 DTD、大小不超过 48 MB 的 SVG。');
  const doc = new DOMParser().parseFromString(source, 'image/svg+xml');
  const root = doc.documentElement;
  if (root.namespaceURI !== namespace || root.localName !== 'svg' || doc.querySelector('parsererror')) throw new Error('不是完整的 SVG 画板，请从 Figma 重新导出。');
  const elements = doc.querySelectorAll('*');
  if (elements.length > 60000) throw new Error('矢量节点过多，请按画板导出。');
  for (const el of elements) {
    if (el.namespaceURI !== namespace || /^(?:script|foreignObject|animate.*|set|discard|iframe|audio|video)$/i.test(el.localName)) {
      el.remove(); warnings.add('已跳过 SVG 动画、背景模糊或嵌入网页内容；相关区域可能与原稿不同，请检查预览。'); continue;
    }
    if (el.localName === 'style') checkLinks(el.textContent || '');
    for (const a of Array.from(el.attributes)) {
      if (a.localName === 'style' || /^(?:fill|stroke|clip-path|mask|filter|cursor|marker.*)$/.test(a.localName)) checkLinks(a.value);
      if (/^on/i.test(a.localName) || a.name === 'xml:base') el.removeAttributeNode(a);
      if (a.localName === 'href' && !/^#/.test(a.value) && !/^data:image\/(?:png|webp|jpe?g|gif|avif);base64,/i.test(a.value)) {
        throw new Error('含外部资源引用，请改用图片已嵌入的 SVG。');
      }
    }
    if (/mix-blend-mode\s*:\s*(?!normal\b)\w/i.test(el.getAttribute('style') || '')) warnings.add('混合效果已转为普通像素，请检查叠色。');
  }
  return root;
}

// Keep ancestor transforms, clip paths and masks, but never paint sibling artwork. Only collect the
// referenced definitions: a large embedded photograph need not be decoded again for every letter.
function serializer(root: Element, refs: Map<string, Element>) {
  const xml = new XMLSerializer();
  const cssText = [...root.querySelectorAll('style')].map(el => xml.serializeToString(el)).join('');
  const cache = new Map<string, string>();
  return (item: Element) => {
    let branch = item.cloneNode(true) as Element;
    for (let parent = item.parentElement; parent && parent !== root; parent = parent.parentElement) {
      const wrap = parent.cloneNode(false) as Element;
      wrap.appendChild(branch); branch = wrap;
    }
    const view = root.cloneNode(false) as Element;
    view.appendChild(branch);
    const seen = new Set<string>(), defs: string[] = [];
    function collect(value: string, depth: number) {
      if (depth > 48) throw new Error('SVG 引用嵌套过深。');
      for (const match of value.matchAll(/(?:url\(\s*(?:&quot;|["'])?|href=["'])#([^)'"&\s]+)/gi)) {
        const id = match[1], definition = refs.get(id);
        if (seen.has(id) || !definition || item.contains(definition) || definition.contains(item)) continue;
        seen.add(id);
        const content = cache.get(id) ?? xml.serializeToString(definition);
        cache.set(id, content);
        defs.push(content); collect(content, depth + 1);
      }
    }
    const frame = xml.serializeToString(view);
    collect(cssText + frame, 0);
    const end = frame.lastIndexOf('</');
    return frame.slice(0, end) + '<defs>' + cssText + defs.join('') + '</defs>' + frame.slice(end);
  };
}

export function inspectSvg(source: string, meta: DesignNode | undefined, options: DesignOptions) {
  const warnings = new Set<string>();
  const root = parse(source, warnings);
  const vb = (root.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
  const size = (field: string, fallback: number) => {
    const value = root.getAttribute(field);
    return value && !value.includes('%') ? Number.parseFloat(value) : fallback;
  };
  const w = size('width', vb[2]), h = size('height', vb[3]);
  const width = Math.round(w * options.scale), height = Math.round(h * options.scale);
  if (![width, height].every(n => n > 0 && n <= 30000) || width * height > FIGMA_LIMIT.pixels) {
    throw new Error('画板尺寸无效或超过 2400 万像素，请用 1× 或选更小的画板。');
  }
  if (!root.hasAttribute('viewBox')) root.setAttribute('viewBox', `0 0 ${w} ${h}`);
  root.setAttribute('width', String(width)); root.setAttribute('height', String(height));
  const index = new Map<string, DesignNode>();
  function indexNode(node: DesignNode) { index.set(node.id, node); node.children?.forEach(indexNode); }
  if (meta) indexNode(meta);
  const definitions = new Map<string, Element>();
  for (const element of root.querySelectorAll('[id]')) definitions.set(element.id, element);
  if (options.split === 'fidelity') {
    repairReferencedFilters(root, definitions);
    repairFigmaDropShadowAlpha(definitions);
  }
  const imageCache = new Map<string, boolean>();
  function hasEmbeddedImage(element: Element, seen = new Set<string>()): boolean {
    if (element.localName === 'image') return true;
    for (const child of Array.from(element.children)) if (hasEmbeddedImage(child, seen)) return true;
    for (const attribute of Array.from(element.attributes)) {
      const ids: string[] = [];
      if (/href$/i.test(attribute.name) && /^#/.test(attribute.value)) ids.push(attribute.value.slice(1));
      for (const match of attribute.value.matchAll(/url\(\s*#([^)\s]+)\s*\)/gi)) ids.push(match[1]);
      for (const id of ids) {
        if (seen.has(id)) continue;
        if (imageCache.has(id)) { if (imageCache.get(id)) return true; continue; }
        const definition = definitions.get(id);
        if (!definition) continue;
        seen.add(id);
        const found = hasEmbeddedImage(definition, seen);
        seen.delete(id);
        imageCache.set(id, found);
        if (found) return true;
      }
    }
    return false;
  }
  const parts: Part[] = [];
  const onlyChild = [...root.children].filter(c => graphic.has(c.localName)).length === 1;
  function visit(el: Element, depth: number, context: string) {
    if (depth > 96) throw new Error('图层嵌套过深，请改为按组拆分。');
    const id = el.getAttribute('data-node-id') || '';
    const node = index.get(id);
    if (node?.visible === false || el.getAttribute('display') === 'none') return;
    if (el.localName === 'text' && el.getAttribute('visibility') === 'hidden' && el.parentElement?.hasAttribute('data-sanmao-editable')) return;
    const child = [...el.children].filter(c => graphic.has(c.localName));
    const label = node?.name || el.getAttribute('data-name') || el.id;
    const wrapper = el === root || (depth === 1 && (node === meta && !!meta || onlyChild));
    const style = el.getAttribute('style') || '';
    const effects = el.hasAttribute('filter') || /(?:opacity|filter)\s*:/.test(style) || Number(el.getAttribute('opacity') ?? '1') < 1;
    const filtered = el.hasAttribute('filter') || /(?:^|;)\s*filter\s*:/.test(style);
    if (options.split === 'fidelity' && filtered) softenFilteredGeometry(el, definitions);
    const composite = options.split === 'fidelity' && !wrapper && (el.hasAttribute('mask') ||
      /(?:mask|mix-blend-mode|isolation)\s*:/.test(style) || (el.hasAttribute('clip-path') && child.length > 1 &&
        !el.querySelector('text') && ![...el.querySelectorAll('[data-node-id]')].some(c => index.get(c.getAttribute('data-node-id') || '')?.type === 'TEXT')));
    const retain = el !== root && (effects || composite || el.hasAttribute('data-sanmao-editable') || (!wrapper && options.split === 'groups' && (!!label || child.length > 1)));
    if (group.has(el.localName) && !atomic.has(node?.type ?? '') && !retain) {
      const section = !wrapper && child.length > 1 && label ? sectionName(cleanLabel(label, '')) : '';
      for (const c of child) visit(c, depth + 1, context || section);
      return;
    }
    if (el === root) return;
    if ((effects || composite) && child.length > 1) warnings.add('整体特效或蒙版组已合并，组内内容随外观保留。');
    const text = textInfo(el, node, options.scale);
    if (text && (effects || composite)) text.preserveAppearance = true;
    const title = options.split === 'fidelity' ? text?.value || label.replace(/^[*＊]\s*/, '') : label;
    const full = el.localName === 'rect' && Number(el.getAttribute('width')) >= w * .94 && Number(el.getAttribute('height')) >= h * .94;
    const name = cleanLabel(title || text?.value || context, !parts.length && full ? '背景' : `图形 ${parts.length + 1}`);
    const image = el.localName === 'image' || hasEmbeddedImage(el) || node?.fills?.some(f => f.type === 'IMAGE' && f.visible !== false);
    parts.push({ item: el, node, name, text, section: context || undefined, image });
    if (parts.length > FIGMA_LIMIT.layers) throw new Error('可拆元素超过 600 个，请改为按组拆分或选更小的画板。');
  }
  visit(root, 0, '');
  if (!meta) {
    const nativeText = [...root.querySelectorAll('text')].filter(t => t.textContent?.trim() && !t.closest('defs,clipPath,mask,metadata,[display="none"]'));
    if (!nativeText.length) warnings.add('未检测到原生文字。若画面中有字，可能已转曲或合并成图片。请用保字插件重导，或在 Figma 导出 SVG 时关闭「轮廓化文本」。');
    else if (nativeText.length > parts.filter(p => p.text).length) warnings.add('部分文字已合并进原稿组或特效组。可改用「动画元素」或单独导出文字所在的图层。');
  }
  measureReadback(root, parts, width, height, meta);
  return { width, height, parts, warnings, serialize: serializer(root, definitions) };
}
