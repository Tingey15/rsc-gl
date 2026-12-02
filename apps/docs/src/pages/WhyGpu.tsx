import { withBase } from '../base';
import { useEffect, useState, type ReactNode } from 'react';
import { RenderEngine } from '@rsc-gl/core';
import { Callout, Demo, H2, H3, Page, PropsTable } from '../components/docs';
import { CodeBlock } from '../components/highlight';
import SizeChart, { SIZES, SizeTable, sizeOf } from '../demos/why/SizeChart';
import SizeChartSrc from '../demos/why/SizeChart.tsx?raw';
import CodeCompare, { D3_LINES, GL_LINES } from '../demos/why/CodeCompare';
import StressRace from '../demos/why/StressRace';
import StressRaceSrc from '../demos/why/StressRace.tsx?raw';

/* ---------------------------------------------------------------- live capability panel */

interface Caps {
  webgpu: 'yes' | 'no' | 'checking';
  adapter?: string;
  limits?: { label: string; value: string }[];
  features?: string[];
  webgl2: boolean;
  glMaxTexture?: number;
  active: string | null;
  cores: number;
  dpr: number;
}

function useCaps(): Caps {
  const [caps, setCaps] = useState<Caps>({ webgpu: 'checking', webgl2: false, active: null, cores: navigator.hardwareConcurrency ?? 0, dpr: window.devicePixelRatio || 1 });
  useEffect(() => {
    let cancelled = false;
    const gl = document.createElement('canvas').getContext('webgl2');
    const glMaxTexture = gl ? (gl.getParameter(gl.MAX_TEXTURE_SIZE) as number) : undefined;
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    const active = RenderEngine.all().find((e) => e.gpu && e.size > 0)?.backend ?? null;
    const base = { webgl2: !!gl, glMaxTexture, active };
    const gpu = (navigator as Navigator & { gpu?: GPU }).gpu;
    if (!gpu) {
      setCaps((c) => ({ ...c, ...base, webgpu: 'no' }));
      return;
    }
    gpu.requestAdapter().then((a) => {
      if (cancelled) return;
      if (!a) return setCaps((c) => ({ ...c, ...base, webgpu: 'no' }));
      const info = (a as GPUAdapter & { info?: { vendor?: string; architecture?: string } }).info;
      const L = a.limits;
      setCaps((c) => ({
        ...c,
        ...base,
        webgpu: 'yes',
        adapter: [info?.vendor, info?.architecture].filter(Boolean).join(' · ') || 'available',
        features: [...a.features].sort().slice(0, 12),
        limits: [
          { label: 'Max texture size', value: `${L.maxTextureDimension2D}px` },
          { label: 'Max buffer size', value: `${Math.round(L.maxBufferSize / 1024 / 1024)} MB` },
          { label: 'Max storage buffer', value: `${Math.round(L.maxStorageBufferBindingSize / 1024 / 1024)} MB` },
          { label: 'Compute workgroup size', value: `${L.maxComputeWorkgroupSizeX}` },
          { label: 'Vertex attributes', value: `${L.maxVertexAttributes}` },
        ],
      }));
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return caps;
}

function Pill({ ok, children }: { ok: boolean | null; children: ReactNode }) {
  const color = ok === null ? 'var(--muted)' : ok ? 'var(--ok-text)' : 'var(--bad-text)';
  return <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '2px 10px', borderRadius: 999, border: `1px solid ${color}`, color, fontSize: 12, fontWeight: 600 }}>{children}</span>;
}

function CapabilityPanel() {
  const c = useCaps();
  return (
    <div style={{ border: '1px solid var(--border)', borderRadius: 12, padding: 16, display: 'grid', gap: 12 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <Pill ok={c.webgpu === 'checking' ? null : c.webgpu === 'yes'}>WebGPU {c.webgpu === 'checking' ? '…' : c.webgpu === 'yes' ? 'available' : 'not available'}</Pill>
        <Pill ok={c.webgl2}>WebGL2 {c.webgl2 ? 'available' : 'not available'}</Pill>
        <Pill ok={c.webgpu === 'checking' ? null : c.webgpu === 'yes' || c.webgl2}>
          Charts here render with: {c.active ?? (c.webgpu === 'checking' ? '…' : c.webgpu === 'yes' ? 'webgpu' : c.webgl2 ? 'webgl2' : 'SVG fallback (server)')}
        </Pill>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 8, fontSize: 13 }}>
        {c.adapter && <Stat label="WebGPU adapter" value={c.adapter} />}
        {c.limits?.map((l) => <Stat key={l.label} label={l.label} value={l.value} />)}
        {c.glMaxTexture && <Stat label="WebGL2 max texture" value={`${c.glMaxTexture}px`} />}
        <Stat label="CPU threads" value={String(c.cores || '?')} />
        <Stat label="Device pixel ratio" value={String(c.dpr)} />
      </div>
      {c.features?.length ? <div style={{ fontSize: 12, color: 'var(--muted)' }}>WebGPU features: {c.features.join(', ')}</div> : null}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ border: '1px solid var(--border)', borderRadius: 8, padding: '8px 10px' }}>
      <div style={{ fontSize: 11, color: 'var(--muted)' }}>{label}</div>
      <div style={{ fontWeight: 700 }}>{value}</div>
    </div>
  );
}

/* ---------------------------------------------------------------- diagrams */

function Layers() {
  const box = (title: string, text: string, accent: string) => (
    <div style={{ border: `1px solid ${accent}`, borderRadius: 10, padding: '10px 12px', background: 'var(--soft, transparent)' }}>
      <div style={{ fontWeight: 700 }}>
        <span aria-hidden style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 2, background: accent, marginRight: 8, verticalAlign: 'middle' }} />
        {title}
      </div>
      <div style={{ fontSize: 13, color: 'var(--muted)' }}>{text}</div>
    </div>
  );
  return (
    <div style={{ display: 'grid', gap: 8 }}>
      {box('@rsc-gl/react · @rsc-gl/3d/react', 'Children API and props API; slots, hooks, worker and SSR components.', '#a656d6')}
      {box('@rsc-gl/core', 'Normalization, scales, layout, series renderers, marks, animation, interaction, a11y, export, plugins.', '#4f6bed')}
      {box('@rsc-gl/gpu (HAL)', 'Device · Buffer · Texture · Pipeline · RenderPass · RenderTarget · Compute — shaped like WebGPU.', '#2fa37a')}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
        {box('@rsc-gl/gpu/webgpu', 'WGSL · MSAA ×4 · compute shaders · one device, many canvases.', '#e06d3c')}
        {box('@rsc-gl/gpu/webgl2', 'GLSL ES 3.00 · one shared context · blit per chart.', '#d9a400')}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- download size and D3 comparison */

const gz = (id: string) => {
  const e = sizeOf(id);
  return e ? `${e.gzipKB.toLocaleString('en-US', { maximumFractionDigits: 1 })} KB` : '?';
};
const measuredOn = new Date(SIZES.measuredAt).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });

const D3_ROWS: { aspect: string; svg: ReactNode; canvas: ReactNode; gl: ReactNode }[] = [
  {
    aspect: 'Points drawn smoothly',
    svg: 'About 5,000–10,000 elements before updates stutter',
    canvas: 'About 100,000 per frame, depending on the device',
    gl: 'Millions; cost follows screen size more than data size',
  },
  {
    aspect: 'Hover and hit-testing',
    svg: 'DOM events per element (slow with many nodes)',
    canvas: 'Manual: a quadtree or Delaunay index you build and query',
    gl: 'Built in (spatial index in 2D, GPU picking in 3D)',
  },
  {
    aspect: 'Animating large data',
    svg: 'One transition per element; a few thousand at most',
    canvas: 'You interpolate and redraw every point on the CPU each frame',
    gl: 'Transitions and highlight fades run on the GPU; new data or a new view still needs one CPU layout pass',
  },
  {
    aspect: 'Accessibility',
    svg: 'Manual ARIA on elements you create',
    canvas: 'Nothing by default; you build a parallel DOM',
    gl: 'Keyboard navigation, live region and generated description built in',
  },
  { aspect: 'Tooltips, legend, zoom', svg: 'Manual (d3-zoom helps with zoom)', canvas: 'Manual', gl: 'Built in, configurable, replaceable with React' },
  { aspect: 'Export', svg: 'Serialize the DOM yourself; inline the styles', canvas: 'Raster only (toDataURL)', gl: 'PNG, vector SVG, CSV, print' },
  {
    aspect: 'Bundle (gzip)',
    svg: `${gz('d3-bar')} for the modules a bar chart needs (${gz('d3-full')} for all of D3), plus your chart code`,
    canvas: 'Same as SVG, plus your drawing code',
    gl: `${gz('bar')} for a bar chart with the 2D features above; zoom and the toolbar load on demand (about ${sizeOf('bar')?.onDemandGzipKB ?? 10} KB more)`,
  },
  {
    aspect: 'Code for one interactive bar chart',
    svg: `About ${D3_LINES} lines (example below)`,
    canvas: 'More than SVG: hit-testing and focus are manual',
    gl: `About ${GL_LINES} lines`,
  },
  {
    aspect: 'Learning curve',
    svg: 'Steep: selections, data joins, scales, axes, transitions',
    canvas: 'Steeper: the same plus the Canvas API and your own hit-testing',
    gl: 'Component props; shaders only if you write custom marks',
  },
];

function D3Table() {
  const cell = { padding: '8px 10px', borderBottom: '1px solid var(--border)', textAlign: 'left' as const, fontSize: 13, verticalAlign: 'top' as const };
  const head = { ...cell, fontSize: 11, textTransform: 'uppercase' as const, letterSpacing: 0.5, color: 'var(--muted)' };
  return (
    <div tabIndex={0} role="region" aria-label="D3 and RSC-GL comparison table" style={{ overflowX: 'auto', margin: '12px 0' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 620 }}>
        <thead>
          <tr>
            <th style={head}>
              <span className="sr-only">Aspect</span>
            </th>
            <th style={head}>D3 + SVG</th>
            <th style={head}>D3 + Canvas 2D</th>
            <th style={head}>RSC-GL</th>
          </tr>
        </thead>
        <tbody>
          {D3_ROWS.map((r) => (
            <tr key={r.aspect}>
              <th scope="row" style={{ ...cell, fontWeight: 700 }}>
                {r.aspect}
              </th>
              <td style={cell}>{r.svg}</td>
              <td style={cell}>{r.canvas}</td>
              <td style={cell}>{r.gl}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Features documented on this site that D3 cannot match, or only with bespoke code that does not scale. */
const BEYOND_D3: { feature: string; href: string; d3: ReactNode; gl: ReactNode }[] = [
  {
    feature: 'Loading → chart morph',
    href: '/features/loading',
    d3: 'No built-in equivalent. Each chart type would need its own hand-written tweens from a loader drawing to its marks, and SVG pays a DOM attribute write per mark per frame while they travel.',
    gl: 'The loader is a morph source every mark kind asks for its start and its path, so all chart types get it. Straight moves interpolate in the vertex shader; curved ones are computed per frame for up to 5,000 marks.',
  },
  {
    feature: 'Chart-type morphing',
    href: '/features/morph',
    d3: 'Bars are <rect>, slices are <path>: morphing one into the other needs path conversion and shape interpolation for every pair of types.',
    gl: 'Every type draws with the same instanced primitives, so one chart type turns into another in a single transition, with no conversion code per pair of types.',
  },
  {
    feature: '2D → 3D',
    href: '/features/2d-to-3d',
    d3: 'D3 has no 3D renderer, and SVG and Canvas 2D have no depth buffer. You would hand off to a separate 3D library and fake the transition between them.',
    gl: 'The 2D chart and its 3D view share one renderer and one camera, so the flat chart tilts into depth without a cut.',
  },
  {
    feature: '3D charts',
    href: '/3d/bars',
    d3: 'Only hand-projected drawings: no lighting, no depth testing, and no orbiting camera at frame rate.',
    gl: 'Lit, depth-tested bars, surfaces, globes and networks with an orbiting camera, hover and keyboard access.',
  },
  {
    feature: 'Millions of points',
    href: '/showcase',
    d3: 'SVG typically slows down past about 10,000 elements; Canvas 2D redraws every point on the CPU for each frame of a hover, fade or pan.',
    gl: 'One draw call per mark kind; highlight fades are a uniform, and hover uses a spatial index instead of DOM events.',
  },
  {
    feature: 'GPU compute (decimation)',
    href: '/features/gpu-compute',
    d3: 'Reducing a million-point series to what the screen can show runs in JavaScript on the main thread, blocking input while it works.',
    gl: 'Min-max decimation runs in a WebGPU compute shader, one invocation per pixel bucket, or in a worker, with a CPU fallback.',
  },
  {
    feature: 'Rendering in a worker',
    href: '/features/worker-rendering',
    d3: 'D3 + SVG needs the DOM, which workers do not have. Canvas 2D in an OffscreenCanvas works, but still draws every mark on the CPU.',
    gl: 'A whole chart, interaction included, renders off the main thread with OffscreenCanvas.',
  },
  {
    feature: 'Animated updates at scale',
    href: '/features/animation',
    d3: 'One transition per element: thousands of timers and attribute writes per frame.',
    gl: 'Start and end states are uploaded once; the vertex shader interpolates them, so a frame typically costs one uniform write.',
  },
  {
    feature: 'Many charts on one page',
    href: '/dashboard',
    d3: 'A dashboard of SVG charts with thousands of marks each makes a very large DOM; every chart lays out and paints on its own.',
    gl: 'All charts share one GPU device, and each canvas redraws only when something changes: data, hover, a resize or an animation.',
  },
];

function BeyondD3Table() {
  // Three columns on wide screens; on phones each row becomes a card (see .beyond in styles.css).
  return (
    <table className="beyond">
      <thead>
        <tr>
          <th>Feature</th>
          <th>Why D3 cannot match it</th>
          <th>How WebGPU / WebGL2 does it</th>
        </tr>
      </thead>
      <tbody>
        {BEYOND_D3.map((r) => (
          <tr key={r.feature}>
            <th scope="row">
              <a href={withBase(r.href)}>{r.feature}</a>
            </th>
            <td data-label="D3">{r.d3}</td>
            <td data-label="WebGPU / WebGL2">{r.gl}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/* ---------------------------------------------------------------- page */

export function WhyGpuPage() {
  return (
    <Page title="Why WebGPU + WebGL2" lede="Why the engine renders on the GPU, why it targets both APIs, how it keeps bundles small, and what happens inside a frame.">
      <H2>Your browser</H2>
      <p>Live capabilities of the browser you are using right now. Every chart on this site picks the best backend automatically; the header toggle forces one.</p>
      <CapabilityPanel />

      <H2>Why render charts on the GPU</H2>
      <p>
        SVG and DOM-based charts create one element per mark. Every element is styled, laid out, painted and composited by the browser, and every update
        walks those nodes again. Canvas2D avoids the DOM but still rasterizes each shape on the CPU, one draw command at a time. Both approaches scale with the
        number of marks, so tens of thousands of points become slow and a million points stall the page.
      </p>
      <p>
        A GPU renderer sends data once, as compact typed arrays, and draws thousands to millions of marks with a handful of instanced draw calls. Shapes are
        computed per pixel by shaders, so cost depends on screen size far more than on data size.
      </p>
      <PropsTable
        rows={[
          { name: 'Marks per draw', type: 'GPU instancing', description: 'One draw call renders every bar / point / slice of a series; the CPU never touches individual marks while drawing.' },
          { name: 'Animation', type: 'GPU interpolation', description: 'Each instance stores from / to state. A transition typically costs one uniform write per frame, not a re-layout of every mark.' },
          { name: 'Crispness', type: 'Signed distance fields', description: 'Rounded bars, symbols, slices and line joins are evaluated per pixel with analytic anti-aliasing at any DPR or zoom.' },
          { name: 'Large data', type: 'Sampling + compute', description: 'LTTB / min-max / M4 sampling, worker decimation, and WebGPU compute shaders that reduce millions of samples in milliseconds.' },
          { name: 'Many charts', type: 'One device', description: 'All charts share one GPU device and one frame loop, so dashboards with dozens of charts never hit browser context limits.' },
        ]}
      />
      <Callout>
        See it side by side on the <a href={withBase('/benchmark')}>benchmark page</a>: the same data rendered by the legacy SVG/Canvas library and by this engine, up to
        one million points. The <a href={withBase('/showcase')}>showcase</a> runs workloads that SVG and Canvas 2D struggle with: a 1M-row crossfilter, a
        2M-point density map and 64 charts on one device.
      </Callout>

      <H2>Why WebGPU first</H2>
      <ul>
        <li>
          <b>Lower overhead.</b> Pipelines, bind groups and command buffers are validated once and replayed cheaply, which keeps per-frame CPU work flat as
          the number of charts grows.
        </li>
        <li>
          <b>Compute shaders.</b> Data reduction (min-max decimation of millions of samples, binning) runs on the GPU and returns only what is drawn. See{' '}
          <a href={withBase('/features/gpu-compute')}>GPU compute</a>.
        </li>
        <li>
          <b>One device, many canvases.</b> A single WebGPU device presents to every chart canvas on the page, with 4× MSAA per surface.
        </li>
        <li>
          <b>Modern shading language.</b> WGSL with explicit layouts; storage buffers and render targets make GPU picking and offscreen work straightforward.
        </li>
        <li>
          <b>Workers.</b> WebGPU and OffscreenCanvas let a whole chart render inside a Web Worker. See <a href={withBase('/features/worker-rendering')}>worker rendering</a>.
        </li>
      </ul>

      <H2>Why WebGL2 as well</H2>
      <ul>
        <li>
          <b>Reach.</b> WebGL2 runs in essentially every current browser and on older GPUs and drivers where WebGPU is unavailable or disabled by policy.
        </li>
        <li>
          <b>Same features.</b> Every mark ships both GLSL ES 3.00 and WGSL behind one contract, so charts look and behave the same on either backend; the
          rendering self-test checks this pixel by pixel.
        </li>
        <li>
          <b>No context limit.</b> Browsers cap WebGL contexts (often around 16). The WebGL2 backend uses one shared context, renders each chart into a
          scissored region and blits it to the chart&apos;s own canvas, so a page can hold any number of charts.
        </li>
        <li>
          <b>Automatic fallback.</b> The engine tries WebGPU, then WebGL2. Device loss (driver reset, tab backgrounding) is recovered transparently.
        </li>
      </ul>

      <H2>Architecture</H2>
      <Layers />
      <H3>One shader contract, two languages</H3>
      <p>
        Each mark declares its uniforms once. The HAL generates the GLSL uniform block and the WGSL struct from that single layout, restricted to{' '}
        <code>f32 / vec2 / vec4 / mat4</code> so std140 and WGSL packing are byte-identical. Attribute locations are shared, so the same instance buffers
        feed both backends.
      </p>
      <CodeBlock
        code={`// One layout drives both shader languages.
const UNIFORMS = [...COMMON_UNIFORMS, { name: 'viewProj', type: 'mat4' }, { name: 'light', type: 'vec4' }];

device.createPipeline({
  shader: { glsl: { vertex, fragment }, wgsl },   // hand-written per mark
  uniforms: { fields: UNIFORMS },                  // declarations generated for each
  buffers: [{ name: 'instance', stepMode: 'instance', stride: 68, attributes: [...] }],
});`}
      />
      <H3>A frame</H3>
      <ol>
        <li>Options change → series are normalized (grouping, stacking) and axes are laid out (labels measured, scales built).</li>
        <li>Series renderers turn data into keyed mark items; marks write from / to attributes into instance buffers once.</li>
        <li>The shared scheduler renders only dirty charts, once per animation frame, and stops when nothing moves.</li>
        <li>Shaders interpolate positions, colors and sizes on the GPU; highlight and fade are a single uniform.</li>
        <li>Axes and labels draw on a 2D overlay (or as SDF text in 3D); legend, tooltip and accessibility are real HTML.</li>
      </ol>

      <H2>How tree-shaking works</H2>
      <p>You only ship what you render. Four mechanisms make that happen:</p>
      <PropsTable
        rows={[
          { name: 'Series registry', type: 'per chart', description: 'Each chart component registers only the series types it renders (BarChart → bar). Unused series code is never referenced.' },
          { name: 'Pure components', type: '/*#__PURE__*/', description: 'Component factories are annotated side-effect free and every package sets "sideEffects": false, so bundlers drop unused charts.' },
          { name: 'On-demand plugins', type: 'dynamic import', description: 'Zoom, annotations and the toolbar load in a separate chunk only when options ask for them. 3D types beyond bars / scatter / surfaces do the same.' },
          { name: 'Separate entry points', type: 'exports map', description: 'GPU backends (@rsc-gl/gpu/webgpu, /webgl2), 3D (@rsc-gl/3d) and its React bindings are opt-in imports. d3 is imported per module.' },
        ]}
      />
      <p>
        Measured sizes for each of these entry points, next to D3 and the legacy library, are in <a href="#what-it-costs-to-download">What it costs to download</a>{' '}
        below.
      </p>
      <CodeBlock
        code={`// Bundles bar rendering only (plus the shared engine).
import { BarChart } from '@rsc-gl/react';

// Ship a single backend: pass it explicitly instead of the default pair.
import { ChartsEngineProvider } from '@rsc-gl/react';
import { webgl2Backend } from '@rsc-gl/gpu/webgl2';

<ChartsEngineProvider backends={[webgl2Backend]}>
  <BarChart … />
</ChartsEngineProvider>

// Framework-agnostic: register exactly the series types you use.
import { Chart, barSeries, lineSeries } from '@rsc-gl/core';
new Chart(el, options, { series: [barSeries, lineSeries], engine: { backends: [webgl2Backend] } });`}
      />

      <H2>What it costs to download</H2>
      <p>
        Every entry below is bundled the same way: rolldown, ES modules, minified, React and react-dom left external, gzip at the default level. <i>Initial</i>{' '}
        is what the page downloads up front; <i>on demand</i> loads only when the app uses a feature that needs it (zoom, annotations, the toolbar, most 3D
        types). Measured on {measuredOn} with D3 {SIZES.versions.d3} and legacy library {SIZES.versions.legacy}. Reproduce with <code>npm run size</code>;{' '}
        <code>npm run size:docs</code> regenerates the data this section reads.
      </p>
      <Demo title="Initial download, gzip (drawn with RSC-GL)" code={SizeChartSrc}>
        <SizeChart />
      </Demo>
      <SizeTable />
      <H3>Read these numbers with care</H3>
      <ul>
        <li>
          <b>D3 alone draws nothing interactive.</b> The D3 rows are building blocks: scales, selections, axes and transitions. Tooltips, legend,
          hit-testing, keyboard and screen-reader support, animation of large data and export are code you write and ship on top. The fair comparison is
          D3 plus that code; the bar chart below needs about {D3_LINES} lines for a subset of it.
        </li>
        <li>
          <b>The RSC-GL entries include both GPU backends</b> (WGSL and GLSL shaders) and the features listed in the table. Passing a single backend makes
          the bundle smaller; the <i>Core + WebGL2</i> row shows the engine with one backend and no React bindings.
        </li>
        <li>
          <b>3D costs about {sizeOf('bar3d')?.onDemandGzipKB ?? 15} KB more, on demand.</b> 3D bars and scatter load with the 3D entry; the globe, maps,
          networks and other 3D types load the first time they render.
        </li>
        <li>
          <b>The legacy library cannot be tree-shaken.</b> It ships as a prebuilt UMD bundle, so importing one chart brings every chart type, its spec
          builder and its renderer (vega and vega-lite, the bulk of the size). Its UI framework peer dependency is measured in a separate row, with its
          stylesheets listed apart; an app that already uses that framework pays for it once either way.
        </li>
        <li>
          <b>React is excluded everywhere</b>, since all three options run inside a React app. Servers that use brotli instead of gzip send less for all of
          them.
        </li>
      </ul>

      <H2>WebGPU / WebGL2 vs D3</H2>
      <p>
        D3 is a toolkit, not a chart library: scales, shapes, layouts, data joins and transitions that you assemble into a chart yourself. It draws to SVG,
        or to Canvas 2D if you write the drawing code. RSC-GL uses the same mathematics (it depends on <code>d3-scale</code> and <code>d3-shape</code>) but
        ships finished charts and draws them with the GPU.
      </p>
      <D3Table />
      <H3>What D3 cannot do</H3>
      <p>
        Some features on this site depend on the GPU itself: a depth buffer, shaders that interpolate every mark in parallel, compute shaders, or one
        renderer shared by many marks and charts. D3 draws through SVG or Canvas 2D, which have none of these, so it cannot offer them, or only with
        bespoke code that stops scaling well before the data does. Each feature links to its page.
      </p>
      <BeyondD3Table />
      <H3>When D3 is the better choice</H3>
      <ul>
        <li>
          <b>Bespoke, one-off visuals.</b> Explorable explanations, novel encodings and custom layouts that no chart library models are what D3 is built for.
        </li>
        <li>
          <b>Small data with DOM styling.</b> A few hundred marks render fast in SVG, and every element can be styled with CSS, animated with the DOM and
          inspected in developer tools.
        </li>
        <li>
          <b>Print-only or hand-edited SVG.</b> When the output is a static document someone will open in a vector editor, building the SVG directly gives
          full control over its structure. (RSC-GL can also produce SVG on the server, but its markup is generated, not authored.)
        </li>
        <li>
          <b>No GPU available.</b> Where neither WebGPU nor WebGL2 is available, SVG still renders; RSC-GL needs server-side SVG for those contexts.
        </li>
      </ul>
      <p>The two also combine: D3 scales and layouts can compute positions that you hand to RSC-GL series.</p>

      <H3>The same chart, both ways</H3>
      <p>
        One interactive bar chart: axes, gridlines, hover highlight, a tooltip, keyboard focus and resizing. The D3 version is idiomatic SVG; it still has
        no legend, no screen-reader description, no export and no reduced-motion handling, which the RSC-GL version includes. Line counts skip blank
        lines.
      </p>
      <CodeCompare />

      <H3>Stress race</H3>
      <p>
        The same eight clusters of points in both panels. The D3 panel maps every point through a D3 scale and draws it with Canvas 2D, as in the D3
        canvas examples. There are two workloads:
      </p>
      <ul>
        <li>
          <b>Highlight sweep</b> (the default): one cluster after another is highlighted and the rest fade, as when a pointer moves along a legend. RSC-GL
          animates the fade with a uniform on the GPU, so the points are not touched. Canvas 2D keeps no scene, so the D3 panel redraws every point on each
          frame of the fade. (A hand-tuned canvas could cache each cluster in its own layer; that is extra code the D3 examples do not have.)
        </li>
        <li>
          <b>Pan</b>: the x window slides back and forth. Here RSC-GL recomputes screen positions for every point on the CPU and uploads them for each new
          window, so both panels do work proportional to the data. RSC-GL stays ahead at large sizes, but the gap is much smaller, and below a few tens of
          thousands of points D3 can be faster. The GPU still draws the points; it does not do the layout.
        </li>
      </ul>
      <p>
        The panels take turns (3 seconds each) because they share one main thread: running them together would make each panel&apos;s clock count the
        other&apos;s work too. Frame time is the interval between animation frames while a panel runs alone, so it includes JavaScript, drawing and waiting
        for the GPU. It cannot go below the display&apos;s refresh interval (16.7 ms at 60 Hz). The race pauses when it scrolls off screen or the tab is
        hidden.
      </p>
      <Demo title="Stress race: D3 + Canvas 2D vs RSC-GL" replayable={false} code={StressRaceSrc}>
        <StressRace />
      </Demo>
      <Callout>
        This is a quick, single-run comparison on your device. For controlled numbers (repeated rounds, counterbalanced order, confidence intervals and
        significance tests) use the <a href={withBase('/benchmark')}>benchmark page</a>.
      </Callout>

      <H2>Text, accessibility and output</H2>
      <ul>
        <li>Axis labels and annotations use the browser&apos;s text engine (Canvas2D overlay), so fonts, kerning and locales match the rest of the page.</li>
        <li>Legends, tooltips and popovers are HTML; the chart root has a generated description, keyboard navigation and a live region.</li>
        <li>Every mark can serialize itself to SVG, so <code>getSvg()</code>, print, and server rendering produce real vector output from the same code.</li>
      </ul>

      <H2>FAQ</H2>
      <H3>What if neither WebGPU nor WebGL2 is available?</H3>
      <p>
        The chart shows an explanatory message. For static contexts (email, PDFs, crawlers) render on the server with <code>renderToSVGString</code> and
        hydrate on the client; see <a href={withBase('/features/hydration')}>SSR &amp; hydration</a>.
      </p>
      <H3>How many charts can a page hold?</H3>
      <p>As many as you like: they share one device and one frame loop, and idle charts cost nothing per frame.</p>
      <H3>Does it respect reduced motion?</H3>
      <p>Yes. Transitions are skipped when the operating system asks for reduced motion (the docs let you override this for demos).</p>
      <H3>Is GPU memory a concern?</H3>
      <p>
        Instance data is compact (tens of bytes per mark) and buffers grow in place. A million scatter points use a few megabytes; textures are limited to
        glyph atlases and offscreen picking targets.
      </p>
    </Page>
  );
}
