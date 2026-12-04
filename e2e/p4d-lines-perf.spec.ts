import { expect, test, type Page } from '@playwright/test';

/**
 * Phase 4d timing of typed-array line columns on WebGL2 (headless Chromium: SwiftShader, so only the
 * main-thread numbers mean anything): N lines x 10k points sharing one x column, sampled per pixel
 * column on the CPU. Measures a full relayout, a redraw, and a 30-frame programmatic pan (one `setZoom`
 * per frame, then the settle). The WebGPU compute path cannot run headless (no adapter).
 */

type Win = Window & { __core: Record<string, any>; __engine: unknown };

const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : NaN;
};

async function open(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 900 });
  for (let attempt = 0; ; attempt++) {
    try {
      await page.goto('/charts/lines?backend=webgl2');
      await page.waitForLoadState('networkidle');
      await page.waitForSelector('.rgl-root');
      await page.evaluate(async () => {
        const w = window as unknown as Win;
        const names = performance.getEntriesByType('resource').map((e) => e.name);
        const idx = names.find((n) => n.split('?')[0].endsWith('/packages/core/src/index.ts'))!;
        w.__core = await import(/* @vite-ignore */ idx);
        const el = document.querySelector('.rgl-root')!;
        w.__engine = (w.__core.Chart.fromElement(el) as { engine: unknown }).engine;
      });
      break;
    } catch (e) {
      if (attempt >= 3) throw e;
    }
  }
}

interface Run {
  lines: number;
  points: number;
  rows: boolean;
  /** False: relayout only (SwiftShader rasterizes 1,000 lines far too slowly to time frames). */
  draw?: boolean;
}

async function measure(page: Page, run: Run) {
  return page.evaluate(async ({ lines, points, rows, draw }) => {
    const w = window as unknown as Win;
    const core = w.__core;
    const host = document.createElement('div');
    host.style.cssText = 'position:fixed;left:0;top:0;width:960px;height:420px;z-index:9999;background:#fff';
    document.body.appendChild(host);
    const x = new Float64Array(points);
    for (let i = 0; i < points; i++) x[i] = 1_700_000_000_000 + i * 1000;
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5;
    const ys: Float32Array[] = [];
    for (let k = 0; k < lines; k++) {
      const y = new Float32Array(points);
      let v = k;
      for (let i = 0; i < points; i++) y[i] = v += rnd();
      ys.push(y);
    }
    const series = rows
      ? ys.map((y, k) => ({ type: 'line', id: `r${k}`, dimension: 't', metric: 'v', data: Array.from(y, (v, i) => ({ t: x[i], v })) }))
      : [{ type: 'line', id: 'cols', columns: { x, y: ys } }];
    const raf = () => new Promise((r) => requestAnimationFrame(() => r(null)));
    const t0 = performance.now();
    const c = new core.Chart(host, { animation: false, legend: false, xAxis: [{ zoom: true }], yAxis: [{}], series }, { series: [core.lineSeries], engine: w.__engine });
    const create = performance.now() - t0;
    if (draw === false) {
      c.renderFrame = () => false;
      const relayouts: number[] = [];
      for (let i = 0; i < 3; i++) {
        const a = performance.now();
        c.refresh(false);
        relayouts.push(performance.now() - a);
        await raf();
      }
      c.destroy();
      host.remove();
      return { create, relayouts, redraws: [] as number[], frames: [] as number[], settle: 0, settleFrame: 0, drawn: 0 };
    }
    for (let i = 0; i < 4; i++) await raf();
    // Main-thread time of the chart's frames.
    const orig = c.renderFrame.bind(c);
    let frameWork = 0;
    c.renderFrame = (now: number, force?: boolean) => {
      const a = performance.now();
      const r = orig(now, force);
      frameWork += performance.now() - a;
      return r;
    };
    const relayouts: number[] = [];
    for (let i = 0; i < 3; i++) {
      const a = performance.now();
      c.refresh(false);
      relayouts.push(performance.now() - a);
      frameWork = 0;
      await raf();
      await raf();
    }
    const redraws: number[] = [];
    for (let i = 0; i < 3; i++) {
      frameWork = 0;
      c.invalidate();
      await raf();
      await raf();
      redraws.push(frameWork);
    }
    // Pan: a third of the range across 10 frames.
    const [d0, d1] = c.cartesianLayout.xAxes[0].scale.domain().map(Number);
    const span = (d1 - d0) / 3;
    const frames: number[] = [];
    let zoomCost = 0;
    await new Promise<void>((resolve) => {
      let i = 0;
      const step = () => {
        if (i > 0) frames.push(zoomCost + frameWork);
        frameWork = 0;
        if (i === 10) return resolve();
        const lo = d0 + ((d1 - d0 - span) * i) / 9;
        const a = performance.now();
        c.setZoom('x', [lo, lo + span]);
        zoomCost = performance.now() - a;
        i++;
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    frameWork = 0;
    const a = performance.now();
    if (typeof c.settleZoom === 'function') c.settleZoom();
    const settle = performance.now() - a;
    await new Promise((r) => setTimeout(r, 400));
    const settleFrame = frameWork;
    c.renderFrame = orig;
    const drawn = (c.series ?? []).length;
    c.destroy();
    host.remove();
    return { create, relayouts, redraws, frames, settle, settleFrame, drawn };
  }, run);
}

const runs: Run[] = [
  { lines: 100, points: 10_000, rows: true },
  { lines: 100, points: 10_000, rows: false },
  { lines: 1_000, points: 10_000, rows: false, draw: false },
];

test.describe('phase 4d typed-array lines (WebGL2)', () => {
  for (const run of runs) {
    const key = `${run.lines}x${run.points / 1000}k ${run.rows ? 'rows' : 'columns'}`;
    test(`${key}: relayout, redraw and pan`, async ({ page }, info) => {
      test.setTimeout(600_000);
      await open(page);
      // The dev server reloads the page when sources change (other work in progress): reopen and retry.
      let r!: Awaited<ReturnType<typeof measure>>;
      for (let attempt = 0; ; attempt++) {
        try {
          r = await measure(page, run);
          break;
        } catch (e) {
          if (attempt >= 3) throw e;
          await open(page);
        }
      }
      const stats = {
        createMs: +r.create.toFixed(1),
        relayoutMs: +median(r.relayouts).toFixed(1),
        redrawMs: +median(r.redraws).toFixed(1),
        panMedianMs: +median(r.frames).toFixed(1),
        panMaxMs: +Math.max(...r.frames).toFixed(1),
        settleMs: +(r.settle + r.settleFrame).toFixed(1),
      };
      console.log(`[p4d] ${key}:`, JSON.stringify(stats));
      info.annotations.push({ type: `p4d ${key}`, description: JSON.stringify(stats) });
      expect(r.frames.length).toBe(run.draw === false ? 0 : 10);
    });
  }
});
