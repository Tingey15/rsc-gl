import type { GpuDevice } from '@rsc-gl/gpu';
import { buildScene } from '../chart/scene';
import { drawAxes } from '../components/axes';
import { legendBelow } from '../components/legend';
import { getFormatter } from '../format/format';
import { isOrdinal } from '../scales/scales';
import type { LayoutContext, LegendEntry, SeriesDefinition } from '../series/types';
import { getTheme } from '../theme/theme';
import { legendPatterns, patternMarkup, withPatterns } from '../marks/pattern';
import type { ChartOptions, LegendOptions, TitleOptions } from '../types';
import { xml } from './svg';
import { SvgContext } from './svg-context';
import { estimateTextWidth } from './text-metrics';

/** Escapes any value for an attribute or text: theme and option values may be strings from outside. */
const attr = (v: unknown) => xml(String(v));

export interface RenderToSvgConfig {
  series: SeriesDefinition<any>[];
  width: number;
  height: number;
}

/**
 * Renders a chart to an SVG string without a DOM or GPU (server-side
 * rendering, emails, static exports). Uses the same normalization, layout and
 * series renderers as the GPU path, so output matches the interactive chart.
 * The root element carries `data-rgl-ssr` so `hydrateChart` can take it over.
 */
export function renderToSVGString(options: ChartOptions, config: RenderToSvgConfig): string {
  const W = config.width;
  const H = config.height;
  const theme = withPatterns(getTheme(options.colorScheme ?? 'light', options.theme), options.patterns);
  const formatter = getFormatter(options.locale);
  const defs = new Map(config.series.map((d) => [d.type, d]));
  const hidden = new Set(options.hiddenSeries ?? options.defaultHiddenSeries ?? []);
  const fs = theme.fontSize;
  const tfs = theme.titleFontSize;
  const measure = (t: string) => estimateTextWidth(t, fs);
  const font = `font-family="${attr(theme.fontFamily)}"`;

  // The browser lays a chart out as a CSS grid (see components/styles.ts): title row, then the plot and the
  // legend (above, below or beside it). The same box sizes are computed here so the server SVG lines up
  // with the interactive chart that takes it over.
  const title: TitleOptions | undefined = typeof options.title === 'string' ? { text: options.title } : options.title;
  const titleLine = tfs * 1.25;
  const subLine = fs * 1.25;
  const titleH = title ? 2 + titleLine + (title.subtitle ? 2 + subLine : 0) + 6 : 0;

  // Legend entries depend on the data; build the scene once to know them.
  const probe = buildScene({ options, defs, width: W, height: H, theme, formatter, measure, hidden });
  const lo: LegendOptions = typeof options.legend === 'object' ? options.legend : {};
  const showLegend = options.legend !== false && options.legend !== undefined && probe.legend.length > 0;
  const side = lo.position === 'left' || lo.position === 'right';
  const pos = side && legendBelow(options.legend, W) ? 'bottom' : (lo.position ?? 'bottom');
  const vertical = pos === 'left' || pos === 'right';
  const entries = legendPatterns(
    probe.legend.filter((e) => !lo.hiddenEntries?.includes(e.id)),
    probe.all,
    theme,
  );
  const labelOf = (e: LegendEntry) => lo.labels?.[e.id] ?? e.label;
  const swatchW = (e: LegendEntry) => (e.shape === 'line' ? 18 : e.shape === 'circle' ? 10 : e.shape === 'gradient' ? 120 : 12);
  const itemH = Math.max(12, fs * 1.2) + 4;
  const itemW = (e: LegendEntry) => 8 + swatchW(e) + 6 + measure(labelOf(e));
  const legendTitleW = lo.title ? estimateTextWidth(lo.title, fs, true) + 4 : 0;
  // Flow the items like the flex container: rows that wrap (gap 4px x 14px) inside 8px side padding.
  const placed: { e: LegendEntry; x: number; y: number }[] = [];
  let legendW = 0;
  let legendH = 0;
  if (showLegend) {
    if (vertical) {
      let y = 6 + (lo.title ? itemH + 4 : 0);
      for (const e of entries) {
        placed.push({ e, x: 8, y });
        y += itemH + 4;
        legendW = Math.max(legendW, itemW(e));
      }
      legendW = Math.max(legendW, legendTitleW) + 16;
      legendH = y - 4 + 6;
    } else {
      let x = 8 + (legendTitleW ? legendTitleW + 14 : 0);
      let y = 6;
      for (const e of entries) {
        const w = itemW(e);
        if (x + w > W - 8 && x > 8) {
          x = 8;
          y += itemH + 4;
        }
        placed.push({ e, x, y });
        x += w + 14;
      }
      legendH = y + itemH + 6;
      // `align` centers or right-aligns each row.
      if (lo.align === 'middle' || lo.align === 'end') {
        for (const rowY of new Set(placed.map((p) => p.y))) {
          const row = placed.filter((p) => p.y === rowY);
          const last = row[row.length - 1];
          const used = last.x + itemW(last.e) - row[0].x;
          const shift = (lo.align === 'middle' ? (W - 16 - used) / 2 : W - 16 - used) + 8 - row[0].x;
          for (const p of row) p.x += shift;
        }
      }
    }
  }

  const plotBox = {
    x: pos === 'left' && showLegend ? legendW : 0,
    y: titleH + (pos === 'top' && showLegend ? legendH : 0),
    width: W - (vertical && showLegend ? legendW : 0),
    height: H - titleH - (!vertical && showLegend ? legendH : 0),
  };
  const legendBox = {
    x: pos === 'right' ? plotBox.width : 0,
    y: pos === 'top' ? titleH : pos === 'bottom' ? plotBox.y + plotBox.height : titleH,
  };

  const scene = buildScene({ options, defs, width: plotBox.width, height: plotBox.height, theme, formatter, measure, hidden });
  const { byType, cartesian: cart, plot } = scene;
  const ctx: LayoutContext = {
    now: 0,
    transition: { duration: 0, easing: 'linear', stagger: 0 },
    firstRender: false,
    enterAnimation: false,
    headless: true,
    theme,
    scheme: theme.scheme,
    formatter,
    plot,
    width: plotBox.width,
    height: plotBox.height,
    dpr: 1,
    xAxis: (id) => cart?.xAxes.find((a) => a.id === (id ?? 'x')) ?? cart?.xAxes[0],
    yAxis: (id) => cart?.yAxes.find((a) => a.id === (id ?? 'y')) ?? cart?.yAxes[0],
  };
  // Marks only touch the GPU when drawing, so a stub device is enough to lay them out.
  const device = {} as GpuDevice;
  const body: string[] = [];
  if (cart) {
    const g = options.grid;
    const horizontal = g ? !!g.horizontal : true;
    const ya = cart.yAxes[0];
    if (horizontal && ya)
      for (const t of ya.ticks) {
        const zero = !isOrdinal(ya.scaleType) && Number(t.value) === 0;
        body.push(`<line x1="${attr(plot.x)}" x2="${attr(plot.x + plot.width)}" y1="${attr(t.pos.toFixed(1))}" y2="${attr(t.pos.toFixed(1))}" stroke="${attr(zero ? theme.axisColor : theme.gridColor)}"/>`);
      }
  }
  const text = new SvgContext(null);
  const g = text as unknown as CanvasRenderingContext2D;
  for (const [type, list] of byType) {
    const r = defs.get(type)!.createRenderer(device);
    r.layout(list, ctx);
    body.push(r.toSvg?.(0) ?? '');
    r.drawOverlay?.(g, ctx, 1e9);
  }
  if (cart) drawAxes(g, cart, theme);
  const parts: string[] = [];
  const bg = options.backgroundColor && options.backgroundColor !== 'transparent' ? options.backgroundColor : theme.scheme === 'dark' ? '#1b1b1f' : '#ffffff';
  parts.push(`<rect width="${attr(W)}" height="${attr(H)}" fill="${attr(bg)}"/>`);
  if (title) {
    const anchor = title.align === 'middle' ? 'middle' : title.align === 'end' ? 'end' : 'start';
    const tx = anchor === 'middle' ? W / 2 : anchor === 'end' ? W - 8 : 8;
    const weight = title.fontWeight !== undefined ? String(title.fontWeight) : '700';
    parts.push(`<text x="${attr(tx)}" y="${attr(2 + titleLine / 2)}" text-anchor="${anchor}" dominant-baseline="central" ${font} font-size="${attr(tfs)}" font-weight="${attr(weight)}" fill="${attr(theme.textColor)}">${attr(title.text)}</text>`);
    if (title.subtitle)
      parts.push(`<text x="${attr(tx)}" y="${attr(2 + titleLine + 2 + subLine / 2)}" text-anchor="${anchor}" dominant-baseline="central" ${font} font-size="${attr(fs)}" fill="${attr(theme.mutedTextColor)}">${attr(title.subtitle)}</text>`);
  }
  parts.push(`<g transform="translate(${attr(plotBox.x)},${attr(plotBox.y)})">${body.join('')}${text}</g>`);
  if (showLegend) {
    const items: string[] = [];
    if (lo.title) {
      const ty = vertical ? 6 + itemH / 2 : 6 + itemH / 2;
      items.push(`<text x="8" y="${attr(ty)}" dominant-baseline="central" ${font} font-size="${attr(fs)}" font-weight="600" fill="${attr(theme.textColor)}">${attr(lo.title)}</text>`);
    }
    for (const { e, x, y } of placed) {
      const sw = swatchW(e);
      const cy = y + itemH / 2;
      const sx = x + 4;
      // Hidden entries: the swatch fades, the label turns the disabled colour with a strike-through (as in the browser).
      const off = hidden.has(e.id);
      const op = off ? ' opacity="0.38"' : '';
      const c = attr(e.color);
      const pat = e.pattern;
      const shape = pat
        ? // Patterned swatch, anchored at its corner like the browser legend's.
          `<defs>${patternMarkup(pat)}</defs><g transform="translate(${attr(sx)},${attr(cy - (e.shape === 'circle' ? 5 : 6))})">${e.shape === 'circle' ? `<circle cx="5" cy="5" r="5" fill="url(#${pat.id})"/>` : `<rect width="12" height="12" rx="3" fill="url(#${pat.id})"/>`}</g>`
        : e.shape === 'line'
          ? `<line x1="${attr(sx + 1)}" y1="${attr(cy)}" x2="${attr(sx + 17)}" y2="${attr(cy)}" stroke="${c}" stroke-width="2.5" stroke-linecap="round"${e.dash?.length ? ` stroke-dasharray="${attr(e.dash.join(' '))}"` : ''}/>`
          : e.shape === 'circle'
            ? `<circle cx="${attr(sx + 5)}" cy="${attr(cy)}" r="5" fill="${c}"/>`
            : e.shape === 'gradient'
              ? `<rect x="${attr(sx)}" y="${attr(cy - 5)}" width="120" height="10" rx="5" fill="${attr((e.gradient ?? [e.color])[0])}"/>`
              : `<rect x="${attr(sx)}" y="${attr(cy - 6)}" width="12" height="12" rx="3" fill="${c}"${e.shape === 'area' ? ' fill-opacity=".55"' : ''}/>`;
      const labelFill = off ? (theme.disabledTextColor ?? theme.mutedTextColor) : theme.textColor;
      items.push(`<g data-hidden="${off}"><g${op}>${shape}</g><text x="${attr(sx + sw + 6)}" y="${attr(cy)}" dominant-baseline="central" ${font} font-size="${attr(fs)}" fill="${attr(labelFill)}"${off ? ' text-decoration="line-through"' : ''}>${attr(labelOf(e))}</text></g>`);
    }
    parts.push(`<g transform="translate(${attr(legendBox.x)},${attr(legendBox.y)})">${items.join('')}</g>`);
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" data-rgl-ssr="" width="${attr(W)}" height="${attr(H)}" viewBox="0 0 ${attr(W)} ${attr(H)}">${parts.join('')}</svg>`;
}
