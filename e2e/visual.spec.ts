import { expect, test, type Page } from '@playwright/test';
import { collectProblems } from './helpers';

// Visual regression baselines (run with `npm run test:visual`, refresh with `npm run test:visual:update`).
// Runs in the `visual` project of playwright.config.ts: 1280x900 viewport, device scale factor 1, light theme,
// reduced motion. Snapshots are stored per platform next to this file; CI (Linux) needs Linux baselines,
// which have to be generated on Linux (see the `visual` job in .github/workflows/ci.yml).
//
// Everything rendered here is deterministic: the self-test cases use fixed data with skipAnimation, the docs
// demos use the seeded generator from demos/data.ts, and the dashboard dates count from a fixed day.
// While screenshots are taken, e2e/visual.css hides the self-test status text (its width varies between runs) and
// the frame-rate counter, and unpins the sticky top bar.

const RENDERERS = ['webgl2', 'd3-svg', 'd3-canvas'] as const;

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Waits for web fonts and two animation frames, so text and the last chart frame are on screen. */
async function settle(page: Page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
}

for (const renderer of RENDERERS) {
  test(`self-test charts look the same on ${renderer}`, async ({ page }) => {
    const problems = collectProblems(page);
    await page.goto(`/dev/self-test?backend=${renderer}`);
    const summary = page.getByTestId('selftest-summary');
    await expect(summary).toHaveAttribute('data-state', 'done');
    const used = await page.locator('article [data-renderer]').first().getAttribute('data-renderer');
    expect(used, 'renderer in use').toBe(renderer);
    await settle(page);

    // Every card on the page, so a chart type added to the self-test gets a baseline on the next update.
    const status = page.locator('[data-testid^="selftest-"]:not([data-testid="selftest-summary"])');
    const names = await status.evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')!.slice('selftest-'.length)));
    expect(names.length, 'self-test cards').toBeGreaterThan(30);
    for (const name of names) {
      const label = page.getByTestId(`selftest-${name}`);
      // The card: header row (name + status) and the chart.
      const card = label.locator('xpath=../..');
      await card.scrollIntoViewIfNeeded();
      await expect.soft(card, name).toHaveScreenshot(`selftest-${renderer}-${slug(name)}.png`);
    }
    // The self-test did not start over while the screenshots were taken.
    await expect(summary).toHaveAttribute('data-state', 'done');
    expect(problems, 'console errors').toEqual([]);
  });
}

/** Docs pages: the first demo preview (or a given element), on WebGL2 unless listed otherwise. */
const PAGES: { name: string; path: string; target: string; renderers: readonly string[]; is3d?: boolean }[] = [
  { name: 'bars', path: '/charts/bars', target: '.demo-preview', renderers: ['webgl2', 'd3-svg'] },
  { name: 'pie', path: '/charts/pie', target: '.demo-preview', renderers: ['webgl2', 'd3-svg'] },
  { name: '3d-bars', path: '/3d/bars', target: '.demo-preview', renderers: ['webgl2'], is3d: true },
  { name: 'dashboard', path: '/dashboard', target: '.dash', renderers: ['webgl2'] },
];

for (const p of PAGES) {
  for (const renderer of p.renderers) {
    test(`${p.path} looks the same on ${renderer}`, async ({ page }) => {
      const problems = collectProblems(page);
      await page.goto(`${p.path}?backend=${renderer}`);
      const target = page.locator(p.target).first();
      await expect(target).toBeVisible();
      // Wait until every chart inside has picked its renderer (2D roots and 3D roots both carry data-renderer).
      const charts = target.locator('[data-renderer]');
      await expect(charts.first()).toHaveAttribute('data-renderer', renderer);
      await settle(page);
      // The 3D scene is lit and shaded per pixel; allow a little more edge noise there.
      await expect(target).toHaveScreenshot(`page-${p.name}-${renderer}.png`, p.is3d ? { maxDiffPixelRatio: 0.02 } : {});
      expect(problems, 'console errors').toEqual([]);
    });
  }
}
