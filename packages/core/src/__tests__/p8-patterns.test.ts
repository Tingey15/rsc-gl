// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { GpuDevice } from '@rsc-gl/gpu';
import { d3SvgBackend } from '../d3';
import type { VectorDevice, VectorScene } from '../engine/vector';
import { svgToPdf } from '../export/pdf';
import { LegendView } from '../components/legend';
import { ArcMark } from '../marks/arc-mark';
import { AreaMark } from '../marks/path-mark';
import {
  AUTO_PATTERNS,
  PATTERN_KIND,
  legendPatterns,
  patternFill,
  patternInputOf,
  patternMarkup,
  resolvePattern,
  svgPattern,
  writePattern,
  type MarkPattern,
} from '../marks/pattern';
import { RectMark } from '../marks/rect-mark';
import { barSeries } from '../series/bar';
import { histogramSeries } from '../series/histogram';
import { areaSeries } from '../series/line';
import { pieSeries } from '../series/pie';
import type { LegendEntry } from '../series/types';
import { nodesToString, type SvgNode } from '../svg/nodes';
import { renderToSVGString } from '../svg/ssr';
import type { RGBA } from '../theme/colors';
import type { ChartOptions } from '../types';

const BLUE: RGBA = [0.2, 0.4, 0.8, 1];
const YELLOW: RGBA = [1, 0.9, 0.3, 1];
const instant = { duration: 0, easing: 'linear' as const, stagger: 0 };
const series = (index: number, pattern?: unknown) => ({ id: `s${index}`, index, options: { pattern } as never });

/** True once a series file (owned elsewhere) passes patterns to its marks. */
const wired = (file: string) => readFileSync(join(__dirname, '..', 'series', file), 'utf8').includes('patternFill');

/** Pattern definitions in an SVG string, by id. */
function patternsIn(svg: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of svg.matchAll(/<pattern id="([^"]+)"[^>]*>.*?<\/pattern>/g)) out.set(m[1], m[0]);
  return out;
}

describe('pattern resolution', () => {
  it('resolves names and options to tile geometry, colors and fill', () => {
    const s = resolvePattern('stripes', BLUE);
    expect(s.fill).toBe(BLUE);
    expect(s.pattern).toMatchObject({ type: 'stripes', tile: 8, weight: 2.25, rotate: -45 });
    // White lines on a dark fill, dark lines on a light one, the series color itself on a faint one.
    expect(s.pattern!.color).toEqual([1, 1, 1, 0.75]);
    expect(resolvePattern('dots', YELLOW).pattern!.color).toEqual([0, 0, 0, 0.5]);
    expect(resolvePattern('dots', [0.2, 0.4, 0.8, 0.3]).pattern!.color).toEqual([0.2, 0.4, 0.8, 1]);
    // stripes-reverse mirrors the angle: 45 by default (`\`), and a given angle is mirrored too.
    expect(resolvePattern('stripes-reverse', BLUE).pattern!.rotate).toBe(-135);
    expect(resolvePattern({ type: 'stripes-reverse', angle: 30 }, BLUE).pattern!.rotate).toBe(-150);
    expect(resolvePattern({ type: 'grid' }, BLUE).pattern!.rotate).toBe(0);
    const o = resolvePattern({ type: 'crosshatch', scale: 2, angle: 10, color: '#ff0000', background: '#00ff00' }, BLUE);
    expect(o.fill).toEqual([0, 1, 0, 1]);
    expect(o.pattern).toMatchObject({ type: 'crosshatch', tile: 16, weight: 3, rotate: -10, color: [1, 0, 0, 1] });
    expect(resolvePattern('none', BLUE)).toEqual({ fill: BLUE, pattern: null });
    expect(resolvePattern(null, BLUE)).toEqual({ fill: BLUE, pattern: null });
    expect(resolvePattern({ type: 'none', background: '#000000' }, BLUE)).toEqual({ fill: [0, 0, 0, 1], pattern: null });
  });

  it("cycles patterns with series under 'auto' (series options win)", () => {
    const theme = { scheme: 'light', patterns: 'auto' };
    const got = Array.from({ length: 9 }, (_, i) => patternInputOf(series(i), theme));
    expect(got.slice(0, 7)).toEqual([...AUTO_PATTERNS]);
    expect(AUTO_PATTERNS[0]).toBe('none'); // the first series stays plain
    expect(got[7]).toBe('none'); // the cycle wraps
    expect(got[8]).toBe('stripes');
    expect(patternInputOf(series(2, 'none'), theme)).toBe('none');
    expect(patternInputOf(series(2, 'zigzag'), theme)).toBe('zigzag');
    expect(patternInputOf(series(2), { patterns: ['grid', 'dots'] })).toBe('grid');
    expect(patternInputOf(series(3), { patterns: ['grid', 'dots'] })).toBe('dots');
    expect(patternInputOf(series(3), { patterns: 'none' })).toBe(null);
    expect(patternInputOf(series(3), {})).toBe(null);
    // Items: their own pattern, then the series function, then the cycle by item.
    const fn = series(0, ({ index }: { index: number }) => (index % 2 ? 'dots' : undefined));
    expect(patternInputOf(fn, theme, { index: 1 })).toBe('dots');
    expect(patternInputOf(fn, theme, { index: 2, cycle: 2 })).toBe('dots'); // undefined: falls back to the cycle
    expect(patternInputOf(fn, {}, { index: 2 })).toBe(null);
    expect(patternInputOf(series(0), theme, { index: 4, own: 'grid' })).toBe('grid');
    expect(patternFill(series(1), theme, BLUE).pattern!.type).toBe('stripes');
    expect(patternFill(series(0), theme, BLUE)).toEqual({ fill: BLUE, pattern: null });
  });

  it('packs patterns into the instance buffer exactly (as the shaders decode them)', () => {
    const buf = new ArrayBuffer(12);
    const f = new Float32Array(buf);
    const u = new Uint32Array(buf);
    for (const input of ['stripes', 'dots', 'zigzag', { type: 'grid', scale: 3.3 }, { type: 'crosshatch', scale: 0.25 }] as const) {
      const p = resolvePattern(input, BLUE).pattern!;
      writePattern(f, u, 0, p);
      // decodePattern() in PATTERN_GLSL.
      const v = f[0];
      const r = Math.floor(v / 8);
      expect(Math.floor(v - r * 8 + 0.5)).toBe(PATTERN_KIND[p.type]);
      expect((r % 2048) / 8).toBe(p.tile);
      expect(Math.floor(r / 2048) / 8).toBe(p.weight);
      expect(f[1]).toBeCloseTo((p.rotate * Math.PI) / 180, 6);
      expect(u[2] >>> 24).toBe(Math.round((p.color[3] ?? 1) * 255));
    }
    writePattern(f, u, 0, null);
    expect([f[0], f[1], u[2]]).toEqual([0, 0, 0]);
  });
});

describe('marks', () => {
  /** A device that keeps pipeline descriptors and the last buffer upload. */
  function captureDevice() {
    const seen = { pipelines: [] as { label?: string; shader: { glsl: { vertex: string; fragment: string }; wgsl: string }; buffers: { stride: number; attributes: { location: number; offset: number; format: string }[] }[] }[], data: null as Float32Array | null, uniforms: {} as Record<string, number[]> };
    const device = {
      type: 'webgl2',
      lost: false,
      createPipeline: (descriptor: never) => (seen.pipelines.push(descriptor), { descriptor, destroy() {} }),
      createUniforms: () => ({ set: (k: string, v: number | ArrayLike<number>) => (seen.uniforms[k] = typeof v === 'number' ? [v] : Array.from(v)), destroy() {} }),
      createBuffer: () => ({ write: (d: Float32Array) => (seen.data = d.slice()), destroy() {} }),
    } as unknown as GpuDevice;
    return { device, seen };
  }
  const frame = { now: 0, width: 400, height: 300, dpr: 1, highlight: [-1, -1, 1, 0] as [number, number, number, number] };
  const pass = { draw() {} } as never;
  const stripes = resolvePattern('stripes', BLUE).pattern!;

  it('rect, arc and area shaders draw patterns, with attributes inside their strides', () => {
    const { device, seen } = captureDevice();
    const rect = new RectMark(device);
    rect.update([{ key: 'a', seriesIndex: 0, dataIndex: 0, value: { x: 10, y: 10, width: 50, height: 80, color: BLUE, radius: 0, corners: 0, pattern: stripes } }], instant, 0);
    rect.draw(pass, frame);
    const arc = new ArcMark(device);
    arc.update([{ key: 'a', seriesIndex: 0, dataIndex: 0, value: { cx: 100, cy: 100, innerRadius: 0, outerRadius: 50, startAngle: 0, endAngle: 2, color: BLUE, pattern: stripes } }], instant, 0);
    arc.draw(pass, frame);
    const area = new AreaMark(device);
    area.style = { color: BLUE, opacity: 1, pattern: stripes };
    area.update([{ key: 'a', x: 0, y: 10, y0: 100 }, { key: 'b', x: 100, y: 20, y0: 100 }], instant, 0);
    area.draw(pass, frame);
    const [kind, tile, rot, weight] = seen.uniforms.pattern;
    expect([kind, tile, weight]).toEqual([1, 8, 2.25]);
    expect(rot).toBeCloseTo((-45 * Math.PI) / 180, 6);
    for (const label of ['rect-mark', 'arc-mark', 'area-mark']) {
      const d = seen.pipelines.find((p) => p.label === label)!;
      expect(d.shader.glsl.fragment).toContain('patternOver(');
      expect(d.shader.wgsl).toContain('patternOver(');
      for (const b of d.buffers) {
        const locations = b.attributes.map((a) => a.location);
        expect(new Set(locations).size).toBe(locations.length);
        const size = (fmt: string) => (fmt === 'unorm8x4' || fmt === 'float32' ? 4 : Number(fmt.slice(-1)) * 4);
        for (const a of b.attributes) expect(a.offset + size(a.format)).toBeLessThanOrEqual(b.stride);
      }
    }
  });

  it('vector nodes fill with a <pattern> whose geometry matches the shader', () => {
    const rect = new RectMark({} as GpuDevice);
    rect.update([{ key: 'a', seriesIndex: 0, dataIndex: 0, value: { x: 10, y: 10, width: 50, height: 80, color: BLUE, radius: 0, corners: 0, pattern: stripes } }], instant, 0);
    const svg = rect.toSvg(0);
    const defs = patternsIn(svg);
    expect(defs.size).toBe(1);
    const [id, def] = [...defs][0];
    expect(svg).toContain(`fill="url(#${id})"`);
    expect(def).toContain('patternUnits="userSpaceOnUse" width="8" height="8" patternTransform="rotate(-45)"');
    // Background (the item color) and two half lines at the tile edges (lines at y = 0 mod 8, as patternMask draws them).
    expect(def).toContain('<rect class="rgl-pat-bg" width="8" height="8" fill="rgb(51,102,204)"/>');
    expect(def).toContain('d="M0,0H8M0,8H8" fill="none" stroke="rgb(255,255,255)" stroke-width="2.25" stroke-opacity="0.75"');
    // Same content, same id: shared by identical items and defined once per string.
    expect(svgPattern(stripes, BLUE).id).toBe(id);
    const twice = nodesToString([...rect.svgNodes(0), ...rect.svgNodes(0).map((n) => ({ ...n, key: 'b' }))]);
    expect(patternsIn(twice).size).toBe(1);
    expect(twice.match(/<pattern /g)!.length).toBe(1);

    const area = new AreaMark({} as GpuDevice);
    area.style = { color: [0.2, 0.4, 0.8, 0.3], color2: [0.2, 0.4, 0.8, 0], gradientY: [0, 100], opacity: 1, pattern: resolvePattern('dots', [0.2, 0.4, 0.8, 0.3]).pattern };
    area.update([{ key: 'a', x: 0, y: 10, y0: 100 }, { key: 'b', x: 100, y: 20, y0: 100 }], instant, 0);
    const areaSvg = area.toSvg(0);
    // A patterned area drops its gradient; the translucent fill stays inside the pattern.
    expect(areaSvg).not.toContain('linearGradient');
    const dots = [...patternsIn(areaSvg).values()][0];
    expect(dots).toContain('fill-opacity="0.3"');
    expect(dots).toMatch(/<path class="rgl-pat-fg" d="M1\.75,3\.5a1\.75,1\.75 0 1 0 3\.5,0a1\.75,1\.75 0 1 0 -3\.5,0Z" fill="rgb\(51,102,204\)"\/>/);
  });

  it('the D3 SVG renderer defines each pattern once and keeps it visible in forced-colors mode', async () => {
    const d = (await d3SvgBackend.createDevice()) as VectorDevice;
    const r = d.createVectorRenderer();
    const svg = r.element as SVGSVGElement;
    const rect = new RectMark(d);
    const items = [0, 1, 2].map((i) => ({ key: `k${i}`, seriesIndex: 0, dataIndex: i, value: { x: i * 20, y: 0, width: 15, height: 50, color: BLUE, radius: 0, corners: 0, pattern: stripes } }));
    rect.update(items, instant, 0);
    const scene = (plot: SvgNode[]): VectorScene => ({ width: 200, height: 100, dpr: 1, back: [], plot, plotClip: null, front: [] });
    r.render(scene(rect.svgNodes(0)));
    const defs = svg.querySelectorAll('defs > pattern');
    expect(defs.length).toBe(1);
    const p = defs[0] as SVGPatternElement;
    expect(p.getAttribute('patternTransform')).toBe('rotate(-45)');
    expect(p.querySelector('rect.rgl-pat-bg')).not.toBeNull();
    expect(p.querySelector('path.rgl-pat-fg')!.getAttribute('d')).toBe('M0,0H8M0,8H8');
    expect(p.style.forcedColorAdjust).toBe('none');
    const shapes = svg.querySelectorAll('.rgl-layer-plot > path');
    expect(shapes.length).toBe(3);
    for (const s of shapes) {
      expect(s.getAttribute('fill')).toBe(`url(#${p.id})`);
      expect((s as SVGPathElement).style.forcedColorAdjust).toBe('none');
    }
    // A pattern no node uses any more is removed.
    rect.update(items.map((it) => ({ ...it, value: { ...it.value, pattern: null } })), instant, 1);
    r.render(scene(rect.svgNodes(1)));
    expect(svg.querySelectorAll('defs > pattern').length).toBe(0);
  });
});

describe('charts', () => {
  const pieData = [
    { label: 'A', value: 4 },
    { label: 'B', value: 3 },
    { label: 'C', value: 2 },
    { label: 'D', value: 1, pattern: 'zigzag' },
  ];

  it("pie: 'auto' patterns per slice, a slice's own pattern, and patterned legend swatches", () => {
    const svg = renderToSVGString({ patterns: 'auto', legend: true, series: [{ type: 'pie', data: pieData } as never] } as ChartOptions, { series: [pieSeries], width: 400, height: 300 });
    const defs = patternsIn(svg);
    const slices = [...svg.matchAll(/<path d="[^"]+" (fill="[^"]+")[^>]*fill-rule="evenodd"/g)].map((m) => m[1]);
    expect(slices.length).toBe(4);
    // Slice A stays plain (first in the cycle); B stripes, C dots, D its own zigzag.
    expect(slices[0]).toMatch(/^fill="rgb/);
    const kinds = slices.slice(1).map((f) => defs.get(/url\(#([^)]+)\)/.exec(f)![1]));
    expect(kinds.every(Boolean)).toBe(true);
    expect(kinds[0]).toContain('patternTransform="rotate(-45)"');
    expect(kinds[1]).toContain('width="7" height="7"');
    expect(kinds[2]).toMatch(/d="M-5,2\.5L0,7\.5L5,2\.5L10,7\.5L15,2\.5"/);
    // The legend swatches carry their (smaller) patterns.
    expect(svg.match(/fill="url\(#rgl-pat-/g)?.length).toBe(6);
    expect(svg.match(/<pattern id="rgl-pat-1-6-/g)?.length).toBe(1); // the legend's stripes: 0.75 x 8 px
    // The same chart without patterns has none.
    expect(renderToSVGString({ legend: true, series: [{ type: 'pie', data: pieData.slice(0, 3) } as never] } as ChartOptions, { series: [pieSeries], width: 400, height: 300 })).not.toContain('<pattern');
  });

  it('histogram: a series pattern on every bin', () => {
    const data = Array.from({ length: 200 }, (_, i) => Math.sin(i) * 10 + (i % 7));
    const svg = renderToSVGString({ xAxis: [{}], yAxis: [{}], series: [{ type: 'histogram', data, pattern: 'crosshatch' } as never] } as ChartOptions, {
      series: [histogramSeries],
      width: 400,
      height: 300,
    });
    const defs = [...patternsIn(svg).values()];
    expect(defs.length).toBe(1);
    expect(defs[0]).toContain('d="M0,0H8M0,8H8M0,0V8M8,0V8"');
    expect(svg.match(/fill="url\(#rgl-pat-/g)!.length).toBeGreaterThan(3);
  });

  it.skipIf(!wired('bar.ts'))('bar: patterns per series and per item', () => {
    const svg = renderToSVGString(
      {
        patterns: 'auto',
        xAxis: [{ data: ['a', 'b', 'c'] }],
        yAxis: [{}],
        series: [
          { type: 'bar', data: [1, 2, 3] },
          { type: 'bar', data: [2, 3, 4] },
          { type: 'bar', data: [3, 4, 5], pattern: ({ index }: { index: number }) => (index === 1 ? 'grid' : 'none') },
        ],
      } as ChartOptions,
      { series: [barSeries], width: 400, height: 300 },
    );
    const defs = [...patternsIn(svg).values()];
    expect(defs.some((d) => d.includes('rotate(-45)'))).toBe(true); // series 2: stripes
    expect(defs.some((d) => d.includes('M0,0H8M0,8H8M0,0V8M8,0V8') && !d.includes('patternTransform'))).toBe(true); // grid on one bar
    expect(svg.match(/fill="url\(#rgl-pat-/g)!.length).toBe(4);
  });

  it.skipIf(!wired('line.ts'))('area: a series pattern', () => {
    const svg = renderToSVGString({ xAxis: [{}], yAxis: [{}], series: [{ type: 'area', data: [1, 3, 2, 4].map((v, x) => ({ x, value: v })), dimension: 'x', pattern: 'stripes-reverse' } as never] } as ChartOptions, {
      series: [areaSeries],
      width: 400,
      height: 300,
    });
    expect([...patternsIn(svg).values()][0]).toContain('rotate(-135)');
  });

  it('PDF export draws the pattern tiles clipped to each shape', () => {
    const svg = renderToSVGString({ patterns: ['stripes'], series: [{ type: 'pie', data: pieData.slice(0, 2) } as never] } as ChartOptions, { series: [pieSeries], width: 300, height: 200 });
    const pdf = new TextDecoder('latin1').decode(svgToPdf(svg));
    // One tile form (8 x 8, clipped by its box) drawn with its rotation inside each slice's clip.
    const forms = pdf.match(/\/Subtype \/Form \/BBox \[0 0 8 8\]/g) ?? [];
    expect(forms.length).toBe(2); // the two slices have different colors
    expect(pdf).toMatch(/W\* n\n0\.707107 -0\.707107 0\.707107 0\.707107 0 0 cm\nq 1 0 0 1 -?\d+(\.\d+)? -?\d+(\.\d+)? cm \/Fm\d+ Do Q/);
    const tiles = pdf.match(/cm \/Fm\d+ Do Q/g)!.length;
    expect(tiles).toBeGreaterThan(100);
    // The tile draws its background and its stroked lines.
    expect(pdf).toMatch(/0 0 8 8 re\nf/);
    expect(pdf).toMatch(/0 0 m\n8 0 l\n0 8 m\n8 8 l\nS/);
  });
});

describe('legend', () => {
  it('swatches show the pattern inline', () => {
    const entries: LegendEntry[] = [
      { id: 'a', label: 'A', color: 'rgb(51,102,204)', shape: 'rect', seriesIndex: 0 },
      { id: 'b', label: 'B', color: 'rgb(51,102,204)', shape: 'rect', seriesIndex: 1 },
      { id: 'c', label: 'C', color: 'rgb(51,102,204)', shape: 'line', seriesIndex: 2 },
    ];
    const all = [0, 1, 2].map((index) => ({ id: `s${index}`, index, options: {}, color: BLUE, points: [] }));
    legendPatterns(entries, all, { patterns: 'auto' });
    expect(entries[0].pattern).toBeUndefined();
    expect(entries[1].pattern?.type).toBe('stripes');
    expect(entries[2].pattern).toBeUndefined(); // line swatches stay lines
    const view = new LegendView({ onToggle() {}, onHover() {} });
    view.update(entries, {}, new Set());
    const swatches = view.el.querySelectorAll('.rgl-swatch');
    expect(swatches[0].innerHTML).not.toContain('pattern');
    const p = swatches[1].querySelector('pattern')!;
    expect(p.id).toBe(entries[1].pattern!.id);
    expect(swatches[1].querySelector(':scope > rect')!.getAttribute('fill')).toBe(`url(#${p.id})`);
    expect(swatches[1].classList.contains('rgl-swatch-pattern')).toBe(true);
    expect(view.el.innerHTML).toContain(patternMarkup(entries[1].pattern!).slice(0, 40));
  });

  it('a pattern change re-renders the legend', () => {
    const view = new LegendView({ onToggle() {}, onHover() {} });
    const e: LegendEntry = { id: 'a', label: 'A', color: 'red', shape: 'rect', seriesIndex: 0 };
    view.update([e], {}, new Set());
    const p: MarkPattern = resolvePattern('dots', BLUE).pattern!;
    expect(view.update([{ ...e, pattern: svgPattern(p, BLUE) }], {}, new Set())).toBe(true);
  });
});
