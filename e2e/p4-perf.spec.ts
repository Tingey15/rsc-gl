import { expect, test, type Page } from '@playwright/test';

/**
 * Phase 4a/4b timing checks on the large scatter demo (/charts/scatter, WebGL2):
 * - a programmatic pan (12 frames by default, `P4_FRAMES`; one `setZoom` per frame), measuring the main-thread
 *   time of each frame (the `setZoom` call plus the chart's `renderFrame`, without the present, which on SwiftShader
 *   waits for the CPU rasterizer), and the settle layout after the gesture;
 * - pointermove over the same spot (hovered item unchanged), measuring the listener time.
 * Headless Chromium runs WebGL2 on SwiftShader (a CPU rasterizer), so the thresholds are loose; the numbers are
 * printed and attached to the test so PERF.md can quote them. Budgets on real hardware: < 4 ms per pan frame for
 * 2M points, < 1 ms per pointermove on 1M points when the hovered item does not change.
 */

type Win = Window & { __core: Record<string, any>; __p4: any };

const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : NaN;
};
const pct = (v: number[], p: number) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor((s.length - 1) * p))] : NaN;
};

/** Opens the scatter page, picks the point count and returns once the big chart has laid out. */
async function openScatter(page: Page, points: number): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.addInitScript(() => ((window as unknown as { __rglPerf: boolean }).__rglPerf = true));
  // The dev server reloads the page when docs or package sources change (other work in progress): retry.
  for (let attempt = 0; ; attempt++) {
    try {
      await page.goto('/charts/scatter?backend=webgl2');
      await page.waitForLoadState('networkidle');
      await page.waitForSelector('.rgl-root');
      await page.evaluate(async () => {
        const w = window as unknown as Win;
        const names = performance.getEntriesByType('resource').map((e) => e.name);
        const idx = names.find((n) => n.split('?')[0].endsWith('/packages/core/src/index.ts'))!;
        w.__core = await import(/* @vite-ignore */ idx);
      });
      const label = `${points.toLocaleString('en-US')} points`;
      const button = page.getByRole('button', { name: label, exact: true });
      await button.scrollIntoViewIfNeeded();
      await button.click();
      await page.waitForFunction(
        (n) => {
          const w = window as unknown as Win;
          if (!w.__core) throw new Error('page reloaded');
          for (const el of document.querySelectorAll('.rgl-root')) {
            const c = w.__core.Chart.fromElement(el);
            const pos = c?.resolvedSeries?.[0]?.options?.positions;
            if (pos && pos.length === n * 2 && c.layoutContext) {
              w.__p4 = c;
              return true;
            }
          }
          return false;
        },
        points,
        { timeout: 60_000 },
      );
      break;
    } catch (e) {
      console.log(`[p4] attempt ${attempt} failed: ${(e as Error).message.split('\n')[0]}`);
      if (attempt >= 3) throw e;
    }
  }
  // The chart in view (off-screen charts do not draw), then let the first frames and any entrance finish.
  await page.evaluate(() => (window as unknown as Win).__p4.root.scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(1500);
}

test.describe('phase 4 performance (WebGL2)', () => {
  test('pan of a 2M-point scatter: per-frame main-thread time', async ({ page }, info) => {
    test.setTimeout(1_200_000);
    // Each frame also waits for SwiftShader to rasterize 2M points (seconds on a CPU): keep the default short.
    const N = Number(process.env.P4_FRAMES ?? 12);
    // The dev server may reload the page mid-measurement (other work in progress): measure again.
    const measure = async () => {
      await openScatter(page, 2_000_000);
      return page.evaluate(async (N) => {
        const c = (window as unknown as Win).__p4;
        const orig = c.renderFrame.bind(c);
        let frameWork = 0;
        let present = 0;
        c.renderFrame = (now: number, force?: boolean) => {
          const t0 = performance.now();
          const r = orig(now, force);
          frameWork += performance.now() - t0;
          return r;
        };
        // Ending the pass presents the frame: on SwiftShader that waits for the CPU rasterizer (the GPU's work).
        const surface = c.surface;
        const begin = surface.beginFrame.bind(surface);
        surface.beginFrame = (o: unknown) => {
          const pass = begin(o);
          const end = pass.end.bind(pass);
          pass.end = () => {
            const t0 = performance.now();
            end();
            present += performance.now() - t0;
          };
          return pass;
        };
        const [d0, d1] = c.cartesianLayout.xAxes[0].scale.domain().map(Number);
        const span = (d1 - d0) / 3;
        const frames: number[] = [];
        const totals: number[] = [];
        let zoomCost = 0;
        await new Promise<void>((resolve) => {
          let i = 0;
          const step = () => {
            // The engine's frame (registered during the previous step) has run just before this callback.
            if (i > 0) {
              frames.push(zoomCost + frameWork - present);
              totals.push(zoomCost + frameWork);
            }
            frameWork = 0;
            present = 0;
            if (i === N) return resolve();
            const lo = d0 + ((d1 - d0 - span) * i) / (N - 1);
            const t0 = performance.now();
            c.setZoom('x', [lo, lo + span]);
            zoomCost = performance.now() - t0;
            i++;
            requestAnimationFrame(step);
          };
          requestAnimationFrame(step);
        });
        // Gesture over: the full layout replaces the transformed preview.
        const t0 = performance.now();
        if (typeof c.settleZoom === 'function') c.settleZoom();
        const settle = performance.now() - t0;
        c.renderFrame = orig;
        surface.beginFrame = begin;
        const zoomMarks = performance.getEntriesByName('rgl:zoom').map((e) => e.duration);
        return { frames, totals, settle, zoomMarks };
      }, N);
    };
    let result: Awaited<ReturnType<typeof measure>> | null = null;
    for (let attempt = 0; !result; attempt++) {
      try {
        result = await measure();
      } catch (e) {
        console.log(`[p4] pan attempt ${attempt} failed: ${(e as Error).message.split('\n')[0]}`);
        if (attempt >= 3) throw e;
      }
    }
    const stats = {
      frames: result.frames.length,
      medianMs: +median(result.frames).toFixed(2),
      p90Ms: +pct(result.frames, 0.9).toFixed(2),
      maxMs: +Math.max(...result.frames).toFixed(2),
      withPresentMedianMs: +median(result.totals).toFixed(2),
      zoomApplyMedianMs: +median(result.zoomMarks).toFixed(2),
      settleMs: +result.settle.toFixed(2),
    };
    console.log('[p4] pan 2M scatter (webgl2/SwiftShader):', JSON.stringify(stats));
    info.annotations.push({ type: 'pan-2M', description: JSON.stringify(stats) });
    expect(result.frames.length).toBe(N);
    // Chart work per frame, without the present (SwiftShader rasterizing on the CPU). Loose: SwiftShader and a
    // busy machine. The real-hardware budget is 4 ms.
    expect(stats.medianMs).toBeLessThan(40);
  });

  test('pointermove over a 1M-point scatter with the hovered item unchanged', async ({ page }, info) => {
    test.setTimeout(600_000);
    await openScatter(page, 1_000_000);
    const result = await page.evaluate(async () => {
      const c = (window as unknown as Win).__p4;
      const el: HTMLElement = c.plotEl;
      const r = el.getBoundingClientRect();
      const plot = c.layoutContext.plot;
      const x = r.left + plot.x + plot.width / 2;
      const y = r.top + plot.y + plot.height / 2;
      const move = (dx: number) => el.dispatchEvent(new PointerEvent('pointermove', { clientX: x + dx, clientY: y, bubbles: true, pointerId: 1, pointerType: 'mouse' }));
      // Warm up: the first move builds the hit index and the tooltip.
      move(0);
      await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
      move(0);
      const times: number[] = [];
      for (let i = 0; i < 60; i++) {
        const t0 = performance.now();
        // Sub-pixel jitter: the same item stays under the pointer.
        move((i % 2) * 0.25);
        times.push(performance.now() - t0);
      }
      return times;
    });
    const stats = { moves: result.length, medianMs: +median(result).toFixed(3), p90Ms: +pct(result, 0.9).toFixed(3), maxMs: +Math.max(...result).toFixed(3) };
    console.log('[p4] pointermove 1M scatter, same item (webgl2/SwiftShader):', JSON.stringify(stats));
    info.annotations.push({ type: 'hover-1M', description: JSON.stringify(stats) });
    expect(stats.medianMs).toBeLessThan(5);
  });
});
