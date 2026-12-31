import type { ArtworkText, DesignNode } from '@/packages/contracts/figma-psd';

function inherited(el: Element, key: string) {
  for (let item: Element | null = el; item; item = item.parentElement) {
    const value = (item as SVGElement).style?.getPropertyValue(key) || item.getAttribute(key);
    if (value) return value.trim();
  }
  return '';
}
function svgText(el: Element) {
  if (el.localName !== 'text') return '';
  let value = '', lastY = el.getAttribute('y');
  for (const part of el.childNodes) {
    if (part instanceof Element) {
      const y = part.getAttribute('y');
      if (value.trim() && ((y && lastY && y !== lastY) || parseFloat(part.getAttribute('dy') || '0'))) value += '\r';
      lastY = y || lastY;
    }
    value += part.textContent || '';
  }
  return inherited(el, 'xml:space') === 'preserve' ? value : value.replace(/[ \t\n]+/g, ' ').replace(/ *\r */g, '\r').trim();
}

export function textInfo(el: Element, node: DesignNode | undefined, scale: number): ArtworkText | undefined {
  const value = node?.type === 'TEXT' ? node.characters : svgText(el);
  if (!value?.trim()) return;
  const fills = node?.fills?.filter(f => f.visible !== false);
  const solid = fills?.find(f => f.type === 'SOLID')?.color;
  const first = el.querySelector('tspan') || el;
  const attr = (key: string) => inherited(first, key);
  const fill = attr('fill');
  const hex = /^#([\da-f]{6}|[\da-f]{3})$/i.exec(fill)?.[1]?.replace(/^(.)(.)(.)$/, '$1$1$2$2$3$3');
  const size = node?.style?.fontSize || parseFloat(attr('font-size'));
  const leading = node?.style?.lineHeightPx || parseFloat(first.nextElementSibling?.getAttribute('dy') || '');
  const spacing = node?.style?.letterSpacing ?? parseFloat(attr('letter-spacing'));
  const anchor = attr('text-anchor');
  const alignment = node?.style?.textAlignHorizontal || (anchor === 'middle' ? 'CENTER' : anchor === 'end' ? 'RIGHT' : 'LEFT');
  const complex = node?.type === 'TEXT'
    ? node.characterStyleOverrides?.some(style => style !== 0) || !!node.rotation || (node.opacity ?? 1) < 1 || node.effects?.some(f => f.visible !== false) ||
      node.strokes?.some(s => s.visible !== false) || (fills && (fills.length !== 1 || !solid || (fills[0].opacity ?? 1) < 1))
    : !!el.closest('[filter],[mask],[opacity],[fill-opacity],[clip-path]') || !!el.ownerDocument.querySelector('style') || !!el.querySelector('textPath') || /^url\(/.test(fill) ||
      (attr('stroke') && attr('stroke') !== 'none') || /(?:rotate|matrix|skew)/.test(attr('transform')) || /bold|[6-9]00/.test(attr('font-weight')) ||
      [...el.querySelectorAll('tspan')].some(span => ['fill', 'font-size', 'font-weight', 'font-family'].some(k => inherited(span, k) !== attr(k)));
  const font = node?.style?.fontPostScriptName || node?.style?.fontFamily || attr('font-family').split(',')[0].replace(/['"]/g, '').trim() || undefined;
  const color = solid ? [solid.r, solid.g, solid.b] : hex ? [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255) : undefined;
  return {
    value, font,
    size: size > 0 ? size * scale : undefined, leading: leading > 0 ? leading * scale : undefined,
    tracking: Number.isFinite(spacing) && size > 0 ? Math.round(spacing * 1000 / size) : undefined,
    alignment: alignment === 'CENTER' || alignment === 'RIGHT' || alignment === 'JUSTIFIED' ? alignment : 'LEFT',
    preserveAppearance: !!complex || alignment === 'JUSTIFIED' || !font || !color || !(size > 0),
    color,
  };
}
