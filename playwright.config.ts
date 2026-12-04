import { defineConfig, devices } from '@playwright/test';

// SwiftShader WebGL2 in headless Chromium; WebGPU is best effort (tests skip without an adapter).
const chromiumArgs = ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-unsafe-webgpu'];

// Browser tests drive the docs site: the rendering self-test on every renderer and a sweep of every page.
// Locally they reuse a running `npm run dev` (port 5199); in CI they start it.
//
// Two projects:
// - `chromium`: functional browser tests (`npm run test:e2e`).
// - `visual`: screenshot comparisons in e2e/visual.spec.ts (`npm run test:visual`). Baselines are stored per
//   platform (`*-visual-win32.png`, `*-visual-linux.png`, ...) because fonts and the software rasterizer differ
//   between operating systems. Linux baselines for CI must be generated on Linux (in CI or a Linux container):
//   see the `visual` job in .github/workflows/ci.yml.
export default defineConfig({
  testDir: 'e2e',
  timeout: 120_000,
  expect: {
    timeout: 60_000,
    toHaveScreenshot: {
      // SwiftShader output is bit-for-bit stable on one machine; the tolerance absorbs anti-aliasing noise
      // at mark and glyph edges while still catching a missing, moved or recoloured mark.
      threshold: 0.2,
      maxDiffPixelRatio: 0.01,
      animations: 'disabled',
      caret: 'hide',
      scale: 'css',
      // Unpins the sticky top bar and hides the frame-rate counter while screenshots are taken.
      stylePath: './e2e/visual.css',
    },
  },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    baseURL: 'http://localhost:5199',
    trace: 'retain-on-failure',
    // Charts honour reduced motion; tests want finished frames quickly.
    reducedMotion: 'reduce',
  },
  projects: [
    {
      name: 'chromium',
      testIgnore: /visual\.spec\.ts$/,
      use: {
        ...devices['Desktop Chrome'],
        launchOptions: { args: chromiumArgs },
      },
    },
    {
      name: 'visual',
      testMatch: /visual\.spec\.ts$/,
      use: {
        ...devices['Desktop Chrome'],
        // Fixed layout and pixel density, light theme, no motion: screenshots depend only on the rendering.
        viewport: { width: 1280, height: 900 },
        deviceScaleFactor: 1,
        colorScheme: 'light',
        reducedMotion: 'reduce',
        locale: 'en-US',
        timezoneId: 'UTC',
        launchOptions: { args: [...chromiumArgs, '--font-render-hinting=none', '--disable-lcd-text'] },
      },
    },
  ],
  webServer: {
    command: 'npm run dev -w @rsc-gl/docs',
    url: 'http://localhost:5199',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
