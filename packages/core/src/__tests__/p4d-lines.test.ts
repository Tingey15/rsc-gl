import { describe, expect, it } from 'vitest';
import type { ComputeDescriptor, GpuDevice } from '@rsc-gl/gpu';
import { buildScene } from '../chart/scene';
import { bucketMinMax, columnStarts, sampleDefinedRuns } from '../data/sampling';
import { getFormatter } from '../format/format';
import type { FrameState } from '../marks/instance-mark';
import { lineSeries } from '../series/line';
import type { LayoutContext } from '../series/types';
import { renderToSVGString } from '../svg/ssr';
import { getTheme } from '../theme/theme';
import type { ChartOptions } from '../types';

/** The `d` of every line path (no fill, the default 2px stroke). */
const linePaths = (svg: string) => [...svg.matchAll(/<path d="([^"]+)" fill="none"[^>]*stroke-width="2"/g)].map((m) => m[1]);
const vertices = (d: string) => (d.match(/[ML]/g) ?? []).length;
const subpaths = (d: string) => (d.match(/M/g) ?? []).length;
const svgOf = (options: Partial<ChartOptions>, width = 400) =>
  renderToSVGString({ xAxis: [{}], yAxis: [{}], ...options } as ChartOptions, { series: [lineSeries], width, height: 300 });

describe('lines with gaps are sampled per defined run', () => {
  it('sampleDefinedRuns keeps one break per gap and decimates each run', () => {
    const n = 20_000;
    const xs = new Float64Array(n);
    const ys = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      xs[i] = (i / n) * 400;
      ys[i] = i >= 9_000 && i < 9_100 ? Number.NaN : Math.sin(i / 50);
    }
    const idx = sampleDefinedRuns(xs, ys, 'auto', 400)!;
    expect(idx).not.toBeNull();
    expect(idx.length).toBeLessThan(2_000);
    const breaks = idx.filter((i) => Number.isNaN(ys[i]));
    expect(breaks).toEqual([9_000]);
    // Both runs are present, sorted, with their ends.
    expect(idx[0]).toBe(0);
    expect(idx).toContain(8_999);
    expect(idx).toContain(9_100);
    expect(idx[idx.length - 1]).toBe(n - 1);
    for (let k = 1; k < idx.length; k++) expect(idx[k]).toBeGreaterThan(idx[k - 1]);
  });

  it('a dense line with a gap is decimated and still drawn as two pieces', () => {
    const data = Array.from({ length: 20_000 }, (_, i) => ({ x: i, value: i >= 10_000 && i < 10_050 ? null : Math.sin(i / 30) * 10 }));
    const paths = linePaths(svgOf({ series: [{ type: 'line', data, dimension: 'x', label: 'L' } as never] }));
    // One path per defined run.
    expect(paths.length).toBe(2);
    expect(paths.every((d) => subpaths(d) === 1)).toBe(true);
    expect(paths.reduce((a, d) => a + vertices(d), 0)).toBeLessThan(2_000);
  });

  it('a short line with gaps is unchanged (nothing to sample)', () => {
    const data = [1, 2, null, 4, 5, null, null, 8].map((v, i) => ({ x: i, value: v }));
    const auto = svgOf({ series: [{ type: 'line', data, dimension: 'x' } as never] });
    expect(auto).toBe(svgOf({ series: [{ type: 'line', data, dimension: 'x', sampling: 'none' } as never] }));
    // Runs 1-2 and 4-5 (a lone point draws no segment).
    expect(linePaths(auto).reduce((a, d) => a + vertices(d), 0)).toBe(4);
  });
});

describe('typed-array line columns', () => {
  const N = 300;
  const x = new Float64Array(N);
  const y = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    x[i] = 1_700_000_000_000 + i * 60_000;
    y[i] = i % 97 === 5 ? Number.NaN : Math.round(Math.sin(i / 9) * 1000) / 10;
  }
  const rows = Array.from(x, (xv, i) => ({ t: xv, v: Number.isNaN(y[i]) ? null : y[i] }));

  it('produce the same SVG as object rows', () => {
    for (const sampling of ['none', 'auto'] as const) {
      const fromRows = svgOf({ series: [{ type: 'line', id: 'a', label: 'A', data: rows, dimension: 't', metric: 'v', sampling } as never] });
      const fromCols = svgOf({ series: [{ type: 'line', id: 'a', label: 'A', columns: { x, y }, sampling } as never] });
      // One path per defined run (the NaN values are gaps).
      expect(linePaths(fromCols).length).toBe(5);
      expect(fromCols).toBe(fromRows);
    }
  });

  it('large column lines (typed-array mark path) give the same SVG as object rows, gaps included', () => {
    const M = 8000;
    const bx = new Float64Array(M);
    const by = new Float32Array(M);
    for (let i = 0; i < M; i++) {
      bx[i] = i;
      by[i] = i % 1999 === 7 ? Number.NaN : Math.sin(i / 50) * 10;
    }
    const bigRows = Array.from(bx, (xv, i) => ({ t: xv, v: Number.isNaN(by[i]) ? null : by[i] }));
    for (const type of ['line', 'area'] as const) {
      const fromRows = svgOf({ series: [{ type, id: 'a', label: 'A', data: bigRows, dimension: 't', metric: 'v', sampling: 'none' } as never] });
      const fromCols = svgOf({ series: [{ type, id: 'a', label: 'A', columns: { x: bx, y: by }, sampling: 'none' } as never] });
      expect(fromCols).toBe(fromRows);
    }
  });

  it('decimate per pixel column on the CPU, keeping every peak', () => {
    const n = 200_000;
    const bx = new Float64Array(n);
    const by = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      bx[i] = i;
      by[i] = Math.sin(i / 1000);
    }
    by[123_456] = 50;
    by[7] = -50;
    const svg = svgOf({ yAxis: [{ min: -60, max: 60 }], series: [{ type: 'line', columns: { x: bx, y: by } } as never] });
    expect(linePaths(svg).length).toBe(1);
    const d = linePaths(svg)[0];
    // At most two points per pixel column of a ~360px plot, plus the points just past the edges.
    expect(vertices(d)).toBeLessThan(2 * 400 + 8);
    expect(vertices(d)).toBeGreaterThan(300);
    // The spikes survive: some vertex sits near the top and one near the bottom of the plot.
    const ysPx = [...d.matchAll(/[ML][\d.-]+,([\d.-]+)/g)].map((m) => Number(m[1]));
    const lo = Math.min(...ysPx);
    const hi = Math.max(...ysPx);
    expect(hi - lo).toBeGreaterThan(200);
  });

  it('one shared x column with a list of y columns gives one series per column', () => {
    const y2 = new Float64Array(N).map((_, i) => Math.cos(i / 7));
    const listed = svgOf({ series: [{ type: 'line', id: 's', columns: { x, y: [y, y2], labels: ['One', 'Two'] } } as never] });
    const separate = svgOf({
      series: [
        { type: 'line', id: 's:0', label: 'One', columns: { x, y } },
        { type: 'line', id: 's:1', label: 'Two', columns: { x, y: y2 } },
      ] as never,
    });
    expect(linePaths(listed).length).toBe(6);
    expect(listed).toBe(separate);
  });

  it('build no point objects until something reads one', () => {
    const scene = buildScene({
      options: { series: [{ type: 'line', id: 'c', columns: { x, y } } as never] },
      defs: new Map([['line', lineSeries]]),
      width: 400,
      height: 300,
      theme: getTheme('light'),
      formatter: getFormatter('en-US'),
      measure: (t) => t.length * 7,
      hidden: new Set(),
    });
    const s = scene.all[0];
    expect(s.id).toBe('c');
    expect(s.columns?.x).toBe(x);
    expect(s.points.length).toBe(N);
    const p = s.points[3];
    expect(p).toMatchObject({ index: 3, x: x[3], y: y[3] });
    expect(s.points.find((q) => q.index === 5)?.y).toBeNull();
    expect(s.points.map((q) => q.index).slice(0, 3)).toEqual([0, 1, 2]);
    // The a11y summary reads the columns and matches the row version's sentence.
    const rowsScene = buildScene({
      options: { series: [{ type: 'line', id: 'c', label: 'c', data: rows, dimension: 't', metric: 'v' } as never] },
      defs: new Map([['line', lineSeries]]),
      width: 400,
      height: 300,
      theme: getTheme('light'),
      formatter: getFormatter('en-US'),
      measure: (t) => t.length * 7,
      hidden: new Set(),
    });
    const f = getFormatter('en-US');
    expect(lineSeries.summarize!(scene.all as never, f)).toBe(lineSeries.summarize!(rowsScene.all as never, f));
  });
});

describe('sampling helpers', () => {
  it('columnStarts and bucketMinMax bucket a sorted column by pixel edges', () => {
    const xs = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
    const ys = [5, 1, 9, 2, 2, Number.NaN, 3, 8, 0, 4];
    // Edges at 0, 5, 10: outside-left (none), [0,5), [5,10), outside-right (none).
    const starts = columnStarts(xs, [0, 5, 10], 0, 10);
    expect([...starts]).toEqual([0, 0, 5, 10, 10]);
    // Bucket [0,5): min 1 (i1), max 9 (i2). Bucket [5,10): gap at 5, then min 0 (i8) max 8 (i7).
    expect(bucketMinMax(ys, starts)).toEqual([1, 2, -6, 7, 8]);
    expect(bucketMinMax(ys, starts, true)).toEqual([0, 1, 2, 4, -6, 6, 7, 8, 9]);
  });
});

describe('WebGPU min-max decimation for column lines', () => {
  /** Runs the bucket shader's logic on the CPU: a stand-in for `device.compute`. */
  function fakeCompute(calls: { count: number }) {
    return async (d: ComputeDescriptor): Promise<ArrayBuffer[]> => {
      calls.count++;
      const ys = d.buffers[0].data as Float32Array;
      const starts = d.buffers[1].data as Uint32Array;
      const [len, buckets, series] = d.buffers[3].data as Uint32Array;
      const out = new Uint32Array(series * buckets * 2);
      for (let s = 0; s < series; s++)
        for (let b = 0; b < buckets; b++) {
          let mn = -1;
          let mx = -1;
          let gap = false;
          for (let i = starts[b]; i < starts[b + 1]; i++) {
            const v = ys[s * len + i];
            if (!Number.isFinite(v)) gap = true;
            else {
              if (mn < 0 || v < ys[s * len + mn]) mn = i;
              if (mx < 0 || v > ys[s * len + mx]) mx = i;
            }
          }
          const o = (s * buckets + b) * 2;
          out[o] = gap ? 0xfffffffe : mn < 0 ? 0xffffffff : Math.min(mn, mx);
          out[o + 1] = gap ? 0xfffffffe : mn < 0 ? 0xffffffff : Math.max(mn, mx);
        }
      return [out.buffer];
    };
  }

  it("'auto' sends dense column series to the compute shader and draws its result on a later frame", async () => {
    const n = 100_000;
    const x = new Float64Array(n).map((_, i) => i);
    const ys = [0, 1, 2].map((k) => new Float32Array(n).map((_, i) => Math.sin(i / 500 + k) + (i === 40_000 + k ? 9 : 0)));
    const options = { xAxis: [{}], yAxis: [{ min: -2, max: 10 }], series: [{ type: 'line', id: 'g', columns: { x, y: ys } }] } as unknown as ChartOptions;
    const theme = getTheme('light');
    const formatter = getFormatter('en-US');
    const scene = buildScene({ options, defs: new Map([['line', lineSeries]]), width: 400, height: 300, theme, formatter, measure: (t) => t.length * 7, hidden: new Set() });
    const cart = scene.cartesian!;
    const ctx: LayoutContext = {
      now: 0,
      transition: { duration: 0, easing: 'linear', stagger: 0 },
      firstRender: false,
      enterAnimation: false,
      theme,
      scheme: theme.scheme,
      formatter,
      plot: scene.plot,
      width: 400,
      height: 300,
      dpr: 1,
      xAxis: () => cart.xAxes[0],
      yAxis: () => cart.yAxes[0],
    };
    const calls = { count: 0 };
    const device = { type: 'webgpu', compute: fakeCompute(calls) } as unknown as GpuDevice;
    const r = lineSeries.createRenderer(device);
    r.layout(scene.all, ctx);
    // One dispatch for the three series sharing x; the preview is drawn meanwhile.
    expect(calls.count).toBe(1);
    expect(r.isAnimating(0)).toBe(true);
    const frame = { now: 1, width: 400, height: 300, dpr: 1, highlight: [-1, -1, 1, 0] } as unknown as FrameState;
    const before = (r.svgNodes!(frame, ctx) as { attrs: { d?: string } }[]).map((nd) => nd.attrs.d ?? '');
    await new Promise((res) => setTimeout(res, 0));
    const after = (r.svgNodes!(frame, ctx) as { attrs: { d?: string } }[]).map((nd) => nd.attrs.d ?? '');
    expect(after.length).toBe(3);
    // The GPU result is the CPU min-max: same path as a WebGL2 device (no compute) draws.
    const cpu = lineSeries.createRenderer({ type: 'webgl2' } as unknown as GpuDevice);
    cpu.layout(scene.all, ctx);
    const expected = (cpu.svgNodes!(frame, ctx) as { attrs: { d?: string } }[]).map((nd) => nd.attrs.d ?? '');
    expect(after).toEqual(expected);
    expect(before).not.toEqual(expected);
    // The spikes are in.
    for (const d of after) expect(Math.min(...[...d.matchAll(/[ML][\d.-]+,([\d.-]+)/g)].map((m) => Number(m[1])))).toBeLessThan(scene.plot.y + 100);
    expect(r.isAnimating(2)).toBe(false);
  });
});
