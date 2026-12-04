import { expect, test } from '@playwright/test';
import { collectProblems, hasWebGPU, RENDERERS } from './helpers';

// The docs self-test renders every 2D chart type, reads the pixels back and checks the SVG export.
for (const renderer of RENDERERS) {
  test(`self-test passes on ${renderer}`, async ({ page }) => {
    const problems = collectProblems(page);
    if (renderer === 'webgpu') {
      await page.goto('/');
      test.skip(!(await hasWebGPU(page)), 'No WebGPU adapter in this browser');
    }
    await page.goto(`/dev/self-test?backend=${renderer}`);
    const summary = page.getByTestId('selftest-summary');
    await expect(summary).toHaveAttribute('data-state', 'done');
    if (renderer === 'webgpu') {
      // Software WebGPU adapters can lose the device; the engine then moves to WebGL2, which the webgl2 test covers.
      const used = await page.locator('article [data-renderer]').first().getAttribute('data-renderer');
      test.skip(used !== 'webgpu', `WebGPU device unusable here; charts fell back to ${used}`);
    }

    const failed = await page.locator('[data-testid^="selftest-"]:not([data-testid="selftest-summary"])').evaluateAll((els) =>
      els.filter((e) => !e.textContent?.startsWith('✓')).map((e) => `${e.getAttribute('data-testid')}: ${e.textContent}`),
    );
    expect(failed, 'chart types that failed').toEqual([]);
    await expect(summary).toHaveAttribute('data-ok', 'true');
    expect(problems, 'console errors').toEqual([]);
  });
}
