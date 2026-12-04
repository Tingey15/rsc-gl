import { expect, test, type Page } from '@playwright/test';
import { collectProblems } from './helpers';

/**
 * Drilldown (treemap and sunburst) and library binning (binned heatmap, showcase density map) on the
 * docs demos, on WebGL2 and D3 SVG. Set SHOTS to a folder to save screenshots along the way.
 */

const SHOTS = process.env.SHOTS;
const shot = async (page: Page, name: string, el = page.locator('body')) => {
  if (SHOTS) await el.screenshot({ path: `${SHOTS}/${name}.png` });
};

for (const backend of ['webgl2', 'd3-svg'] as const) {
  test(`drilldown on the treemap and sunburst (${backend})`, async ({ page }) => {
    const problems = collectProblems(page);
    await page.goto(`/charts/treemap?backend=${backend}`);
    const demo = page.locator('section', { has: page.getByTestId('drill-path') });
    await demo.scrollIntoViewIfNeeded();
    const readout = demo.getByTestId('drill-path');
    const nav = demo.getByRole('navigation', { name: 'Drilldown path' });
    await expect(nav.getByRole('button')).toHaveText(['Portfolio']);
    await expect(nav.locator('[aria-current="location"]')).toHaveText('Portfolio');
    const plot = demo.locator('.rgl-plot');
    await page.waitForTimeout(800);
    await shot(page, `tm-top-${backend}`, demo);

    // A tile near the top left (the largest group): zooms into the group that holds it.
    const box = (await plot.boundingBox())!;
    await page.mouse.click(box.x + 90, box.y + 110);
    await expect(readout).not.toHaveText('Path: (top)');
    const path = ((await readout.textContent()) ?? '').replace('Path: ', '').split(' / ');
    await expect(nav.getByRole('button')).toHaveText(['Portfolio', ...path]);
    await expect(nav.locator('[aria-current="location"]')).toHaveText(path[path.length - 1]);
    await page.waitForTimeout(800);
    await shot(page, `tm-drilled-${backend}`, demo);

    // Keyboard: Backspace on the chart goes up a level.
    await demo.locator('.rgl-root').focus();
    await page.keyboard.press('Backspace');
    await expect(readout).toHaveText(path.length > 1 ? `Path: ${path.slice(0, -1).join(' / ')}` : 'Path: (top)');
    // The breadcrumb's first crumb returns to the top.
    if (path.length > 1) {
      await nav.getByRole('button').first().click();
      await expect(readout).toHaveText('Path: (top)');
    }

    // Sunburst: click a ring arc, then the center disc goes back up.
    await demo.getByRole('button', { name: 'Sunburst' }).click();
    await page.waitForTimeout(800);
    const sb = (await demo.locator('.rgl-plot').boundingBox())!;
    const cx = sb.x + sb.width / 2;
    const cy = sb.y + 30 + (sb.height - 30) / 2;
    await shot(page, `sb-top-${backend}`, demo);
    await page.mouse.click(cx + 70, cy - 20);
    await expect(readout).not.toHaveText('Path: (top)');
    await page.waitForTimeout(800);
    await shot(page, `sb-drilled-${backend}`, demo);
    const sbPath = ((await readout.textContent()) ?? '').replace('Path: ', '').split(' / ');
    await page.mouse.click(cx, cy);
    await expect(readout).toHaveText(sbPath.length > 1 ? `Path: ${sbPath.slice(0, -1).join(' / ')}` : 'Path: (top)');
    expect(problems).toEqual([]);
  });

  test(`binned heatmap and density map (${backend})`, async ({ page }) => {
    const problems = collectProblems(page);
    await page.goto(`/charts/heatmap?backend=${backend}`);
    const demo = page.locator('section', { hasText: 'Raw points instead of cells' });
    await demo.scrollIntoViewIfNeeded();
    // The x axis lists the bins (0–2, 2–4, …) and the legend's maximum is a count.
    await expect(demo.locator('.rgl-root')).toBeVisible();
    await page.waitForTimeout(1200);
    await shot(page, `heatmap-binned-${backend}`, demo);
    const summary = await demo.locator('.rgl-root').getAttribute('aria-label');
    expect(summary ?? '').not.toBe('');
    const table = await demo.locator('.rgl-root').evaluate((el) => el.textContent ?? '');
    expect(table).toContain('0–2');

    await page.goto(`/showcase?backend=${backend}`);
    // The density map bins through the library (`binPoints2D` on WebGPU, `createBinningWorker` otherwise).
    const binning = page.getByRole('group', { name: 'Binning' });
    await binning.scrollIntoViewIfNeeded();
    const map = page.locator('div', { has: binning }).filter({ has: page.locator('.rgl-root') }).last();
    const cells = page.getByText('Cells drawn', { exact: true }).locator('..');
    await expect.poll(async () => (await cells.textContent()) ?? '', { timeout: 60_000 }).toMatch(/Cells drawn\D*\d/);
    await page.waitForTimeout(500);
    await shot(page, `density-${backend}`, map);
    expect(problems).toEqual([]);
  });
}
