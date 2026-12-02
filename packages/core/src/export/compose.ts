/**
 * Dashboard export: composes several charts (and the HTML text and boxes around
 * them) into one SVG document at their on-screen positions, then optionally
 * rasterises it at any scale. Charts export as vectors through `toSVG()`; a chart
 * without vector support (3D) falls back to `toCanvas({ pixelRatio })` and is
 * embedded as an image.
 */
import { Chart } from '../chart/chart';
import { xml } from '../svg/svg';

/** Anything that can export itself: 2D charts (vector and raster), 3D charts (raster). */
export interface ExportableChart {
  toSVG?(options?: { background?: boolean }): string;
  toCanvas?(options?: { pixelRatio?: number; background?: boolean }): Promise<HTMLCanvasElement>;
}

/** A piece of the page to export, measured from its on-screen box. */
export type ExportNode =
  /** A chart. `chart` defaults to the 2D chart rendered in `element`. `vector: false` forces the raster path. */
  | {
      kind: 'chart';
      element: Element;
      chart?: ExportableChart | null;
      label?: string;
      vector?: boolean;
    }
  /** Text (titles, KPI values), written as SVG text with the element's computed font and colour. Wrapped lines are kept. */
  | { kind: 'text'; element: Element }
  /** A card or tile: background colour, border and corner radius. */
  | { kind: 'box'; element: Element };

/** A measured item in CSS pixels, relative to the document's top-left corner. */
export type ComposedItem =
  | {
      kind: 'svg';
      id: string;
      label?: string;
      x: number;
      y: number;
      width: number;
      height: number;
      svg: string;
    }
  | {
      kind: 'image';
      id: string;
      label?: string;
      x: number;
      y: number;
      width: number;
      height: number;
      href: string;
    }
  | {
      kind: 'text';
      x: number;
      y: number;
      text: string;
      fontFamily: string;
      fontSize: number;
      fontWeight?: string;
      fontStyle?: string;
      fill: string;
      letterSpacing?: number;
      /** CSS `font-variant-numeric` (e.g. `tabular-nums` for KPI figures). */
      numeric?: string;
    }
  | {
      kind: 'rect';
      x: number;
      y: number;
      width: number;
      height: number;
      rx?: number;
      fill?: string;
      stroke?: string;
      strokeWidth?: number;
    };

/** A font embedded in the document as a data URL. */
export interface EmbeddedFont {
  family: string;
  /** `data:font/woff2;base64,...` (or any URL, but only data URLs travel with the file). */
  src: string;
  format?: string;
  weight?: string;
  style?: string;
  unicodeRange?: string;
}

export interface SvgDocumentSpec {
  width: number;
  height: number;
  background?: string;
  title?: string;
  fonts?: EmbeddedFont[];
  items: ComposedItem[];
}

/** A font to fetch and embed at export time. */
export interface FontSource {
  /** One or more family names the font answers to (e.g. `['Inter', 'Inter Variable']`). */
  family: string | string[];
  url: string;
  format?: string;
  weight?: string;
  style?: string;
  unicodeRange?: string;
}

export interface ExportProgress {
  done: number;
  total: number;
  label: string;
}

export interface ExportSvgOptions {
  /** The element whose box becomes the document (origin and size). */
  root: Element;
  /** Fonts to embed as base64 `@font-face` rules, so text matches on any machine. */
  fonts?: (FontSource | EmbeddedFont)[];
  /** Document background. Defaults to the root's effective background colour. */
  background?: string;
  title?: string;
  /** Pixel ratio for charts that fall back to raster. Default 2. */
  rasterPixelRatio?: number;
  onProgress?: (p: ExportProgress) => void;
}

export interface ExportSvgResult {
  svg: string;
  width: number;
  height: number;
  /** Labels of the charts exported as vectors. */
  vector: string[];
  /** Labels of the charts that fell back to raster images. */
  raster: string[];
  /** Vertical extents (CSS px) that must not be split across printed pages: charts, cards, lines of text. */
  blocks: PageBlock[];
}

/** A vertical extent of an exported document that a page break should not cut through. */
export interface PageBlock {
  y: number;
  height: number;
  /** Charts and text always stay whole; a box (card, frame) only when it fits on a page. Default 'chart'. */
  kind?: 'chart' | 'text' | 'box';
}

export interface RasterizeOptions {
  /** Size of the SVG in CSS pixels. */
  width: number;
  height: number;
  /** Output scale (2 = twice the CSS size). Reduced if the canvas would exceed the browser's limits. */
  scale?: number;
  type?: 'image/png' | 'image/jpeg' | 'image/webp';
  quality?: number;
  /** Largest canvas side and area; defaults are safe in current browsers. */
  maxSide?: number;
  maxArea?: number;
}

export interface RasterizeResult {
  blob: Blob;
  width: number;
  height: number;
  /** The scale actually used (lower than requested when capped). */
  scale: number;
}

const MAX_SIDE = 16384;
const MAX_AREA = 16384 * 16384;

const num = (v: number) => (Math.round(v * 100) / 100).toString();

/* ------------------------------------------------------------------ colors */

/** Splits a CSS colour into an SVG-friendly colour and opacity (vector editors often reject rgba()). */
export function svgPaint(css: string): { color: string; opacity: number } | null {
  const s = css.trim();
  if (!s || s === 'transparent' || s === 'none') return null;
  const hex2 = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, '0');
  let m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/i.exec(s);
  if (m) {
    const a = m[4] === undefined ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    if (a <= 0) return null;
    return { color: `#${hex2(+m[1])}${hex2(+m[2])}${hex2(+m[3])}`, opacity: a };
  }
  m = /^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+%?))?\s*\)$/i.exec(s);
  if (m) {
    const a = m[4] === undefined ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    if (a <= 0) return null;
    return {
      color: `#${hex2(+m[1] * 255)}${hex2(+m[2] * 255)}${hex2(+m[3] * 255)}`,
      opacity: a,
    };
  }
  return { color: s, opacity: 1 };
}

function paintAttr(attr: 'fill' | 'stroke', css: string | undefined): string {
  const p = css ? svgPaint(css) : null;
  if (!p) return ` ${attr}="none"`;
  return ` ${attr}="${xml(p.color)}"${p.opacity < 1 ? ` ${attr}-opacity="${num(p.opacity)}"` : ''}`;
}

/* ------------------------------------------------------------------ document */

/** The inner markup of an SVG document (drops the outer `<svg>` element and any XML prolog). */
export function svgInner(svg: string): string {
  const s = svg.replace(/^\s*<\?xml[^>]*>\s*/, '');
  const open = /^\s*<svg\b[^>]*>/.exec(s);
  if (!open) return s;
  const end = s.lastIndexOf('</svg>');
  return s.slice(open[0].length, end < 0 ? undefined : end);
}

function fontFace(f: EmbeddedFont): string {
  const format = f.format ?? (/woff2/.test(f.src) ? 'woff2' : /woff/.test(f.src) ? 'woff' : 'truetype');
  return `@font-face{font-family:'${f.family.replace(/'/g, '')}';src:url(${f.src}) format('${format}');font-weight:${f.weight ?? '100 900'};font-style:${f.style ?? 'normal'};${f.unicodeRange ? `unicode-range:${f.unicodeRange};` : ''}}`;
}

/** Writes measured items into one standalone SVG document (pure; no DOM needed). */
export function buildSvgDocument(spec: SvgDocumentSpec): string {
  const W = Math.max(1, Math.round(spec.width));
  const H = Math.max(1, Math.round(spec.height));
  const out: string[] = [];
  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"${spec.title ? ` role="img" aria-label="${xml(spec.title)}"` : ''}>`,
  );
  if (spec.title) out.push(`<title>${xml(spec.title)}</title>`);
  if (spec.fonts?.length) out.push(`<defs><style type="text/css"><![CDATA[${spec.fonts.map(fontFace).join('')}]]></style></defs>`);
  if (spec.background) out.push(`<rect width="${W}" height="${H}"${paintAttr('fill', spec.background)}/>`);
  for (const it of spec.items) {
    switch (it.kind) {
      case 'rect':
        out.push(
          `<rect x="${num(it.x)}" y="${num(it.y)}" width="${num(it.width)}" height="${num(it.height)}"${it.rx ? ` rx="${num(it.rx)}"` : ''}${paintAttr('fill', it.fill)}${it.stroke && it.strokeWidth ? `${paintAttr('stroke', it.stroke)} stroke-width="${num(it.strokeWidth)}"` : ''}/>`,
        );
        break;
      case 'text': {
        const weight = it.fontWeight && it.fontWeight !== '400' && it.fontWeight !== 'normal' ? ` font-weight="${xml(it.fontWeight)}"` : '';
        const style = it.fontStyle && it.fontStyle !== 'normal' ? ` font-style="${xml(it.fontStyle)}"` : '';
        const ls = it.letterSpacing ? ` letter-spacing="${num(it.letterSpacing)}"` : '';
        const nv = it.numeric && it.numeric !== 'normal' ? ` style="font-variant-numeric:${xml(it.numeric)}"` : '';
        out.push(
          `<text x="${num(it.x)}" y="${num(it.y)}" dominant-baseline="central" xml:space="preserve" font-family="${xml(it.fontFamily)}" font-size="${num(it.fontSize)}"${weight}${style}${ls}${nv}${paintAttr('fill', it.fill)}>${xml(it.text)}</text>`,
        );
        break;
      }
      case 'svg':
        out.push(
          `<g id="${xml(it.id)}" data-chart="${xml(it.label ?? it.id)}" transform="translate(${num(it.x)},${num(it.y)})"><svg width="${num(it.width)}" height="${num(it.height)}" viewBox="0 0 ${num(it.width)} ${num(it.height)}" overflow="visible">${svgInner(it.svg)}</svg></g>`,
        );
        break;
      case 'image':
        out.push(
          `<g id="${xml(it.id)}" data-chart="${xml(it.label ?? it.id)}" data-raster="true"><image x="${num(it.x)}" y="${num(it.y)}" width="${num(it.width)}" height="${num(it.height)}" preserveAspectRatio="none" href="${xml(it.href)}" xlink:href="${xml(it.href)}"/></g>`,
        );
        break;
    }
  }
  out.push('</svg>');
  return out.join('');
}

/* ------------------------------------------------------------------ fonts */

/** Bytes → base64 (chunked, so large fonts do not overflow the call stack). */
export function toBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Fetches a font file and returns it as a data URL. */
export async function fontToDataUrl(url: string, mime?: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Font ${url}: HTTP ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const type = mime ?? (/\.woff2(\?|$)/.test(url) ? 'font/woff2' : /\.woff(\?|$)/.test(url) ? 'font/woff' : 'font/ttf');
  return `data:${type};base64,${toBase64(bytes)}`;
}

const fontCache = new Map<string, Promise<string>>();

async function resolveFonts(fonts: (FontSource | EmbeddedFont)[]): Promise<EmbeddedFont[]> {
  const out: EmbeddedFont[] = [];
  for (const f of fonts) {
    if ('src' in f) {
      out.push(f);
      continue;
    }
    let p = fontCache.get(f.url);
    if (!p) {
      p = fontToDataUrl(f.url);
      fontCache.set(f.url, p);
      p.catch(() => fontCache.delete(f.url));
    }
    const src = await p;
    for (const family of Array.isArray(f.family) ? f.family : [f.family])
      out.push({
        family,
        src,
        format: f.format,
        weight: f.weight,
        style: f.style,
        unicodeRange: f.unicodeRange,
      });
  }
  return out;
}

/* ------------------------------------------------------------------ measuring the page */

const isTransparent = (c: string) => !c || c === 'transparent' || /^rgba\(.*,\s*0\)$/.test(c) || /\/\s*0\)$/.test(c);

/** The first non-transparent background colour of `el` or its ancestors. */
export function effectiveBackground(el: Element | null): string {
  for (let e = el; e; e = e.parentElement) {
    const c = getComputedStyle(e).backgroundColor;
    if (!isTransparent(c)) return c;
  }
  return '#ffffff';
}

const visible = (r: DOMRect) => r.width > 0 && r.height > 0;

/**
 * Finds what to export inside `root`, in document order:
 * - every 2D chart (`.rgl-root`), as vector;
 * - elements marked `data-export="text" | "box" | "chart"`;
 * - `data-export="skip"` removes an element and its subtree (buttons, menus).
 * `resolveChart` maps `data-export="chart"` elements to their chart (e.g. `Chart3D.fromElement`).
 */
export function collectExportNodes(
  root: Element,
  options: {
    resolveChart?: (el: Element) => ExportableChart | null | undefined;
  } = {},
): ExportNode[] {
  const nodes: ExportNode[] = [];
  const walk = (el: Element) => {
    const mark = el.getAttribute('data-export');
    if (mark === 'skip') return;
    if (el.classList.contains('rgl-root')) {
      nodes.push({
        kind: 'chart',
        element: el,
        chart: Chart.fromElement(el) ?? null,
        label: el.getAttribute('data-export-label') ?? el.getAttribute('aria-label') ?? undefined,
      });
      return;
    }
    if (mark === 'chart') {
      nodes.push({
        kind: 'chart',
        element: el,
        chart: options.resolveChart?.(el) ?? Chart.fromElement(el) ?? null,
        label: el.getAttribute('data-export-label') ?? undefined,
      });
      return;
    }
    if (mark === 'text') {
      nodes.push({ kind: 'text', element: el });
      return;
    }
    if (mark === 'box') nodes.push({ kind: 'box', element: el });
    for (const c of Array.from(el.children)) walk(c);
  };
  for (const c of Array.from(root.children)) walk(c);
  return nodes;
}

const px = (v: string) => parseFloat(v) || 0;

function measureBox(el: Element, ox: number, oy: number): ComposedItem | null {
  const r = el.getBoundingClientRect();
  if (!visible(r)) return null;
  const st = getComputedStyle(el);
  const bw = px(st.borderTopWidth);
  const stroke = bw > 0 && st.borderTopStyle !== 'none' ? st.borderTopColor : undefined;
  const fill = isTransparent(st.backgroundColor) ? undefined : st.backgroundColor;
  if (!fill && !stroke) return null;
  // The stroke is centred on the rect edge; inset by half its width so it matches the CSS border box.
  return {
    kind: 'rect',
    x: r.left - ox + bw / 2,
    y: r.top - oy + bw / 2,
    width: r.width - bw,
    height: r.height - bw,
    rx: px(st.borderTopLeftRadius),
    fill,
    stroke,
    strokeWidth: stroke ? bw : 0,
  };
}

const transform = (s: string, t: string) =>
  t === 'uppercase' ? s.toUpperCase() : t === 'lowercase' ? s.toLowerCase() : t === 'capitalize' ? s.replace(/\b\w/g, (c) => c.toUpperCase()) : s;

/** One SVG text per rendered line of every text node inside `el` (keeps wrapping and mixed styles). */
function measureText(el: Element, ox: number, oy: number): ComposedItem[] {
  const items: ComposedItem[] = [];
  const doc = el.ownerDocument;
  const walker = doc.createTreeWalker(el, 4 /* NodeFilter.SHOW_TEXT */);
  const range = doc.createRange();
  for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
    const parent = n.parentElement;
    if (!parent || !n.data.trim()) continue;
    const st = getComputedStyle(parent);
    if (st.visibility === 'hidden' || st.display === 'none') continue;
    // Group words by the line they render on.
    const lines: { top: number; x: number; y: number; words: string[] }[] = [];
    const re = /\S+/g;
    for (let m = re.exec(n.data); m; m = re.exec(n.data)) {
      range.setStart(n, m.index);
      range.setEnd(n, m.index + m[0].length);
      const r = range.getBoundingClientRect();
      if (!visible(r)) continue;
      const line = lines.find((l) => Math.abs(l.top - r.top) < r.height / 2);
      if (line) line.words.push(m[0]);
      else
        lines.push({
          top: r.top,
          x: r.left - ox,
          y: r.top - oy + r.height / 2,
          words: [m[0]],
        });
    }
    for (const l of lines) {
      items.push({
        kind: 'text',
        x: l.x,
        y: l.y,
        text: transform(l.words.join(' '), st.textTransform),
        fontFamily: st.fontFamily,
        fontSize: px(st.fontSize),
        fontWeight: st.fontWeight,
        fontStyle: st.fontStyle,
        fill: st.color,
        letterSpacing: st.letterSpacing === 'normal' ? 0 : px(st.letterSpacing),
        numeric: st.fontVariantNumeric,
      });
    }
  }
  range.detach?.();
  return items;
}

/** Waits for the next frame; the timeout keeps exports moving in background tabs, where frames are paused. */
const nextFrame = () =>
  new Promise<void>((r) => {
    const t = setTimeout(r, 50);
    if (typeof requestAnimationFrame === 'function')
      requestAnimationFrame(() => {
        clearTimeout(t);
        r();
      });
  });

/**
 * Composes the given nodes into one SVG at their on-screen positions. Charts
 * export as vectors; any chart without `toSVG` (or with `vector: false`) is
 * re-rendered with `toCanvas({ pixelRatio })` and embedded as an image.
 */
export async function exportSvg(nodes: ExportNode[], options: ExportSvgOptions): Promise<ExportSvgResult> {
  const rootRect = options.root.getBoundingClientRect();
  const ox = rootRect.left;
  const oy = rootRect.top;
  // Measure everything before the first await: a scroll or layout shift while charts render
  // (the export's own progress UI, say) must not move later items.
  const measured = nodes.map((node) =>
    node.kind === 'box'
      ? { node, items: [measureBox(node.element, ox, oy)].filter((b): b is ComposedItem => !!b) }
      : node.kind === 'text'
        ? { node, items: measureText(node.element, ox, oy) }
        : { node, rect: node.element.getBoundingClientRect() },
  );
  const ratio = options.rasterPixelRatio ?? 2;
  const charts = nodes.filter((n) => n.kind === 'chart').length;
  const total = charts + 1;
  let done = 0;
  const report = (label: string) => options.onProgress?.({ done, total, label });
  report('Embedding fonts');
  const fonts = options.fonts?.length ? await resolveFonts(options.fonts) : [];
  done++;
  const items: ComposedItem[] = [];
  const vector: string[] = [];
  const raster: string[] = [];
  let id = 0;
  for (const m of measured) {
    const node = m.node;
    if (node.kind !== 'chart' || !m.rect) {
      if (m.items) items.push(...m.items);
      continue;
    }
    const r = m.rect;
    const label = node.label ?? `chart ${id + 1}`;
    report(label);
    const chart = node.chart;
    if (visible(r) && chart) {
      const geo = {
        id: `chart-${++id}`,
        label,
        x: r.left - ox,
        y: r.top - oy,
        width: r.width,
        height: r.height,
      };
      let ok = false;
      if (chart.toSVG && node.vector !== false) {
        try {
          items.push({
            kind: 'svg',
            ...geo,
            svg: chart.toSVG({ background: false }),
          });
          vector.push(label);
          ok = true;
        } catch {
          // Not rendered as vector yet: fall through to raster.
        }
      }
      if (!ok && chart.toCanvas) {
        try {
          const c = await chart.toCanvas({
            pixelRatio: ratio,
            background: false,
          });
          items.push({ kind: 'image', ...geo, href: c.toDataURL('image/png') });
          raster.push(label);
        } catch {
          // A chart that is not rendered yet is left out.
        }
      }
    }
    done++;
    report(label);
    // Let the page paint progress between charts.
    await nextFrame();
  }
  const width = rootRect.width;
  const height = rootRect.height;
  const svg = buildSvgDocument({
    width,
    height,
    background: options.background ?? effectiveBackground(options.root),
    title: options.title,
    fonts,
    items,
  });
  const blocks: PageBlock[] = items.map((it) =>
    it.kind === 'text'
      ? { y: it.y - it.fontSize * 0.7, height: it.fontSize * 1.4, kind: 'text' }
      : { y: it.y, height: it.height, kind: it.kind === 'rect' ? 'box' : 'chart' },
  );
  return {
    svg,
    width: Math.max(1, Math.round(width)),
    height: Math.max(1, Math.round(height)),
    vector,
    raster,
    blocks,
  };
}

/**
 * Where to cut a document `height` px tall into pages of at most `pageHeight`, without cutting
 * through a block. Charts and lines of text always stay whole; a box (card, frame) stays whole
 * when it fits on a page, and a larger one (a whole dashboard's frame) is ignored in favor of
 * what it contains. Blocks that overlap vertically (side-by-side charts of different heights)
 * form one cluster that is never cut. A cluster taller than a page gets a page of its own (scaled
 * down when printed); only one taller than two pages is cut, as a last resort where it crosses the
 * fewest charts. Returns the page tops and heights.
 */
export function pageBreaks(height: number, blocks: readonly PageBlock[], pageHeight: number): { y: number; height: number }[] {
  const solid = blocks
    .filter((b) => b.height > 0 && (b.kind !== 'box' || b.height <= pageHeight))
    .map((b) => ({ y0: Math.max(0, b.y), y1: Math.min(height, b.y + b.height), chart: b.kind !== 'text' }))
    .filter((b) => b.y1 > b.y0)
    .sort((a, b) => a.y0 - b.y0);
  // Clusters of vertically overlapping blocks; any y in a gap between clusters is a clean cut.
  const clusters: { y0: number; y1: number }[] = [];
  for (const b of solid) {
    const last = clusters.at(-1);
    if (last && b.y0 < last.y1 - 0.5) last.y1 = Math.max(last.y1, b.y1);
    else clusters.push({ y0: b.y0, y1: b.y1 });
  }
  const gaps: { a: number; b: number }[] = [];
  let prev = 0;
  for (const c of clusters) {
    if (c.y0 > prev) gaps.push({ a: prev, b: c.y0 });
    prev = Math.max(prev, c.y1);
  }
  gaps.push({ a: prev, b: height });
  // The cut in a gap closest to `limit`: up to 2 px above the next block, never inside one.
  const cutIn = (g: { a: number; b: number }, limit: number) => Math.min(limit, g.b - Math.min(2, (g.b - g.a) / 2));

  const pages: { y: number; height: number }[] = [];
  let top = 0;
  while (height - top > pageHeight + 0.5) {
    const limit = top + pageHeight;
    const quarter = top + pageHeight * 0.25;
    // The clean cut nearest the page end, as long as the page is at least a quarter full.
    let cut = -1;
    for (const g of gaps) {
      const c = cutIn(g, limit);
      if (c >= g.a && c > quarter) cut = Math.max(cut, c);
    }
    if (cut < 0) {
      // A cluster that starts near the top of the page runs past its end.
      const c = clusters.find((k) => k.y0 < limit && k.y1 > limit);
      if (c && c.y1 - top <= pageHeight * 2) {
        // It gets this page to itself (scaled down to fit when printed).
        const g = gaps.find((k) => k.a >= c.y1 - 0.5);
        cut = g ? Math.min(g.b, g.a + 2) : c.y1;
      } else {
        // Too tall to shrink onto one page: cut at a block edge that crosses the fewest charts.
        let best = limit;
        let bestCost = Infinity;
        const edges = solid.flatMap((b) => [b.y0, b.y1]).filter((y) => y > quarter && y <= limit);
        for (const y of [...edges, limit]) {
          const cost = solid.reduce((n, b) => n + (b.y0 < y - 0.5 && b.y1 > y + 0.5 ? (b.chart ? 100 : 1) : 0), 0);
          if (cost < bestCost || (cost === bestCost && y > best)) [best, bestCost] = [y, cost];
        }
        cut = best;
      }
    }
    cut = Math.min(height, Math.max(cut, top + 1));
    pages.push({ y: top, height: cut - top });
    top = cut;
  }
  if (height - top > 0.5 || !pages.length) {
    // A remainder with nothing in it (just bottom padding) joins the previous page.
    const empty = !solid.some((b) => b.y1 > top + 0.5);
    if (empty && pages.length) pages[pages.length - 1].height += height - top;
    else pages.push({ y: top, height: height - top });
  }
  return pages;
}

/* ------------------------------------------------------------------ raster */

/** The largest scale ≤ `requested` whose canvas fits the side and area limits. */
export function maxRasterScale(width: number, height: number, requested: number, maxSide = MAX_SIDE, maxArea = MAX_AREA): number {
  const bySide = maxSide / Math.max(1, width, height);
  const byArea = Math.sqrt(maxArea / Math.max(1, width * height));
  return Math.max(0.1, Math.min(requested, bySide, byArea));
}

/** Gives an SVG document a new intrinsic size (keeps its viewBox), so it rasterises at full resolution. */
export function resizeSvg(svg: string, width: number, height: number): string {
  return svg.replace(/<svg\b[^>]*>/, (tag) => tag.replace(/\swidth="[^"]*"/, ` width="${width}"`).replace(/\sheight="[^"]*"/, ` height="${height}"`));
}

/**
 * Rasterises an SVG document at `scale`: the browser draws the vectors at the
 * output size, so lines and text stay sharp at any zoom.
 */
export async function rasterizeSvg(svg: string, options: RasterizeOptions): Promise<RasterizeResult> {
  const scale = maxRasterScale(options.width, options.height, options.scale ?? 2, options.maxSide, options.maxArea);
  const W = Math.max(1, Math.round(options.width * scale));
  const H = Math.max(1, Math.round(options.height * scale));
  const url = URL.createObjectURL(new Blob([resizeSvg(svg, W, H)], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    // Embedded fonts can settle a frame after decode; give them one.
    await nextFrame();
    const type = options.type ?? 'image/png';
    let blob: Blob;
    if (typeof OffscreenCanvas !== 'undefined') {
      const canvas = new OffscreenCanvas(W, H);
      const g = canvas.getContext('2d')!;
      g.drawImage(img, 0, 0, W, H);
      blob = await canvas.convertToBlob({ type, quality: options.quality });
    } else {
      const canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = H;
      canvas.getContext('2d')!.drawImage(img, 0, 0, W, H);
      blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('export failed'))), type, options.quality));
    }
    return { blob, width: W, height: H, scale };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Composes the nodes into an SVG and rasterises it; raster fallbacks render at the same scale. */
export async function exportPng(
  nodes: ExportNode[],
  options: ExportSvgOptions & Pick<RasterizeOptions, 'scale' | 'type' | 'quality' | 'maxSide' | 'maxArea'>,
): Promise<RasterizeResult & { vector: string[]; raster: string[] }> {
  const scale = options.scale ?? 2;
  const res = await exportSvg(nodes, {
    ...options,
    rasterPixelRatio: options.rasterPixelRatio ?? scale,
  });
  const img = await rasterizeSvg(res.svg, {
    width: res.width,
    height: res.height,
    scale,
    type: options.type,
    quality: options.quality,
    maxSide: options.maxSide,
    maxArea: options.maxArea,
  });
  return { ...img, vector: res.vector, raster: res.raster };
}

/* ------------------------------------------------------------------ delivery */

/** Saves a blob (or a string as SVG) through a temporary link. */
export function downloadBlob(data: Blob | string, fileName: string): void {
  const blob = typeof data === 'string' ? new Blob([data], { type: 'image/svg+xml' }) : data;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** Paper for printing: the printable area's height per unit width, and the CSS page size. */
const PAPER = {
  // Smallest printable height/width of A4 and US Letter with 10 mm margins, so pages fit both.
  landscape: { ratio: 0.68, css: 'landscape', maxHeight: '185mm' },
  portrait: { ratio: 1.32, css: 'portrait', maxHeight: '255mm' },
};

/**
 * Prints an export as vector pages (the browser's "Save as PDF" keeps them vector). Given an
 * {@link exportSvg} result, the document is split into pages between charts, cards and lines of
 * text, so no chart is cut in half by a page break. A plain SVG string prints as one page.
 */
export function printSvg(doc: string | ExportSvgResult, title = 'Export', options: { orientation?: 'landscape' | 'portrait' } = {}): void {
  let body: string;
  let paper = PAPER.portrait;
  let headCss = '';
  if (typeof doc === 'string') body = `<div class="page">${doc}</div>`;
  else {
    paper = PAPER[options.orientation ?? (doc.width > doc.height * 0.9 || doc.width >= 900 ? 'landscape' : 'portrait')];
    const pages = pageBreaks(doc.height, doc.blocks, doc.width * paper.ratio);
    const open = doc.svg.slice(0, doc.svg.indexOf('>') + 1);
    // Embedded fonts go in the page head once, not in every page's copy of the document.
    let rest = doc.svg.slice(open.length);
    const fontDefs = /^(?:<title>[\s\S]*?<\/title>)?(<defs><style type="text\/css"><!\[CDATA\[([\s\S]*?)\]\]><\/style><\/defs>)/.exec(rest);
    if (fontDefs) {
      headCss = fontDefs[2];
      rest = rest.replace(fontDefs[1], '');
    }
    body = pages
      .map((p) => {
        const y = Math.max(0, Math.floor(p.y));
        const h = Math.max(1, Math.ceil(p.y + p.height) - y);
        const tag = open.replace(/ height="[^"]*"/, ` height="${h}"`).replace(/ viewBox="[^"]*"/, ` viewBox="0 ${y} ${doc.width} ${h}"`);
        return `<div class="page">${tag}${rest}</div>`;
      })
      .join('');
  }
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  Object.assign(frame.style, {
    position: 'fixed',
    width: '0',
    height: '0',
    border: '0',
    right: '0',
    bottom: '0',
  });
  document.body.appendChild(frame);
  const fdoc = frame.contentDocument!;
  fdoc.open();
  fdoc.write(
    `<!doctype html><html><head><title>${xml(title)}</title><style>@page{size:${paper.css};margin:10mm}html,body{margin:0}.page{display:flex;justify-content:center;break-inside:avoid}.page+.page{break-before:page}.page>svg{display:block;width:100%;height:auto;max-height:${paper.maxHeight}}${headCss}</style></head><body>${body}</body></html>`,
  );
  fdoc.close();
  const w = frame.contentWindow!;
  let removed = false;
  const done = () => {
    if (removed) return;
    removed = true;
    setTimeout(() => frame.remove(), 500);
  };
  w.addEventListener('afterprint', done);
  // Print once the embedded fonts and images have decoded (3 s at most).
  const images = [...fdoc.images].map((img) => img.decode().catch(() => {}));
  const loaded = Promise.all([fdoc.fonts?.ready, ...images]).catch(() => {});
  void Promise.race([loaded, new Promise((r) => setTimeout(r, 3000))]).then(() => {
    w.focus();
    w.print();
    // Some browsers do not fire afterprint for frames.
    setTimeout(done, 60_000);
  });
}
