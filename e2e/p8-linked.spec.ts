import { expect, test, type Page } from '@playwright/test';

/**
 * Linked charts on the docs demo (/features/linked-charts): a line chart, a bar chart of the same dates and a
 * scatter chart on a time axis share one `<ChartGroup>`. Hovering the line chart shows the tooltip and the
 * crosshair value in the other two, and Ctrl + wheel over it zooms the others. Runs on WebGL2 and D3 SVG.
 */

const CHARTS = ['.linked-visits', '.linked-orders', '.linked-deals'] as const;

type Win = Window & { __core: Record<string, any> };

/** Opens the demo and imports the core module the page itself uses (to reach the engine charts). */
async function open(page: Page, backend: string): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 1100 });
  await page.goto(`/features/linked-charts?backend=${backend}`);
  for (const c of CHARTS) await page.waitForSelector(`${c} .rgl-root`);
  await page.evaluate(async () => {
    const names = performance.getEntriesByType('resource').map((e) => e.name);
    const idx = names.find((n) => n.split('?')[0].endsWith('/packages/core/src/index.ts'))!;
    (window as unknown as Win).__core = await import(/* @vite-ignore */ idx);
  });
  // Wait for a first layout of each chart.
  await page.waitForFunction((sel) => sel.every((s) => (window as unknown as Win).__core.Chart.fromElement(document.querySelector(`${s} .rgl-root`))?.cartesianLayout), [...CHARTS]);
  await page.locator(CHARTS[0]).scrollIntoViewIfNeeded();
}

/** Screen point of the i-th date of the line chart (at mid height of its plot). */
async function pointOnVisits(page: Page, i: number): Promise<{ x: number; y: number }> {
  return page.evaluate(
    ({ sel, i }) => {
      const chart = (window as unknown as Win).__core.Chart.fromElement(document.querySelector(`${sel} .rgl-root`));
      const axis = chart.cartesianLayout.xAxes[0];
      const value = axis.scale.domain()[0] instanceof Date ? new Date(axis.scale.domain()[0].getTime() + i * 864e5) : axis.scale.domain()[0] + i * 864e5;
      const r = chart.plotEl.getBoundingClientRect();
      return { x: r.left + axis.scale.map(value), y: r.top + r.height / 2 };
    },
    { sel: CHARTS[0], i },
  );
}

/** What a chart shows for linked hover: its value, and whether its tooltip is open. */
const linkedState = (page: Page, sel: string) =>
  page.evaluate((sel) => {
    const chart = (window as unknown as Win).__core.Chart.fromElement(document.querySelector(`${sel} .rgl-root`));
    const v = chart.linkedHover?.value;
    return { value: v === undefined || v === null ? null : Number(v instanceof Date ? v.getTime() : v), tip: chart.tooltipEl.hasAttribute('data-open') };
  }, sel);

/** The zoom window of a chart's x axis (null when not zoomed). */
const xWindow = (page: Page, sel: string) =>
  page.evaluate((sel) => {
    const chart = (window as unknown as Win).__core.Chart.fromElement(document.querySelector(`${sel} .rgl-root`));
    return chart.getZoom(chart.cartesianLayout.xAxes[0].id) ?? null;
  }, sel);

for (const backend of ['webgl2', 'd3-svg']) {
  test.describe(`linked charts (${backend})`, () => {
    test('hovering one chart shows tooltip and crosshair value in the others', async ({ page }) => {
      await open(page, backend);
      const p = await pointOnVisits(page, 10);
      await page.mouse.move(p.x, p.y);
      await page.mouse.move(p.x + 1, p.y);
      const day10 = Date.UTC(2025, 2, 11);
      await expect.poll(() => linkedState(page, CHARTS[1]), { timeout: 5000 }).toEqual({ value: day10, tip: true });
      const deals = await linkedState(page, CHARTS[2]);
      expect(deals.tip).toBe(true);
      // The scatter shows the hovered date (its nearest deal sits a few hours later).
      expect(Math.abs((deals.value ?? 0) - day10)).toBeLessThan(864e5);
      await expect(page.locator(`${CHARTS[1]} .rgl-tooltip[data-open]`)).toBeVisible();

      // Leaving clears the others.
      await page.mouse.move(5, 5);
      await expect.poll(() => linkedState(page, CHARTS[1]), { timeout: 5000 }).toEqual({ value: null, tip: false });
    });

    test('Ctrl + wheel on one chart zooms the others', async ({ page }) => {
      await open(page, backend);
      expect(await xWindow(page, CHARTS[1])).toBeNull();
      expect(await xWindow(page, CHARTS[2])).toBeNull();
      const p = await pointOnVisits(page, 20);
      await page.mouse.move(p.x, p.y);
      await page.keyboard.down('Control');
      for (let i = 0; i < 4; i++) await page.mouse.wheel(0, -200);
      await page.keyboard.up('Control');
      await expect.poll(() => xWindow(page, CHARTS[0]), { timeout: 5000 }).not.toBeNull();
      await expect.poll(() => xWindow(page, CHARTS[1]), { timeout: 5000 }).not.toBeNull();
      await expect.poll(() => xWindow(page, CHARTS[2]), { timeout: 5000 }).not.toBeNull();
    });
  });
}
