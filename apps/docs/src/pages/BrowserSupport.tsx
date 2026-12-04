import { withBase } from '../base';
import { Callout, H2, H3, Page } from '../components/docs';
import { CodeBlock } from '../components/highlight';

interface Row {
  feature: string;
  usedFor: string;
  support: string;
  fallback: string;
}

const ROWS: Row[] = [
  {
    feature: 'WebGPU',
    usedFor: 'First-choice renderer: instanced marks with 4× MSAA, compute shaders (GPU decimation, density binning), 3D.',
    support: 'Chromium 113+ on Windows, macOS and ChromeOS (121+ on Android); Safari 26+; Firefox 141+ on Windows, other platforms rolling out.',
    fallback: 'WebGL2 (the default backends are WebGPU, then WebGL2). Compute work runs in a Web Worker or on the main thread instead.',
  },
  {
    feature: 'WebGL2',
    usedFor: 'Second renderer: everything WebGPU draws except compute shaders. One shared context for every chart on the page.',
    support: 'Every current browser (Chrome, Edge, Firefox, Safari 15+), with hardware or software rendering.',
    fallback: 'The D3 SVG or D3 Canvas renderer when you register it (ChartsEngineProvider backends). Without one, the chart shows a short failure message. 3D charts need WebGPU or WebGL2.',
  },
  {
    feature: 'OffscreenCanvas in a worker',
    usedFor: 'Worker rendering (WorkerChart, startChartWorker): the whole chart draws inside a Web Worker. Also the glyph atlas canvas.',
    support: 'Chrome 69+, Firefox 105+, Safari 17+ (WebGL in a worker).',
    fallback: 'Render the same options with a normal chart on the main thread. The glyph atlas uses a DOM canvas when OffscreenCanvas is missing.',
  },
  {
    feature: 'matchMedia (resolution: Ndppx)',
    usedFor: 'Redraws at the new device pixel ratio when the window moves to another screen or the browser zooms.',
    support: 'Every current browser.',
    fallback: 'Without it the chart keeps its first pixel ratio until it is resized; a resize picks up the current ratio.',
  },
  {
    feature: 'Forced colors (forced-colors: active)',
    usedFor: 'High-contrast themes: legend, tooltip, toolbar, marquee and focus outlines switch to system colours.',
    support: 'Chromium 89+ and Firefox 89+ on Windows high-contrast themes. Safari does not report forced colors.',
    fallback: 'The normal theme. Chart marks keep their palette colours in every mode; choose a high-contrast palette or theme for them.',
  },
  {
    feature: 'adoptedStyleSheets (constructed style sheets)',
    usedFor: 'The base, toolbar, marquee and wheel-hint styles are added once per document or shadow root.',
    support: 'Chrome 73+, Firefox 101+, Safari 16.4+.',
    fallback: 'A <style> element in the head (or the shadow root), carrying the chart option nonce for a Content Security Policy.',
  },
];

export function BrowserSupportPage() {
  return (
    <Page
      title="Browser support & CSP"
      lede="Which browser features the charts use, what happens when one is missing, and the Content Security Policy directives a strict site needs."
    >
      <H2>Browser features</H2>
      <p>
        Charts check each feature at run time and fall back on their own; nothing needs a polyfill. Version numbers are the first release with the
        feature enabled by default.
      </p>
      <table className="props">
        <thead>
          <tr>
            <th style={{ width: '17%' }}>Feature</th>
            <th>Used for</th>
            <th style={{ width: '24%' }}>Available in</th>
            <th>Fallback</th>
          </tr>
        </thead>
        <tbody>
          {ROWS.map((r) => (
            <tr key={r.feature}>
              <td>
                <b>{r.feature}</b>
              </td>
              <td>{r.usedFor}</td>
              <td>{r.support}</td>
              <td>{r.fallback}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        To keep charts working on machines with no usable GPU (blocked drivers, some virtual machines), add a D3 renderer after the GPU ones. See{' '}
        <a href={withBase('/why-gpu')}>Choosing a renderer</a>.
      </p>
      <CodeBlock
        code={`import { ChartsEngineProvider, DEFAULT_BACKENDS } from '@rsc-gl/react';
import { d3SvgBackend } from '@rsc-gl/core/d3';

// WebGPU, then WebGL2, then D3 SVG.
<ChartsEngineProvider backends={[...DEFAULT_BACKENDS, d3SvgBackend]}>
  <App />
</ChartsEngineProvider>`}
      />
      <p>
        If the GPU device is lost (a driver reset, a background tab reclaimed), the engine recreates it with a backoff. After three losses in a short window
        it switches to the next renderer in the list.
      </p>

      <H2>Content Security Policy</H2>
      <p>
        The charts load no remote code and never call <code>eval</code>. With a strict policy, check these directives:
      </p>
      <table className="props">
        <thead>
          <tr>
            <th style={{ width: '24%' }}>Directive</th>
            <th>Needed for</th>
            <th>Without it</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>
              <code>worker-src blob:</code>
            </td>
            <td>
              <code>decimateInWorker</code> starts its worker from a <code>blob:</code> URL.
            </td>
            <td>The browser refuses the worker (and logs a CSP violation); decimation runs on the main thread with the same result.</td>
          </tr>
          <tr>
            <td>
              <code>worker-src &apos;self&apos;</code> (or your worker&apos;s origin)
            </td>
            <td>
              <code>WorkerChart</code> and <code>startChartWorker</code>: the worker script is yours, built by your bundler.
            </td>
            <td>Worker rendering cannot start; use a normal chart instead.</td>
          </tr>
          <tr>
            <td>
              <code>style-src &apos;nonce-…&apos;</code>
            </td>
            <td>
              Browsers without constructed style sheets get a <code>&lt;style&gt;</code> element. Pass the nonce with the chart option <code>nonce</code>{' '}
              (constructed style sheets need none).
            </td>
            <td>The chart draws, but its legend, tooltip and toolbar lose their styling in those browsers.</td>
          </tr>
          <tr>
            <td>
              <code>style-src-attr &apos;unsafe-inline&apos;</code>
            </td>
            <td>The default tooltip and the gradient legend set a few inline style attributes (swatch colours, gradient bars).</td>
            <td>Tooltip swatches and gradient legends lose their colour; everything else works.</td>
          </tr>
          <tr>
            <td>
              <code>img-src blob: data:</code>
            </td>
            <td>PNG, JPEG and WebP export and dashboard export rasterize the chart&apos;s SVG through an image.</td>
            <td>Raster export fails; SVG, CSV and the other data exports still work.</td>
          </tr>
        </tbody>
      </table>
      <CodeBlock
        code={`import { Chart, barSeries } from '@rsc-gl/core';

// The same nonce your server puts in the Content-Security-Policy header.
const chart = new Chart(host, { ...options, nonce: cspNonce }, { series: [barSeries], engine });

// React: GLChart takes the engine options as they are.
<GLChart options={{ ...options, nonce: cspNonce }} seriesTypes={[barSeries]} />`}
      />

      <H3>Trusted HTML</H3>
      <p>Two inputs are inserted as HTML on purpose. Pass them only content you control, or sanitize it first:</p>
      <ul>
        <li>
          <b>Custom tooltip strings.</b> A tooltip <code>render</code> function that returns a string is inserted with <code>innerHTML</code>. Escape any data
          values you put in it, or return an <code>HTMLElement</code> (or JSX in the React components) instead.
        </li>
        <li>
          <b>
            <code>serverSvg</code>
          </b>
          . The server-rendered SVG passed to a React chart for hydration is inserted as HTML until the client chart takes over. Pass the string returned by{' '}
          <code>renderToSVGString</code>, not markup from users.
        </li>
      </ul>
      <Callout>
        Text the engine puts into its own markup (legend labels, default tooltip rows, titles, descriptions) is escaped or set as text.
      </Callout>
    </Page>
  );
}
