import { describe, expect, it } from 'vitest';
import { buildSvgDocument, exportSvg, maxRasterScale, pageBreaks, resizeSvg, svgInner, svgPaint, toBase64, type ExportNode } from '../export/compose';

const chartSvg = (w: number, h: number, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;
const FONT = 'data:font/woff2;base64,d09GMgABAAAA';

describe('buildSvgDocument', () => {
  const doc = buildSvgDocument({
    width: 960.4,
    height: 1200,
    background: 'rgb(255, 255, 255)',
    title: 'Sales <dashboard>',
    fonts: [
      { family: 'Inter', src: FONT },
      { family: 'Inter Variable', src: FONT },
    ],
    items: [
      {
        kind: 'rect',
        x: 0.5,
        y: 0.5,
        width: 300,
        height: 200,
        rx: 12,
        fill: 'rgba(0, 0, 0, 0.5)',
        stroke: '#e4e6eb',
        strokeWidth: 1,
      },
      {
        kind: 'text',
        x: 16,
        y: 24,
        text: 'Revenue & profit',
        fontFamily: '"Inter Variable", Inter, sans-serif',
        fontSize: 13,
        fontWeight: '700',
        fill: 'rgb(28, 29, 33)',
        numeric: 'tabular-nums',
      },
      {
        kind: 'svg',
        id: 'chart-1',
        label: 'Revenue',
        x: 10,
        y: 40,
        width: 300,
        height: 160,
        svg: chartSvg(300, 160, '<path d="M0 0L10 10"/>'),
      },
      {
        kind: 'svg',
        id: 'chart-2',
        label: 'Donut',
        x: 320,
        y: 40,
        width: 300,
        height: 160,
        svg: chartSvg(300, 160, '<circle r="4"/>'),
      },
      {
        kind: 'image',
        id: 'chart-3',
        label: '3D',
        x: 640,
        y: 40,
        width: 300,
        height: 160,
        href: 'data:image/png;base64,AAAA',
      },
    ],
  });

  it('sizes the document from the root box', () => {
    expect(doc).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg"[^>]* width="960" height="1200" viewBox="0 0 960 1200"/);
    expect(doc.endsWith('</svg>')).toBe(true);
  });

  it('contains a positioned group for every chart', () => {
    expect(doc).toContain('<g id="chart-1" data-chart="Revenue" transform="translate(10,40)"><svg width="300" height="160" viewBox="0 0 300 160"');
    expect(doc).toContain('<path d="M0 0L10 10"/>');
    expect(doc).toContain('<g id="chart-2" data-chart="Donut" transform="translate(320,40)">');
    // The nested documents lose their own xmlns wrapper.
    expect(doc.match(/xmlns="http:\/\/www.w3.org\/2000\/svg"/g)).toHaveLength(1);
    // Raster fallbacks are images.
    expect(doc).toMatch(
      /<g id="chart-3" data-chart="3D" data-raster="true"><image x="640" y="40" width="300" height="160"[^>]*href="data:image\/png;base64,AAAA"/,
    );
  });

  it('embeds the fonts as base64 @font-face rules', () => {
    expect(doc).toContain("@font-face{font-family:'Inter';src:url(data:font/woff2;base64,d09GMgABAAAA) format('woff2')");
    expect(doc).toContain("font-family:'Inter Variable'");
  });

  it('writes text and boxes with SVG-friendly colours', () => {
    expect(doc).toContain('>Revenue &amp; profit</text>');
    expect(doc).toContain('font-weight="700"');
    expect(doc).toContain('fill="#1c1d21"');
    expect(doc).toContain('style="font-variant-numeric:tabular-nums"');
    expect(doc).toContain('fill="#000000" fill-opacity="0.5"');
    expect(doc).toContain('stroke="#e4e6eb" stroke-width="1"');
    expect(doc).toContain('<title>Sales &lt;dashboard&gt;</title>');
  });
});

describe('helpers', () => {
  it('parses CSS colours into colour + opacity', () => {
    expect(svgPaint('rgb(59, 111, 224)')).toEqual({
      color: '#3b6fe0',
      opacity: 1,
    });
    expect(svgPaint('rgba(0, 0, 0, 0)')).toBeNull();
    expect(svgPaint('color(srgb 1 0 0 / 0.25)')).toEqual({
      color: '#ff0000',
      opacity: 0.25,
    });
    expect(svgPaint('transparent')).toBeNull();
    expect(svgPaint('#123456')).toEqual({ color: '#123456', opacity: 1 });
  });

  it('strips the outer svg element', () => {
    expect(svgInner('<?xml version="1.0"?><svg a="1"><g/></svg>')).toBe('<g/>');
  });

  it('resizes only the root element', () => {
    const s = resizeSvg('<svg width="10" height="20" viewBox="0 0 10 20"><rect width="10" height="20"/></svg>', 40, 80);
    expect(s).toBe('<svg width="40" height="80" viewBox="0 0 10 20"><rect width="10" height="20"/></svg>');
  });

  it('caps the raster scale by side and area', () => {
    expect(maxRasterScale(1000, 3000, 4)).toBe(4);
    expect(maxRasterScale(400, 9000, 4)).toBeCloseTo(16384 / 9000);
    expect(maxRasterScale(10000, 10000, 4, 100000, 1e8)).toBe(1);
  });

  it('encodes large byte arrays to base64', () => {
    const bytes = new Uint8Array(100_000).map((_, i) => i & 255);
    const b64 = toBase64(bytes);
    expect(Buffer.from(b64, 'base64').equals(Buffer.from(bytes))).toBe(true);
  });
});

describe('exportSvg', () => {
  // Minimal stand-ins for DOM elements: only the box is read for charts.
  const el = (x: number, y: number, w: number, h: number) =>
    ({
      getBoundingClientRect: () => ({
        left: x,
        top: y,
        width: w,
        height: h,
        right: x + w,
        bottom: y + h,
      }),
    }) as unknown as Element;

  it('composes vector charts and falls back to raster for the rest', async () => {
    const root = el(100, 50, 800, 600);
    const ratios: number[] = [];
    const nodes: ExportNode[] = [
      {
        kind: 'chart',
        label: 'Line',
        element: el(120, 70, 300, 200),
        chart: {
          toSVG: (o) => chartSvg(300, 200, o?.background === false ? '<path/>' : '<rect/><path/>'),
        },
      },
      {
        kind: 'chart',
        label: 'Globe',
        element: el(440, 70, 300, 200),
        chart: {
          toCanvas: async (o) => {
            ratios.push(o?.pixelRatio ?? 0);
            return {
              toDataURL: () => 'data:image/png;base64,QUJD',
            } as unknown as HTMLCanvasElement;
          },
        },
      },
      {
        kind: 'chart',
        label: 'Hidden',
        element: el(0, 0, 0, 0),
        chart: { toSVG: () => chartSvg(1, 1, '') },
      },
    ];
    const progress: number[] = [];
    const res = await exportSvg(nodes, {
      root,
      background: '#fff',
      fonts: [{ family: 'Inter', src: FONT }],
      rasterPixelRatio: 3,
      onProgress: (p) => progress.push(p.done),
    });
    expect(res.width).toBe(800);
    expect(res.height).toBe(600);
    expect(res.vector).toEqual(['Line']);
    expect(res.raster).toEqual(['Globe']);
    expect(ratios).toEqual([3]);
    // Charts are placed relative to the root, without their own backgrounds.
    expect(res.svg).toContain(
      '<g id="chart-1" data-chart="Line" transform="translate(20,20)"><svg width="300" height="200" viewBox="0 0 300 200" overflow="visible"><path/></svg></g>',
    );
    expect(res.svg).toContain('<image x="340" y="20" width="300" height="200"');
    expect(res.svg).not.toContain('Hidden');
    expect(res.svg).toContain('@font-face');
    expect(progress[progress.length - 1]).toBe(4);
  });
});

describe('pageBreaks', () => {
  const cuts = (pages: { y: number; height: number }[]) => pages.map((p) => Math.round(p.y + p.height));
  const crosses = (pages: { y: number; height: number }[], blocks: { y: number; height: number }[]) =>
    pages.some((p) => blocks.some((b) => b.y < p.y + p.height - 1 && b.y + b.height > p.y + p.height + 1));

  it('keeps a short document on one page', () => {
    expect(pageBreaks(500, [{ y: 10, height: 200 }], 800)).toEqual([{ y: 0, height: 500 }]);
  });

  it('breaks between charts, never through one', () => {
    // A grid of 300 px charts with 20 px gaps; pages of 700 px would cut the third row.
    const blocks = Array.from({ length: 6 }, (_, i) => ({
      y: 20 + i * 320,
      height: 300,
    }));
    const pages = pageBreaks(1960, blocks, 700);
    expect(crosses(pages, blocks)).toBe(false);
    expect(pages.every((p) => p.height <= 700)).toBe(true);
    expect(cuts(pages).at(-1)).toBe(1960);
  });

  it('ignores frames taller than a page and gives an oversized chart its own page', () => {
    const blocks = [
      { y: 0, height: 3000, kind: 'box' as const }, // the whole dashboard's frame
      { y: 20, height: 300 },
      { y: 340, height: 900 }, // taller than a page
      { y: 1260, height: 300 },
    ];
    const pages = pageBreaks(1600, blocks, 700);
    expect(crosses(pages, blocks.slice(1))).toBe(false);
    expect(pages.some((p) => p.y <= 340 && p.y + p.height >= 1240)).toBe(true);
  });
});

describe('pageBreaks edge cases', () => {
  const split = (pages: { y: number; height: number }[], blocks: { y: number; height: number }[]) =>
    pages.some((p) => blocks.some((b) => b.y < p.y + p.height - 0.5 && b.y + b.height > p.y + p.height + 0.5));

  it('never cuts through side-by-side charts of different heights', () => {
    // Two staggered columns: no cut fits on the first page without crossing one of them.
    const blocks = [
      { y: 100, height: 300, kind: 'chart' as const },
      { y: 300, height: 400, kind: 'chart' as const },
      { y: 760, height: 300, kind: 'chart' as const },
    ];
    const pages = pageBreaks(1100, blocks, 550);
    expect(split(pages, blocks)).toBe(false);
  });

  it('keeps a chart taller than a page whole on a page of its own', () => {
    const blocks = [
      { y: 50, height: 900, kind: 'chart' as const },
      { y: 1000, height: 300, kind: 'chart' as const },
    ];
    const pages = pageBreaks(1400, blocks, 550);
    expect(split(pages, blocks)).toBe(false);
    expect(pages.some((p) => p.y <= 50 && p.y + p.height >= 950)).toBe(true);
  });

  it('ignores a box taller than a page and breaks between what it contains', () => {
    const blocks = [
      { y: 0, height: 700, kind: 'box' as const }, // a frame around both charts, 1.27 pages tall
      { y: 20, height: 300, kind: 'chart' as const },
      { y: 360, height: 300, kind: 'chart' as const },
    ];
    const pages = pageBreaks(700, blocks, 550);
    expect(pages.length).toBe(2);
    expect(split(pages, blocks.slice(1))).toBe(false);
  });

  it('does not add a page that holds only bottom padding', () => {
    expect(pageBreaks(1124, [{ y: 0, height: 1098, kind: 'chart' }], 1100)).toEqual([{ y: 0, height: 1124 }]);
  });

  it('does not leave a sliver page above a block that straddles the first page end', () => {
    const pages = pageBreaks(2000, [{ y: 16, height: 900 }], 700);
    expect(pages[0].y).toBe(0);
    expect(pages[0].height).toBeGreaterThan(900);
  });
});
