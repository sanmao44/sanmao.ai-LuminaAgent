import PptxGenJS from 'pptxgenjs';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import {
  PRESENTATION_MAX_BULLETS_PER_SLIDE,
  PRESENTATION_MAX_CHART_CATEGORIES,
  PRESENTATION_MAX_CHART_SERIES,
  PRESENTATION_MAX_SLIDES,
  PRESENTATION_MAX_TABLE_COLUMNS,
  PRESENTATION_MAX_TABLE_ROWS,
} from './limits';
import { forceArtifactExtension } from './sanitize';
import { emWidthFor, textWidthEm, wrapText } from './typography';
import { assertArchiveParts } from './validate';
import { loadArtifactImages, type ArtifactGenerateOptions, type ArtifactImage, type ArtifactImageInput } from './images';
import type { ArtifactBuild } from './types';

export type PresentationTableInput = {
  columns?: string[];
  rows: Array<Array<string | number | null>>;
};

/** 图表只吃结构化数据，不依赖外部图片，避免把网络下载带进交付链路。 */
export type PresentationChartInput = {
  type?: 'bar' | 'line' | 'pie' | 'doughnut' | 'area';
  categories?: Array<string | number | null>;
  series?: Array<{ name?: string; values?: Array<number | null> }>;
};

export type PresentationMetricInput = {
  label: string;
  value: string | number;
  context?: string;
};

export type PresentationSlideLayout = 'title' | 'section' | 'bullets' | 'two-column' | 'table' | 'chart' | 'image' | 'image-content' | 'metrics';

export type PresentationSlideInput = {
  layout?: PresentationSlideLayout;
  title?: string;
  subtitle?: string;
  bullets?: string[];
  leftTitle?: string;
  leftBullets?: string[];
  rightTitle?: string;
  rightBullets?: string[];
  columns?: string[];
  rows?: Array<Array<string | number | null>>;
  chart?: PresentationChartInput;
  metrics?: PresentationMetricInput[];
  image?: ArtifactImageInput;
  notes?: string;
};

export type PresentationInput = {
  filename?: string;
  title?: string;
  subtitle?: string;
  theme?: string;
  markdown?: string;
  slides?: PresentationSlideInput[];
};

type DeckTheme = {
  background: string;
  surface: string;
  surfaceAlt: string;
  title: string;
  body: string;
  accent: string;
  onAccent: string;
  border: string;
  font: string;
  chartPalette: readonly string[];
};

const THEMES: Record<string, DeckTheme> = {
  'sanmao-dark': {
    background: '0B1220', surface: '131E31', surfaceAlt: '0F1A2A',
    title: 'F8FAFC', body: 'C7D2E0', accent: '3B82F6', onAccent: 'FFFFFF',
    border: '22304A', font: '微软雅黑',
    chartPalette: ['3B82F6', '22D3EE', 'A855F7', 'F59E0B', '10B981', 'F43F5E'],
  },
  'sanmao-light': {
    background: 'FFFFFF', surface: 'F4F7FB', surfaceAlt: 'EAF0F8',
    title: '0F172A', body: '3A475C', accent: '2563EB', onAccent: 'FFFFFF',
    border: 'D7E0EC', font: '微软雅黑',
    chartPalette: ['2563EB', '0891B2', '7C3AED', 'D97706', '059669', 'DC2626'],
  },
};

const SLIDE_WIDTH = 13.333;
const SLIDE_HEIGHT = 7.5;
const MARGIN = 0.6;
const CONTENT_WIDTH = SLIDE_WIDTH - MARGIN * 2;
const HEADER_Y = 0.46;
const BODY_BOTTOM = 6.45;
const FOOTER_Y = 6.9;
const CARD_GAP = 0.12;
const CARD_MIN_HEIGHT = 0.52;
const CARD_TEXT_INSET = 0.34;
const CARD_PADDING_X = 0.24;
const LINE_HEIGHT_FACTOR = 1.34;
const BULLET_FONT_LADDER = [16, 15, 14, 13, 12, 11];
const COLUMN_FONT_LADDER = [15, 14, 13, 12, 11];
const TABLE_FONT_LADDER = [14, 13, 12, 11, 10];
const TITLE_FONT_LADDER = [30, 28, 26, 24, 22, 20];
/** 插图按 96dpi 折算成英寸，再等比放进正文区。 */
const IMAGE_DPI = 96;
const IMAGE_MAX_UPSCALE = 2;

const IMAGE_MIME: Record<ArtifactImage['type'], string> = {
  jpg: 'image/jpeg', png: 'image/png', gif: 'image/gif', bmp: 'image/bmp',
};

function themeFor(name: unknown) {
  const key = String(name || 'sanmao-dark').trim().toLowerCase();
  return THEMES[key] || THEMES['sanmao-dark'];
}

function lineHeightIn(fontSize: number) {
  return (fontSize * LINE_HEIGHT_FACTOR) / 72;
}

type TextBlock = { lines: string[]; fontSize: number; height: number; bold: boolean };
type BodyPage = { slide: PptxGenJS.Slide; top: number };
type BodyPages = { next: () => BodyPage; height: number };

function textBlock(lines: string[], fontSize: number, bold: boolean): TextBlock {
  return { lines, fontSize, height: lines.length * lineHeightIn(fontSize) + 0.08, bold };
}

function measureText(text: string, width: number, fontSize: number, bold = false) {
  const em = emWidthFor(width * (bold ? 0.9 : 0.94), fontSize);
  const lines = text.split(/\r\n?|\n/).flatMap((line) => wrapText(line, em));
  return textBlock(lines, fontSize, bold);
}

function fitText(text: string, width: number, sizes: number[], height: number, bold = false) {
  let block = measureText(text, width, sizes[0], bold);
  for (let i = 1; i < sizes.length && block.height > height; i += 1) {
    block = measureText(text, width, sizes[i], bold);
  }
  return block;
}

function drawText(
  slide: PptxGenJS.Slide, theme: DeckTheme, block: TextBlock,
  x: number, y: number, w: number, style: PptxGenJS.TextPropsOptions = {},
) {
  slide.addText(block.lines.join('\n'), {
    x, y, w, h: block.height, fontSize: block.fontSize, bold: block.bold,
    color: theme.body, fontFace: theme.font, margin: 0, wrap: false, valign: 'top',
    lineSpacing: block.fontSize * LINE_HEIGHT_FACTOR, ...style,
  });
}

function* chunks<T>(items: readonly T[], size: number) {
  for (let i = 0; i < items.length; i += size) yield items.slice(i, i + size);
}

function* packByHeight<T>(items: Iterable<T>, available: number, height: (item: T) => number, limit = Infinity) {
  let page: T[] = [];
  let used = 0;
  for (const item of items) {
    const needed = height(item);
    if (page.length && (used + needed > available || page.length === limit)) {
      yield page;
      page = [];
      used = 0;
    }
    page.push(item);
    used += needed;
  }
  if (page.length) yield page;
}

function splitText(block: TextBlock, available: number) {
  if (block.height <= available) return [block];
  const linesPerPage = Math.max(1, Math.floor((available - 0.08) / lineHeightIn(block.fontSize)));
  return Array.from(chunks(block.lines, linesPerPage), (lines) => textBlock(lines, block.fontSize, block.bold));
}

function* planTextPages(items: string[], width: number, height: number, sizes: number[], padding: number, min = 0) {
  const cost = (block: TextBlock) => Math.max(min, block.height + padding);
  for (const group of chunks(items, PRESENTATION_MAX_BULLETS_PER_SLIDE)) {
    for (const [index, size] of sizes.entries()) {
      const blocks = group.map((text) => measureText(text, width, size));
      if (blocks.reduce((sum, block) => sum + cost(block), 0) <= height) {
        yield blocks;
        break;
      }
      if (index === sizes.length - 1) {
        yield* packByHeight(blocks.flatMap((block) => splitText(block, height - padding)), height, cost);
      }
    }
  }
}

function textItems(items: string[] | undefined) {
  return (items || []).map((item) => String(item ?? '').trim()).filter(Boolean);
}

function headerMetrics(title: string, subtitle = '') {
  const heading = fitText(title, CONTENT_WIDTH, TITLE_FONT_LADDER, 0.68, true);
  const ruleY = HEADER_Y + Math.max(0.68, heading.height + 0.06) + 0.04;
  const lead = subtitle ? fitText(subtitle, CONTENT_WIDTH, [14, 13, 12], 0.8) : null;
  return { heading, ruleY, lead, top: ruleY + 0.3 + (lead ? lead.height + 0.15 : 0) };
}

function drawHeader(slide: PptxGenJS.Slide, theme: DeckTheme, metrics: ReturnType<typeof headerMetrics>) {
  drawText(slide, theme, metrics.heading, MARGIN, HEADER_Y, CONTENT_WIDTH, { color: theme.title });
  slide.addShape('rect', { x: MARGIN, y: metrics.ruleY, w: 1.1, h: 0.055, fill: { color: theme.accent } });
  if (metrics.lead) drawText(slide, theme, metrics.lead, MARGIN, metrics.ruleY + 0.22, CONTENT_WIDTH);
}

function addFooter(slide: PptxGenJS.Slide, theme: DeckTheme, pageNumber: number, total: number) {
  slide.addShape('rect', { x: MARGIN, y: FOOTER_Y - 0.14, w: CONTENT_WIDTH, h: 0.012, fill: { color: theme.border } });
  slide.addText('SANMAO.AI', { objectName: 'SANMAO_BRAND', x: MARGIN, y: FOOTER_Y, w: 3, h: 0.3, fontSize: 10, color: theme.body, fontFace: theme.font });
  slide.addText(`${pageNumber} / ${total}`, { objectName: 'SANMAO_PAGE_NUMBER', x: SLIDE_WIDTH - MARGIN - 2, y: FOOTER_Y, w: 2, h: 0.3, fontSize: 10, color: theme.body, align: 'right', fontFace: theme.font });
}

function drawBulletPages(theme: DeckTheme, items: string[], pages: BodyPages) {
  const textWidth = CONTENT_WIDTH - CARD_TEXT_INSET - CARD_PADDING_X;
  const cost = (block: TextBlock) => Math.max(CARD_MIN_HEIGHT, block.height + 0.16) + CARD_GAP;
  for (const blocks of planTextPages(items, textWidth, pages.height, BULLET_FONT_LADDER, 0.16 + CARD_GAP, CARD_MIN_HEIGHT + CARD_GAP)) {
    const { slide, top } = pages.next();
    const blockHeight = blocks.reduce((sum, block) => sum + cost(block), 0);
    let y = top + Math.min(0.45, (pages.height - blockHeight) / 2);
    for (const block of blocks) {
      const height = cost(block) - CARD_GAP;
      slide.addShape('roundRect', {
        x: MARGIN, y, w: CONTENT_WIDTH, h: height, rectRadius: 0.06,
        fill: { color: theme.surface }, line: { color: theme.border, width: 0.75 },
      });
      slide.addShape('rect', { x: MARGIN, y: y + 0.11, w: 0.05, h: height - 0.22, fill: { color: theme.accent } });
      drawText(slide, theme, block, MARGIN + CARD_TEXT_INSET, y + (height - block.height) / 2, textWidth);
      y += height + CARD_GAP;
    }
  }
}

const METRIC_GAP = 0.2;
const METRIC_INSET = 0.22;
const METRIC_FRAME = 0.6;
const METRIC_TEXT_GAP = 0.1;

type Metric = { label: string; value: string; context: string };
type MetricText = { block: TextBlock; role: keyof Metric };

function metricBlocks(metric: Metric, width: number): MetricText[] {
  const blocks: MetricText[] = [];
  if (metric.label) blocks.push({ role: 'label', block: fitText(metric.label, width, [12, 11, 10], 0.46) });
  if (metric.value) blocks.push({ role: 'value', block: fitText(metric.value, width, [34, 30, 26, 22, 18, 16, 14, 12], 1.05, true) });
  if (metric.context) blocks.push({ role: 'context', block: measureText(metric.context, width, 11) });
  return blocks;
}

function metricBlockHeight(item: MetricText) {
  return item.block.height + METRIC_TEXT_GAP;
}

function drawMetricCards(theme: DeckTheme, metrics: MetricText[][], pages: BodyPages) {
  const { slide, top } = pages.next();
  const width = (CONTENT_WIDTH - METRIC_GAP * (metrics.length - 1)) / metrics.length;
  const height = Math.max(2, ...metrics.map((blocks) => METRIC_FRAME + blocks.reduce((sum, block) => sum + metricBlockHeight(block), 0)));
  const y = top + Math.min(0.45, (pages.height - height) / 2);
  for (const [index, blocks] of metrics.entries()) {
    const x = MARGIN + index * (width + METRIC_GAP);
    const color = theme.chartPalette[index % theme.chartPalette.length];
    slide.addShape('roundRect', {
      x, y, w: width, h: height, rectRadius: 0.06,
      fill: { color: theme.surface }, line: { color: theme.border, width: 0.75 },
    });
    slide.addShape('rect', { x: x + METRIC_INSET, y: y + 0.2, w: 0.44, h: 0.055, fill: { color } });
    let textY = y + 0.38;
    for (const entry of blocks) {
      drawText(slide, theme, entry.block, x + METRIC_INSET, textY, width - 2 * METRIC_INSET, entry.role === 'value' ? { color } : {});
      textY += metricBlockHeight(entry);
    }
  }
}

function drawMetricPages(theme: DeckTheme, raw: PresentationMetricInput[], pages: BodyPages, warnings: string[], context: string) {
  const metrics = raw.map((metric, index): Metric => {
    const label = String(metric?.label ?? '').trim();
    const value = String(metric?.value ?? '').trim();
    if (!label || !value) warnings.push(`${context}第 ${index + 1} 项指标缺少名称或数值`);
    return { label, value, context: String(metric?.context ?? '').trim() };
  }).filter((metric) => metric.label || metric.value || metric.context);
  const available = pages.height - METRIC_FRAME;
  for (const group of chunks(metrics, 4)) {
    const width = (CONTENT_WIDTH - METRIC_GAP * (group.length - 1)) / group.length - 2 * METRIC_INSET;
    const cards = group.map((metric) => metricBlocks(metric, width));
    if (cards.every((blocks) => blocks.reduce((sum, block) => sum + metricBlockHeight(block), 0) <= available)) {
      drawMetricCards(theme, cards, pages);
      continue;
    }
    for (const metric of group) {
      const blocks = metricBlocks(metric, CONTENT_WIDTH - 2 * METRIC_INSET).flatMap((entry) => (
        splitText(entry.block, available - METRIC_TEXT_GAP).map((block) => ({ ...entry, block }))
      ));
      for (const page of packByHeight(blocks, available, metricBlockHeight)) drawMetricCards(theme, [page], pages);
    }
  }
  if (!metrics.length) {
    warnings.push(`${context}指标数据为空`);
    drawBulletPages(theme, ['（指标数据为空）'], pages);
  }
}

const COLUMN_BODY_INSET = 0.2;
const COLUMN_TEXT_GAP = 0.16;
type ColumnPage = { heading?: TextBlock; bullets: TextBlock[]; height: number };

function* planColumn(title: string, bullets: string[], width: number, height: number): Generator<ColumnPage, void> {
  let heading = title ? fitText(title, width, [15, 14, 13, 12], 1.1, true) : undefined;
  if (heading && heading.height > 1.1) {
    for (const block of splitText(heading, height - COLUMN_TEXT_GAP)) {
      yield { heading: block, bullets: [], height: block.height + COLUMN_TEXT_GAP };
    }
    heading = undefined;
  }
  const headingHeight = heading ? heading.height + COLUMN_TEXT_GAP : 0;
  if (heading && !bullets.length) yield { heading, bullets: [], height: headingHeight };
  for (const blocks of planTextPages(bullets, width - COLUMN_BODY_INSET, height - headingHeight, COLUMN_FONT_LADDER, COLUMN_TEXT_GAP)) {
    yield { heading, bullets: blocks, height: headingHeight + blocks.reduce((sum, block) => sum + block.height + COLUMN_TEXT_GAP, 0) };
  }
}

function drawColumnText(slide: PptxGenJS.Slide, theme: DeckTheme, column: ColumnPage, x: number, y: number, width: number) {
  if (column.heading) {
    drawText(slide, theme, column.heading, x, y, width, { color: theme.accent });
    y += column.heading.height + COLUMN_TEXT_GAP;
  }
  for (const block of column.bullets) {
    slide.addShape('rect', { x, y: y + 0.09, w: 0.07, h: 0.07, fill: { color: theme.accent } });
    drawText(slide, theme, block, x + COLUMN_BODY_INSET, y, width - COLUMN_BODY_INSET);
    y += block.height + COLUMN_TEXT_GAP;
  }
}

function drawTwoColumnPages(theme: DeckTheme, input: PresentationSlideInput, pages: BodyPages) {
  const gap = 0.4;
  const width = (CONTENT_WIDTH - gap) / 2;
  const innerWidth = width - 0.52;
  const available = pages.height - 0.4;
  const left = planColumn(String(input.leftTitle ?? '').trim(), textItems(input.leftBullets), innerWidth, available);
  const right = planColumn(String(input.rightTitle ?? '').trim(), textItems(input.rightBullets), innerWidth, available);
  for (let a = left.next(), b = right.next(); !a.done || !b.done; a = left.next(), b = right.next()) {
    const { slide, top } = pages.next();
    const height = Math.max(a.value?.height ?? 0, b.value?.height ?? 0) + 0.4;
    const y = top + Math.min(0.45, (pages.height - height) / 2);
    for (const [index, column] of [a.value, b.value].entries()) {
      if (!column) continue;
      const x = MARGIN + index * (width + gap);
      slide.addShape('roundRect', {
        x, y, w: width, h: height, rectRadius: 0.06,
        fill: { color: theme.surface }, line: { color: theme.border, width: 0.75 },
      });
      drawColumnText(slide, theme, column, x + 0.26, y + 0.2, innerWidth);
    }
  }
}

function columnWidths(matrix: string[][], columnCount: number) {
  const minWidth = 0.95;
  const weights = Array.from({ length: columnCount }, (_, index) => {
    const longest = matrix.reduce((max, row) => Math.max(max, textWidthEm(row[index] || '')), 0);
    return Math.max(3, Math.min(30, longest));
  });
  const total = weights.reduce((sum, value) => sum + value, 0);
  return weights.map((weight) => minWidth + (CONTENT_WIDTH - minWidth * columnCount) * weight / total);
}

type MeasuredRow = TextBlock[];
const TABLE_ROW_PADDING = 0.08;

function tableRowHeight(row: MeasuredRow) {
  return Math.max(0.36, ...row.map((cell) => cell.height + TABLE_ROW_PADDING));
}

function drawTablePage(slide: PptxGenJS.Slide, theme: DeckTheme, header: MeasuredRow | undefined, rows: MeasuredRow[], widths: number[], top: number) {
  const measured = header ? [header, ...rows] : rows;
  slide.addTable(measured.map((row, index) => {
    const isHeader = Boolean(header && index === 0);
    const fill = isHeader ? theme.accent : index % 2 ? theme.surface : theme.surfaceAlt;
    return row.map((cell) => ({
      text: cell.lines.join('\n'),
      options: {
        bold: cell.bold, color: isHeader ? theme.onAccent : theme.body,
        fontSize: cell.fontSize, lineSpacing: cell.fontSize * LINE_HEIGHT_FACTOR,
        fill: { color: fill }, align: isHeader ? 'center' as const : 'left' as const,
        valign: 'middle' as const, margin: 0.06,
      },
    }));
  }), {
    x: MARGIN, y: top, w: CONTENT_WIDTH,
    h: measured.reduce((sum, row) => sum + tableRowHeight(row), 0),
    colW: widths, rowH: measured.map(tableRowHeight), autoPage: false,
    border: { type: 'solid', color: theme.border, pt: 0.75 }, fontFace: theme.font,
  });
}

function drawTablePages(theme: DeckTheme, input: PresentationTableInput, pages: BodyPages) {
  const headers = input.columns || [];
  const rows = input.rows || [];
  const columnCount = rows.reduce((max, row) => Math.max(max, row.length), headers.length);
  for (let start = 0; start < columnCount; start += PRESENTATION_MAX_TABLE_COLUMNS) {
    const count = Math.min(PRESENTATION_MAX_TABLE_COLUMNS, columnCount - start);
    const cells = (row: readonly (string | number | null)[]) => Array.from({ length: count }, (_, i) => String(row[start + i] ?? ''));
    const headerTexts = headers.length ? cells(headers) : undefined;
    const bodyTexts = rows.map(cells);
    const widths = columnWidths(headerTexts ? [headerTexts, ...bodyTexts] : bodyTexts, count);
    for (const [index, size] of TABLE_FONT_LADDER.entries()) {
      const measure = (row: string[], bold = false) => row.map((cell, col) => measureText(cell, widths[col] - 0.18, size, bold));
      let header = headerTexts ? measure(headerTexts, true) : undefined;
      const body = bodyTexts.map((row) => measure(row));
      let available = pages.height - (header ? tableRowHeight(header) : 0);
      const fits = body.length <= PRESENTATION_MAX_TABLE_ROWS && body.reduce((sum, row) => sum + tableRowHeight(row), 0) <= available;
      if (!fits && index < TABLE_FONT_LADDER.length - 1) continue;

      // 超高表头先在列编号下分段呈现，避免重复表头占满整个续页。
      if (header && available < (body.length ? 0.36 : 0)) {
        body.unshift(header);
        header = measure(widths.map((_, col) => `列 ${start + col + 1}`), true);
        available = pages.height - tableRowHeight(header);
      }
      const linesPerRow = Math.max(1, Math.floor((available - 0.08 - TABLE_ROW_PADDING) / lineHeightIn(size)));
      function* splitRows() {
        for (const row of body) {
          const length = Math.max(...row.map((cell) => cell.lines.length));
          for (let line = 0; line < length; line += linesPerRow) {
            yield row.map((cell) => textBlock(cell.lines.slice(line, line + linesPerRow), size, cell.bold));
          }
        }
      }
      for (const rowPage of packByHeight(splitRows(), available, tableRowHeight, PRESENTATION_MAX_TABLE_ROWS)) {
        const { slide, top } = pages.next();
        drawTablePage(slide, theme, header, rowPage, widths, top);
      }
      if (!body.length && header) {
        const { slide, top } = pages.next();
        drawTablePage(slide, theme, header, [], widths, top);
      }
      break;
    }
  }
}

type NormalizedChart = {
  type: PptxGenJS.CHART_NAME;
  categories: string[];
  series: Array<{ name: string; values: number[] }>;
};

const CHART_TYPES: Record<string, PptxGenJS.CHART_NAME> = {
  bar: 'bar', line: 'line', pie: 'pie', doughnut: 'doughnut', area: 'area',
};

/** 保留完整数据，先补齐长度；图表分组和分页由渲染阶段处理。 */
export function normalizeChartInput(raw: unknown, warnings: string[], context: string): NormalizedChart | null {
  const chart = (raw && typeof raw === 'object' ? raw : null) as PresentationChartInput | null;
  if (!chart) return null;
  const requested = String(chart.type || 'bar').trim().toLowerCase();
  const type = Object.hasOwn(CHART_TYPES, requested) ? CHART_TYPES[requested] : undefined;
  if (!type) warnings.push(`${context}不支持的图表类型「${chart.type}」，已改用柱状图`);

  const rawSeries = Array.isArray(chart.series) ? chart.series : [];
  const series = rawSeries.map((entry, index) => ({
    name: String(entry?.name ?? '').trim() || `系列 ${index + 1}`,
    values: (Array.isArray(entry?.values) ? entry.values : []).map((value) => (Number.isFinite(Number(value)) ? Number(value) : 0)),
  })).filter((entry) => entry.values.length);
  const rawCategories = Array.isArray(chart.categories) ? chart.categories : [];
  const width = series.reduce((max, entry) => Math.max(max, entry.values.length), rawCategories.length);
  if (!series.length || !width) return null;
  return {
    type: type || 'bar',
    categories: Array.from({ length: width }, (_, index) => String(rawCategories[index] ?? '').trim() || `第 ${index + 1} 项`),
    series: series.map((entry) => ({ name: entry.name, values: Array.from({ length: width }, (_, index) => entry.values[index] ?? 0) })),
  };
}

function drawChart(slide: PptxGenJS.Slide, theme: DeckTheme, chart: NormalizedChart, bodyTop: number) {
  const isPie = chart.type === 'pie' || chart.type === 'doughnut';
  slide.addChart(
    chart.type,
    chart.series.map((entry) => ({ name: entry.name, labels: chart.categories, values: entry.values })),
    {
      x: MARGIN,
      y: bodyTop,
      w: CONTENT_WIDTH,
      h: BODY_BOTTOM - bodyTop,
      chartColors: [...theme.chartPalette],
      fill: theme.surface,
      border: { pt: 1, color: theme.border },
      fontFace: theme.font,
      color: theme.body,
      showTitle: false,
      showLegend: isPie || chart.series.length > 1,
      legendPos: 'b',
      legendColor: theme.body,
      legendFontFace: theme.font,
      legendFontSize: 11,
      showValue: isPie,
      dataLabelColor: theme.title,
      dataLabelFontFace: theme.font,
      dataLabelFontSize: 11,
      catAxisLabelColor: theme.body,
      catAxisLabelFontFace: theme.font,
      catAxisLabelFontSize: 11,
      valAxisLabelColor: theme.body,
      valAxisLabelFontFace: theme.font,
      valAxisLabelFontSize: 11,
      valGridLine: { color: theme.border, size: 0.5 },
      catGridLine: { style: 'none' },
      barGapWidthPct: 40,
    },
  );
}

function drawChartPages(theme: DeckTheme, chart: NormalizedChart, pages: BodyPages) {
  const isPie = chart.type === 'pie' || chart.type === 'doughnut';
  const seriesPerPage = isPie ? 1 : PRESENTATION_MAX_CHART_SERIES;
  for (const series of chunks(chart.series, seriesPerPage)) {
    // 拆分同一饼图的类别会改变分母，完整的一组始终画在同一张图里。
    const categoryCount = isPie ? chart.categories.length : PRESENTATION_MAX_CHART_CATEGORIES;
    let offset = 0;
    for (const categories of chunks(chart.categories, categoryCount)) {
      const entries = series.map(({ name, values }) => ({ name, values: values.slice(offset, offset + categories.length) }));
      const categoryWidth = isPie ? 18 : Math.max(4, 64 / categories.length);
      const numberCategories = categories.some((name) => textWidthEm(name) > categoryWidth) || (isPie && categories.length > 10);
      const numberSeries = entries.some(({ name }) => textWidthEm(name) > 24);
      const categoryNumbers = categories.map((_, i) => String(offset + i + 1));
      const plotted = entries.map((entry, i) => numberSeries ? { ...entry, name: `系列 ${i + 1}` } : entry);
      const { slide, top } = pages.next();
      let chartTop = top;
      if (isPie) {
        const heading = measureText(plotted[0].name, CONTENT_WIDTH, 14, true);
        drawText(slide, theme, heading, MARGIN, top, CONTENT_WIDTH, { color: theme.accent });
        chartTop += heading.height + 0.14;
      }
      drawChart(slide, theme, { type: chart.type, categories: numberCategories ? categoryNumbers : categories, series: plotted }, chartTop);
      if (numberCategories || numberSeries) {
        drawTablePages(theme, {
          columns: ['类别', ...entries.map(({ name }, i) => numberSeries ? `${plotted[i].name} · ${name}` : name)],
          rows: categories.map((category, i) => [numberCategories ? `${categoryNumbers[i]} · ${category}` : category, ...entries.map(({ values }) => values[i])]),
        }, pages);
      }
      offset += categories.length;
    }
  }
}

/** 等比缩放到正文区居中，最多放大 2 倍。 */
function drawPicture(slide: PptxGenJS.Slide, image: ArtifactImage, x: number, y: number, w: number, h: number) {
  const naturalWidth = image.width / IMAGE_DPI;
  const naturalHeight = image.height / IMAGE_DPI;
  const scale = Math.min(w / naturalWidth, h / naturalHeight, IMAGE_MAX_UPSCALE);
  const width = naturalWidth * scale;
  const height = naturalHeight * scale;
  slide.addImage({
    data: `${IMAGE_MIME[image.type]};base64,${image.data.toString('base64')}`,
    x: x + (w - width) / 2, y: y + (h - height) / 2, w: width, h: height,
  });
}

function drawImagePages(theme: DeckTheme, image: ArtifactImage | undefined, caption: string, pages: BodyPages) {
  const { slide, top } = pages.next();
  const block = caption ? measureText(caption, CONTENT_WIDTH, 12) : undefined;
  const [first, ...rest] = block ? splitText(block, pages.height - 1.9) : [];
  const imageHeight = pages.height - (first ? first.height + 0.15 : 0);
  if (image) drawPicture(slide, image, MARGIN, top, CONTENT_WIDTH, imageHeight);
  else drawText(slide, theme, measureText('（图片不可用）', CONTENT_WIDTH, 14), MARGIN, top + 0.35, CONTENT_WIDTH, { align: 'center' });
  if (first) drawText(slide, theme, first, MARGIN, BODY_BOTTOM - first.height, CONTENT_WIDTH, { align: 'center' });
  for (const part of rest) {
    const page = pages.next();
    drawText(page.slide, theme, part, MARGIN, page.top, CONTENT_WIDTH);
  }
}

function drawImageContentPages(theme: DeckTheme, image: ArtifactImage | undefined, caption: string, lead: string, items: string[], pages: BodyPages) {
  const mediaWidth = CONTENT_WIDTH * 0.4;
  const textWidth = CONTENT_WIDTH - mediaWidth - 0.38;
  const inset = 0.14;
  const { slide, top } = pages.next();
  slide.addShape('roundRect', {
    x: MARGIN, y: top, w: mediaWidth, h: pages.height, rectRadius: 0.06,
    fill: { color: theme.surfaceAlt }, line: { color: theme.border, width: 0.75 },
  });
  const innerWidth = mediaWidth - 2 * inset;
  const captionBlock = caption ? measureText(caption, innerWidth, 12) : undefined;
  const shownCaption = captionBlock && captionBlock.height <= pages.height - 2 ? captionBlock : undefined;
  const mediaHeight = pages.height - 2 * inset - (shownCaption ? shownCaption.height + 0.15 : 0);
  if (image) drawPicture(slide, image, MARGIN + inset, top + inset, innerWidth, mediaHeight);
  else drawText(slide, theme, measureText('图片不可用', innerWidth, 12), MARGIN + inset, top + mediaHeight / 2, innerWidth, { align: 'center' });
  if (shownCaption) drawText(slide, theme, shownCaption, MARGIN + inset, BODY_BOTTOM - inset - shownCaption.height, innerWidth, { align: 'center' });

  let first = true;
  for (const column of planColumn(lead, items, textWidth, pages.height - 0.4)) {
    const page = first ? { slide, top } : pages.next();
    drawColumnText(page.slide, theme, column, first ? MARGIN + CONTENT_WIDTH - textWidth : MARGIN, page.top + 0.2, first ? textWidth : CONTENT_WIDTH);
    first = false;
  }
  if (caption && !shownCaption) drawBulletPages(theme, [caption], pages);
}

/** Markdown 简写：`#` 作为标题页，`##` 作为内容页，列表项作为要点。 */
export function markdownToSlides(markdown: string): PresentationSlideInput[] {
  const slides: PresentationSlideInput[] = [];
  let current: PresentationSlideInput | null = null;
  for (const rawLine of String(markdown || '').replace(/\r\n/g, '\n').split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      const level = heading[1].length;
      if (level === 1) {
        current = { layout: 'title', title: heading[2].trim() };
      } else if (level === 2 || level === 3) {
        current = { layout: 'bullets', title: heading[2].trim(), bullets: [] };
      } else if (current) {
        if (current.layout === 'title') current.subtitle = [current.subtitle, heading[2].trim()].filter(Boolean).join('\n');
        else current.bullets = [...(current.bullets || []), heading[2].trim()];
        continue;
      } else {
        current = { layout: 'bullets', title: heading[2].trim(), bullets: [] };
      }
      slides.push(current);
      continue;
    }
    if (/^[-*+]\s+/.test(line) || /^\d+[.)]\s+/.test(line)) {
      const text = line.replace(/^[-*+]\s+/, '').replace(/^\d+[.)]\s+/, '');
      if (!current) {
        current = { layout: 'bullets', title: '', bullets: [] };
        slides.push(current);
      }
      if (current.layout === 'title') current.subtitle = [current.subtitle, text].filter(Boolean).join('\n');
      else current.bullets = [...(current.bullets || []), text];
      continue;
    }
    if (!current) {
      current = { layout: 'title', title: line };
      slides.push(current);
      continue;
    }
    if (current.layout === 'title') current.subtitle = [current.subtitle, line].filter(Boolean).join('\n');
    else current.bullets = [...(current.bullets || []), line];
  }
  return slides;
}

function drawCoverPages(theme: DeckTheme, title: string, subtitle: string, cover: boolean, addPage: (footer?: boolean) => PptxGenJS.Slide) {
  const width = CONTENT_WIDTH - 1.4;
  const minY = cover ? 1.7 : 1.25;
  const available = BODY_BOTTOM - minY;
  const gap = 0.24;
  const heading = fitText(title, width, cover ? [40, 36, 32, 28, 26] : [32, 28, 26], 1.4, true);
  const lead = subtitle ? measureText(subtitle, width, cover ? 18 : 16) : undefined;
  const blocks = (lead ? [heading, lead] : [heading]).flatMap((block) => splitText(block, available - gap));
  const accentWidth = cover ? 1.6 : 1.2;
  for (const page of packByHeight(blocks, available, (block) => block.height + gap)) {
    const slide = addPage(!cover);
    if (cover) {
      slide.addShape('rect', { x: MARGIN, y: 0.62, w: 0.09, h: 0.34, fill: { color: theme.accent } });
      slide.addText('SANMAO.AI', { objectName: 'SANMAO_BRAND', x: MARGIN + 0.22, y: 0.62, w: 4, h: 0.34, fontSize: 13, bold: true, color: theme.accent, fontFace: theme.font, charSpacing: 1.5 });
    }
    const height = page.reduce((sum, block) => sum + block.height + gap, 0);
    let y = minY + (available - height) / 2;
    slide.addShape('rect', { x: (SLIDE_WIDTH - accentWidth) / 2, y: y - 0.34, w: accentWidth, h: 0.06, fill: { color: theme.accent } });
    for (const block of page) {
      drawText(slide, theme, block, (SLIDE_WIDTH - width) / 2, y, width, { align: 'center', color: block.bold ? theme.title : theme.body });
      y += block.height + gap;
    }
  }
}

function repairChartXml(xml: string) {
  const axisBlocks = [...xml.matchAll(/<c:(?:catAx|valAx|dateAx|serAx)\b[\s\S]*?<\/c:(?:catAx|valAx|dateAx|serAx)>/g)].map((match) => match[0]);
  const axisIds = new Set(axisBlocks.flatMap((block) => {
    const id = /<c:axId\b[^>]*\bval="(\d+)"/.exec(block)?.[1];
    return id ? [id] : [];
  }));

  return xml
    .replace(/<c:(barChart|lineChart|areaChart|scatterChart|radarChart)\b[\s\S]*?<\/c:\1>/g, (chart) => (
      chart.replace(/<c:axId\b[^>]*\bval="(\d+)"[^>]*\/>/g, (tag, id: string) => axisIds.has(id) ? tag : '')
    ))
    .replace(/<c:ser\b[\s\S]*?<\/c:ser>/g, (series) => {
      const dataPoints = [...series.matchAll(/<c:dPt\b[\s\S]*?<\/c:dPt>/g)].map((match) => match[0]);
      if (!dataPoints.length) return series;
      const withoutPoints = series.replace(/<c:dPt\b[\s\S]*?<\/c:dPt>/g, '');
      const marker = withoutPoints.indexOf('<c:dLbls');
      const fallback = withoutPoints.indexOf('<c:cat>');
      const index = marker >= 0 ? marker : fallback;
      if (index < 0) return series;
      return `${withoutPoints.slice(0, index)}${dataPoints.join('')}${withoutPoints.slice(index)}`;
    });
}

/** PptxGenJS emits stale package references and schema-order quirks; normalize its generated parts before delivery. */
function repairPresentationPackage(buffer: Buffer) {
  const entries = unzipSync(new Uint8Array(buffer));
  const contentTypes = entries['[Content_Types].xml'];
  if (contentTypes) {
    let xml = strFromU8(contentTypes).replace(
      /<Override\b[^>]*\bPartName="\/ppt\/slideMasters\/slideMaster(\d+)\.xml"[^>]*\/>/g,
      (override, number: string) => entries[`ppt/slideMasters/slideMaster${number}.xml`] ? override : '',
    );
    // Once notesMasterIdLst is in schema order, desktop PowerPoint loads the notes master
    // eagerly. A theme part shared with the slide master makes it reject the entire deck.
    const notesRelsPart = 'ppt/notesMasters/_rels/notesMaster1.xml.rels';
    const notesRels = entries[notesRelsPart] ? strFromU8(entries[notesRelsPart]) : '';
    const slideTheme = entries['ppt/theme/theme1.xml'];
    if (slideTheme && notesRels.includes('Target="../theme/theme1.xml"')) {
      let number = 2;
      while (entries[`ppt/theme/theme${number}.xml`]) number += 1;
      const themeName = `theme${number}.xml`;
      entries[`ppt/theme/${themeName}`] = slideTheme;
      entries[notesRelsPart] = strToU8(notesRels.replace('Target="../theme/theme1.xml"', `Target="../theme/${themeName}"`));
      xml = xml.replace('</Types>', `<Override PartName="/ppt/theme/${themeName}" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/></Types>`);
    }
    entries['[Content_Types].xml'] = strToU8(xml);
  }

  const presentation = entries['ppt/presentation.xml'];
  if (presentation) {
    let xml = strFromU8(presentation);
    const notes = /<p:notesMasterIdLst\b[^>]*>[\s\S]*?<\/p:notesMasterIdLst>/.exec(xml)?.[0];
    if (notes) {
      xml = xml.replace(notes, '');
      const slideListIndex = xml.indexOf('<p:sldIdLst');
      if (slideListIndex >= 0) xml = `${xml.slice(0, slideListIndex)}${notes}${xml.slice(slideListIndex)}`;
    }
    entries['ppt/presentation.xml'] = strToU8(xml);
  }

  for (const name of Object.keys(entries).filter((part) => /^ppt\/charts\/chart\d+\.xml$/.test(part))) {
    entries[name] = strToU8(repairChartXml(strFromU8(entries[name])));
  }
  return Buffer.from(zipSync(entries, { level: 6 }));
}

export async function buildPresentation(input: PresentationInput, options: ArtifactGenerateOptions = {}): Promise<ArtifactBuild> {
  const warnings: string[] = [];
  const theme = themeFor(input.theme);
  const slides = [...(Array.isArray(input.slides) ? input.slides : [])];
  if (typeof input.markdown === 'string' && input.markdown.trim()) slides.push(...markdownToSlides(input.markdown));
  if (!slides.length && (input.title?.trim() || input.subtitle?.trim())) {
    slides.push({ layout: 'title', title: input.title, subtitle: input.subtitle });
  }
  if (!slides.length) throw new Error('PPT 内容为空：请在 slides 或 markdown 里提供页面内容');

  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.author = 'SANMAO.AI';
  pptx.company = 'SANMAO.AI';
  if (input.title?.trim()) pptx.title = input.title.trim();

  const rendered: Array<{ slide: PptxGenJS.Slide; footer: boolean }> = [];
  function addPage(footer = true) {
    if (rendered.length >= PRESENTATION_MAX_SLIDES) {
      throw new Error(`PPT 内容超过 ${PRESENTATION_MAX_SLIDES} 页上限，请拆分后重新生成`);
    }
    const slide = pptx.addSlide();
    slide.background = { color: theme.background };
    rendered.push({ slide, footer });
    return slide;
  }

  for (const [index, slideInput] of slides.entries()) {
    const layout = slideInput.layout || 'bullets';
    const context = `第 ${index + 1} 页：`;
    const start = rendered.length;
    const title = String(slideInput.title || (layout === 'title' ? input.title : '') || '').trim();
    const subtitle = String(slideInput.subtitle || (layout === 'title' ? input.subtitle : '') || '').trim();
    const items = textItems(slideInput.bullets);
    if (layout === 'title' || layout === 'section') {
      drawCoverPages(theme, title, [subtitle, ...items].filter(Boolean).join('\n'), layout === 'title', addPage);
    } else {
      const imageLayout = layout === 'image' || layout === 'image-content';
      const lead = imageLayout ? '' : subtitle;
      let header = headerMetrics(title, lead);
      let continuation = headerMetrics(`${title || '内容'}（续）`);
      if (BODY_BOTTOM - Math.max(header.top, continuation.top) < 3.2) {
        drawCoverPages(theme, title, lead, false, addPage);
        header = headerMetrics('正文');
        continuation = headerMetrics('正文（续）');
      }
      let pageIndex = 0;
      const pages: BodyPages = {
        height: BODY_BOTTOM - Math.max(header.top, continuation.top),
        next() {
          const metrics = pageIndex++ === 0 ? header : continuation;
          const slide = addPage();
          drawHeader(slide, theme, metrics);
          return { slide, top: metrics.top };
        },
      };
      if (layout === 'table') {
        drawTablePages(theme, { columns: slideInput.columns, rows: slideInput.rows || [] }, pages);
      } else if (layout === 'chart') {
        const chart = normalizeChartInput(slideInput.chart, warnings, context);
        if (chart) drawChartPages(theme, chart, pages);
        else {
          warnings.push(`${context}图表缺少有效数据，已跳过绘图`);
          drawBulletPages(theme, ['（图表数据为空）'], pages);
        }
      } else if (imageLayout) {
        const [image] = await loadArtifactImages(slideInput.image ? [slideInput.image] : [], { warnings, context, roots: options.imageRoots });
        const caption = String(slideInput.image?.caption ?? '').trim();
        if (!image) warnings.push(`${context}没有可用的插图，已跳过绘图`);
        if (layout === 'image-content') {
          if (!items.length && !subtitle) warnings.push(`${context}图文页没有正文要点`);
          drawImageContentPages(theme, image, caption === subtitle ? '' : caption, subtitle, items, pages);
        } else {
          drawImagePages(theme, image, Array.from(new Set([subtitle, caption])).filter(Boolean).join('\n'), pages);
        }
      } else if (layout === 'metrics') {
        drawMetricPages(theme, slideInput.metrics || [], pages, warnings, context);
      } else if (layout === 'two-column') {
        drawTwoColumnPages(theme, slideInput, pages);
      }
      // Layout-specific content and generic bullet notes can coexist. Only image-content
      // already rendered these inside its text column.
      if (layout !== 'image-content') drawBulletPages(theme, items, pages);
      if (!pageIndex) pages.next();
    }
    if (slideInput.notes?.trim()) rendered[start].slide.addNotes(slideInput.notes);
  }
  for (const [index, page] of rendered.entries()) {
    if (page.footer) addFooter(page.slide, theme, index + 1, rendered.length);
  }

  const output = await pptx.write({ outputType: 'nodebuffer' });
  const rawBuffer = Buffer.isBuffer(output) ? output : Buffer.from(output as ArrayBuffer);
  const buffer = repairPresentationPackage(rawBuffer);
  assertArchiveParts(buffer, ['ppt/presentation.xml', 'ppt/slides/slide1.xml'], 'PPT 演示文稿');
  return { buffer, warnings };
}

export function resolvePresentationFileName(rawName: unknown) {
  const base = typeof rawName === 'string' && rawName.trim() ? rawName.trim() : 'SANMAO-演示文稿.pptx';
  return forceArtifactExtension(base, '.pptx');
}
