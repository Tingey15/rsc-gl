import { expect, test } from '@playwright/test';
import { collectProblems, hasWebGPU } from './helpers';

// Opens every docs page (client-side navigation, like a reader clicking through the sidebar)
// and fails on any console error or uncaught exception. Warnings are listed in the report without failing:
// headless browsers emit driver notices, and the context-limit demo on /why-gpu loses WebGL contexts on purpose.
const SWEEP = ['webgl2', 'd3-svg', 'webgpu'] as const;
const SETTLE_MS = 1500;

for (const renderer of SWEEP) {
  test(`every page renders without console problems on ${renderer}`, async ({ page }) => {
    test.setTimeout(10 * 60_000);
    await page.goto(`/?backend=${renderer}`);
    if (renderer === 'webgpu') test.skip(!(await hasWebGPU(page)), 'No WebGPU adapter in this browser');
    const problems = collectProblems(page, { warnings: true });
    const isWarning = (p: { kind: string }) => p.kind === 'console.warn';

    const routes = await page.$$eval('nav.sidebar a[href^="/"]', (as) => [
      ...new Set(as.map((a) => a.getAttribute('href')!).filter((h) => !h.includes('#'))),
    ]);
    expect(routes.length, 'routes found in the sidebar').toBeGreaterThan(50);

    for (const route of routes) {
      await page.evaluate((r) => {
        history.pushState(null, '', r);
        window.dispatchEvent(new PopStateEvent('popstate'));
      }, route);
      await page.waitForTimeout(SETTLE_MS);
    }
    const warnings = [...new Set(problems.filter(isWarning).map((p) => `${p.path}: ${p.text.slice(0, 200)}`))];
    for (const w of warnings) test.info().annotations.push({ type: 'warning', description: w });
    expect(problems.filter((p) => !isWarning(p)), 'console errors and exceptions by page').toEqual([]);
  });
}
