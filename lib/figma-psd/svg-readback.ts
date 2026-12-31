import type { DesignNode, PixelBounds } from '@/packages/contracts/figma-psd';

const ns = 'http://www.w3.org/2000/svg';
const geometry = new Set(['path', 'circle', 'ellipse', 'rect', 'polygon', 'polyline', 'line', 'image']);
const coordinates = /^(?:d|points|x|y|x1|x2|y1|y2|cx|cy|r|rx|ry|width|height)$/;
type Target = { item: Element; rasterBounds?: PixelBounds; node?: DesignNode };

function padded(left: number, top: number, right: number, bottom: number, width: number, height: number, pad: number) {
  const x = Math.max(0, Math.floor(left - pad)), y = Math.max(0, Math.floor(top - pad));
  const w = Math.min(width, Math.ceil(right + pad)) - x, h = Math.min(height, Math.ceil(bottom + pad)) - y;
  if (w > 0 && h > 0 && w * h < width * height * .85) return { left: x, top: y, width: w, height: h };
}

// Only numeric geometry is recreated for measurement. Never mount the input document, CSS,
// references, ids or image data. The actual paint still uses the original, full SVG viewport.
function measureShape(item: Element, root: Element, svg: SVGSVGElement) {
  if (!geometry.has(item.localName)) return;
  const shape = document.createElementNS(ns, item.localName) as SVGGraphicsElement;
  for (const attr of item.attributes) {
    if (!coordinates.test(attr.name)) continue;
    if (!/^[\d+.,\sEeMmZzLlHhVvCcSsQqTtAa-]+$/.test(attr.value)) return;
    shape.setAttribute(attr.name, attr.value);
  }
  const transforms: string[] = [];
  let stroke = false, strokeWidth = 1, miter = 4;
  for (let g: Element | null = item; g; g = g.parentElement) {
    if (g !== root && g.localName === 'svg') return;
    // Clip paths and masks can only remove coverage. Effects, CSS transforms, markers and
    // non-scaling strokes can extend it beyond the numeric path, so never guess their bounds.
    if (['filter', 'marker-start', 'marker-mid', 'marker-end', 'marker', 'vector-effect', 'transform-origin'].some(a => g?.hasAttribute(a))) return;
    if (/filter|transform|marker|vector-effect|stroke-(?:width|miterlimit)|(?:^|;)\s*(?:x|y|r|d|[cr][xy]|width|height)\s*:/i.test(g.getAttribute('style') || '')) return;
    const tx = g.getAttribute('transform');
    if (tx) {
      if (g === root || !/^(?:(?:matrix|translate|scale|rotate|skew[XY])\s*\([\d+.,\sEe-]+\)[,\s]*)+$/.test(tx)) return;
      transforms.unshift(tx);
    }
    if (g.hasAttribute('stroke') || /(?:^|;)\s*stroke\s*:\s*[^;]+/.test(g.getAttribute('style') || '')) stroke = true;
    const strokeAttr = g.getAttribute('stroke-width');
    if (strokeAttr) strokeWidth = Math.max(strokeWidth, Number(strokeAttr));
    if (g.hasAttribute('stroke-miterlimit')) miter = Math.max(miter, Number(g.getAttribute('stroke-miterlimit')));
  }
  if (transforms.length) shape.setAttribute('transform', transforms.join(' '));
  svg.appendChild(shape);
  return { shape, extra: stroke ? strokeWidth * miter : 0 };
}

export function measureReadback(root: Element, parts: Target[], width: number, height: number, board?: DesignNode) {
  if (typeof document === 'undefined' || !document.body || root.querySelector('style')) return;
  const base = !board?.rotation && board?.absoluteBoundingBox;
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;overflow:hidden;visibility:hidden;pointer-events:none';
  try {
    const svg = document.createElementNS(ns, 'svg');
    for (const attr of ['width', 'height', 'viewBox', 'preserveAspectRatio']) {
      const value = root.getAttribute(attr);
      if (value && /^[a-z\d.,+\s-]+$/i.test(value)) svg.setAttribute(attr, value);
    }
    const probes = [];
    for (const part of parts) {
      const rect = part.node?.absoluteRenderBounds;
      if (base && rect && base.width > 0 && base.height > 0 && Math.abs(width / base.width - height / base.height) < .005) {
        const x = (rect.x - base.x) * width / base.width, y = (rect.y - base.y) * height / base.height;
        part.rasterBounds = padded(x, y, x + rect.width * width / base.width, y + rect.height * height / base.height, width, height, 5);
      } else {
        const probe = measureShape(part.item, root, svg);
        if (probe) probes.push({ ...probe, part });
      }
    }
    if (!probes.length || !svg.hasAttribute('viewBox')) return;
    host.attachShadow({ mode: 'closed' }).appendChild(svg);
    document.body.appendChild(host);
    for (const { shape, extra, part } of probes) {
      const m = shape.getCTM();
      if (!m) continue;
      const b = shape.getBBox();
      const x = b.x + b.width / 2, y = b.y + b.height / 2;
      const cx = m.a * x + m.c * y + m.e, cy = m.b * x + m.d * y + m.f;
      const dx = Math.abs(m.a) * (b.width / 2 + extra) + Math.abs(m.c) * (b.height / 2 + extra);
      const dy = Math.abs(m.b) * (b.width / 2 + extra) + Math.abs(m.d) * (b.height / 2 + extra);
      part.rasterBounds = padded(cx - dx, cy - dy, cx + dx, cy + dy, width, height, 5);
    }
  } catch { /* Measuring is optional; unknown geometry takes the full alpha path. */ }
  finally { host.remove(); }
}
