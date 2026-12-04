import { withBase } from '../base';
import { useEffect, useState, type ReactNode } from 'react';
import { BACKEND_LABELS, Callout, Demo, GpuComparison, H2, H3, Page, PropsTable, useSite, type SiteBackend } from '../components/docs';
import { CodeBlock } from '../components/highlight';
import SizeChart, { SIZES, SizeTable, sizeOf } from '../demos/why/SizeChart';
import SizeChartSrc from '../demos/why/SizeChart.tsx?raw';
import SameChartEverywhere from '../demos/why/SameChartEverywhere';
import SameChartEverywhereSrc from '../demos/why/SameChartEverywhere.tsx?raw';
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
  cores: number;
  dpr: number;
}

function useCaps(): Caps {
  const [caps, setCaps] = useState<Caps>({ webgpu: 'checking', webgl2: false, cores: navigator.hardwareConcurrency ?? 0, dpr: window.devicePixelRatio || 1 });
  useEffect(() => {
    let cancelled = false;
    const gl = document.createElement('canvas').getContext('webgl2');
    const glMaxTexture = gl ? (gl.getParameter(gl.MAX_TEXTURE_SIZE) as number) : undefined;
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    const base = { webgl2: !!gl, glMaxTexture };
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
  // What the site's charts resolved to (header choice or Auto), including the D3 renderers.
  const { activeBackend } = useSite();
  const active = activeBackend ? (BACKEND_LABELS[activeBackend as SiteBackend] ?? activeBackend) : null;
  return (
    <div style={{ border: '1px solid var(--border)', borderRadius: 12, padding: 16, display: 'grid', gap: 12 }}>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <Pill ok={c.webgpu === 'checking' ? null : c.webgpu === 'yes'}>WebGPU {c.webgpu === 'checking' ? '…' : c.webgpu === 'yes' ? 'available' : 'not available'}</Pill>
        <Pill ok={c.webgl2}>WebGL2 {c.webgl2 ? 'available' : 'not available'}</Pill>
        <Pill ok={active ? true : c.webgpu === 'checking' ? null : c.webgpu === 'yes' || c.webgl2}>
          Charts here render with: {active ?? (c.webgpu === 'checking' ? '…' : c.webgpu === 'yes' ? 'WebGPU' : c.webgl2 ? 'WebGL2' : 'D3 SVG (no GPU)')}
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
    <div style={{ border: `1px solid ${accent}`, borderRadius: 10, padding: '10px 12px', background: 'var(--soft, transparent)', minWidth: 0, overflowWrap: 'anywhere' }}>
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
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <div style={{ flex: '2 1 300px', display: 'grid', gap: 8 }}>
          {box('@rsc-gl/gpu (HAL)', 'Device · Buffer · Texture · Pipeline · RenderPass · RenderTarget · Compute — shaped like WebGPU.', '#2fa37a')}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 8 }}>
            {box('@rsc-gl/gpu/webgpu', 'WGSL · MSAA ×4 · compute shaders · one device, many canvases.', '#e06d3c')}
            {box('@rsc-gl/gpu/webgl2', 'GLSL ES 3.00 · one shared context · blit per chart.', '#d9a400')}
          </div>
        </div>
        <div style={{ flex: '1 1 180px', display: 'grid' }}>
          {box('@rsc-gl/core/d3', 'D3 SVG · D3 Canvas · no GPU: marks become keyed vector nodes that a d3-selection join draws as SVG elements or on a 2D canvas.', '#2fa3c7')}
        </div>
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

const D3_ROWS: { aspect: string; svg: ReactNode; canvas: ReactNode; d3: ReactNode; gl: ReactNode }[] = [
  {
    aspect: 'Points drawn smoothly',
    svg: 'About 5,000–10,000 elements before updates stutter',
    canvas: 'About 100,000 per frame, depending on the device',
    d3: 'Like the two columns on the left. Typed-array scatter draws at most 20,000 points per series',
    gl: 'Millions; cost follows screen size more than data size',
  },
  {
    aspect: 'Hover and hit-testing',
    svg: 'DOM events per element (slow with many nodes)',
    canvas: 'Manual: a quadtree or Delaunay index you build and query',
    d3: 'Built in: a spatial index, the same as RSC-GL',
    gl: 'Built in (spatial index in 2D, GPU picking in 3D)',
  },
  {
    aspect: 'Animating large data',
    svg: 'One transition per element; a few thousand at most',
    canvas: 'You interpolate and redraw every point on the CPU each frame',
    d3: 'Built in, interpolated on the CPU in one frame loop: smooth up to a few thousand moving marks',
    gl: 'Transitions and highlight fades run on the GPU; new data or a new view still needs one CPU layout pass',
  },
  {
    aspect: 'Loading → chart hand-off',
    svg: 'Hand-written tweens from your loader to the marks, per chart type',
    canvas: 'The same, plus repainting every frame yourself',
    d3: 'Built in for every chart type, interpolated on the CPU',
    gl: 'Built in; straight moves interpolate in the vertex shader',
  },
  {
    aspect: 'Chart-type morphing',
    svg: 'Path conversion and shape interpolation for every pair of chart types',
    canvas: 'The same, drawn by your own code',
    d3: 'Built in: bars, pies, donuts and radial rings morph into each other',
    gl: 'Built in, from the same instanced primitives',
  },
  {
    aspect: 'Accessibility',
    svg: 'Manual ARIA on elements you create',
    canvas: 'Nothing by default; you build a parallel DOM',
    d3: 'Keyboard navigation, live region, generated description and data table built in',
    gl: 'The same as RSC-D3',
  },
  { aspect: 'Tooltips, legend, zoom', svg: 'Manual (d3-zoom helps with zoom)', canvas: 'Manual', d3: 'Built in, configurable, replaceable with React', gl: 'The same as RSC-D3' },
  { aspect: 'Export', svg: 'Serialize the DOM yourself; inline the styles', canvas: 'Raster only (toDataURL)', d3: 'PNG, vector SVG, CSV, print', gl: 'PNG, vector SVG, CSV, print' },
  {
    aspect: 'Bundle (gzip)',
    svg: `${gz('d3-bar')} for the modules a bar chart needs (${gz('d3-full')} for all of D3), plus your chart code`,
    canvas: 'Same as SVG, plus your drawing code',
    d3: `${gz('bar-d3')} for a bar chart with every feature above (${gz('core-d3')} for the core engine with only the D3 renderers)`,
    gl: `${gz('bar')} for the same bar chart; zoom and the toolbar load on demand (about ${sizeOf('bar')?.onDemandGzipKB ?? 10} KB more)`,
  },
  {
    aspect: 'Code for one interactive bar chart',
    svg: 'Every row above, written by you: axes, hover, tooltip, resizing',
    canvas: 'The same, plus your own hit-testing and focus',
    d3: 'One component with props (see the example below)',
    gl: 'The same component',
  },
  {
    aspect: 'Learning curve',
    svg: 'Steep: selections, data joins, scales, axes, transitions',
    canvas: 'Steeper: the same plus the Canvas API and your own hit-testing',
    d3: 'Component props',
    gl: 'Component props; shaders only if you write custom marks',
  },
];

function D3Table() {
  const cell = { padding: '8px 10px', borderBottom: '1px solid var(--border)', textAlign: 'left' as const, fontSize: 13, verticalAlign: 'top' as const };
  const head = { ...cell, fontSize: 11, textTransform: 'uppercase' as const, letterSpacing: 0.5, color: 'var(--muted)' };
  return (
    <div tabIndex={0} role="region" aria-label="Hand-written D3, RSC-D3 and RSC-GL comparison table" style={{ overflowX: 'auto', margin: '12px 0' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', minWidth: 820 }}>
        <thead>
          <tr>
            <th style={head}>
              <span className="sr-only">Aspect</span>
            </th>
            <th style={head}>D3 + SVG</th>
            <th style={head}>D3 + Canvas 2D</th>
            <th style={head}>RSC-D3 (D3 SVG / Canvas)</th>
            <th style={head}>RSC-GL (WebGPU / WebGL2)</th>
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
              <td style={cell}>{r.d3}</td>
              <td style={cell}>{r.gl}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The features on this site that need a GPU: what RSC-D3 does instead, and what WebGPU / WebGL2 do. */
const GPU_ONLY: { feature: string; href: string; d3: ReactNode; gl: ReactNode }[] = [
  {
    feature: '3D charts',
    href: '/3d/bars',
    d3: (
      <>
        <b>Not supported.</b> SVG and Canvas 2D have no depth buffer. 3D charts show a notice; their description, data table and keyboard navigation stay
        available.
      </>
    ),
    gl: 'Lit, depth-tested bars, surfaces, globes and networks with an orbiting camera, hover and keyboard access.',
  },
  {
    feature: '2D → 3D',
    href: '/features/2d-to-3d',
    d3: (
      <>
        <b>Not supported.</b> The page says so when a D3 renderer is chosen.
      </>
    ),
    gl: 'The 2D chart and its 3D view share one renderer and one camera, so the flat chart tilts into depth without a cut.',
  },
  {
    feature: 'Rendering in a worker',
    href: '/features/worker-rendering',
    d3: (
      <>
        <b>Not supported.</b> Worker charts draw with WebGPU or WebGL2 on an OffscreenCanvas, and show a notice on D3.
      </>
    ),
    gl: 'A whole chart, interaction included, renders off the main thread.',
  },
  {
    feature: 'GPU compute (decimation, binning)',
    href: '/features/gpu-compute',
    d3: (
      <>
        <b>Fallback.</b> No compute shaders: the same decimation and binning run in a Web Worker or on the main thread.
      </>
    ),
    gl: 'On WebGPU, min-max decimation and density binning run in compute shaders; WebGL2 uses the worker too.',
  },
  {
    feature: 'Millions of points',
    href: '/showcase',
    d3: (
      <>
        <b>Thinned.</b> Typed-array scatter draws at most 20,000 evenly spaced points per series, with opacity raised to keep the density; hover and
        tooltips still see every point.
      </>
    ),
    gl: 'Every point is drawn: one draw call per mark kind, and highlight fades are a uniform.',
  },
];

function GpuOnlyTable() {
  // Three columns on wide screens; on phones each row becomes a card (see .beyond in styles.css).
  return (
    <table className="beyond">
      <thead>
        <tr>
          <th>Feature</th>
          <th>RSC-D3 (D3 SVG / Canvas)</th>
          <th>RSC-GL (WebGPU / WebGL2)</th>
        </tr>
      </thead>
      <tbody>
        {GPU_ONLY.map((r) => (
          <tr key={r.feature}>
            <th scope="row">
              <a href={withBase(r.href)}>{r.feature}</a>
            </th>
            <td data-label="RSC-D3 (D3 SVG / Canvas)">{r.d3}</td>
            <td data-label="RSC-GL (WebGPU / WebGL2)">{r.gl}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/* ---------------------------------------------------------------- page */

export function WhyGpuPage() {
  return (
    <Page
      title="Choosing a renderer"
      lede="Every 2D chart draws with WebGPU, WebGL2, D3 SVG or D3 Canvas from the same component and options; 3D needs WebGPU or WebGL2. What each renderer is good at, what it costs to download, and where the GPU makes a difference."
    >
      <H2>Your browser</H2>
      <p>
        Live capabilities of the browser you are using right now. Every chart on this site picks the best GPU backend automatically and falls back to D3 SVG
        when there is none; the header switch forces any of the four renderers.
      </p>
      <CapabilityPanel />

      <H2>The four renderers</H2>
      <PropsTable
        label="The four renderers"
        headers={['Renderer', 'Draws with', 'What it does']}
        rows={[
          { name: 'WebGPU', type: 'GPU · first choice', description: 'Instanced drawing with 4× MSAA, compute shaders and worker rendering. Millions of points, 3D and GPU compute.' },
          { name: 'WebGL2', type: 'GPU · fallback', description: 'Everything WebGPU does except compute shaders, on almost every browser and GPU.' },
          { name: 'D3 SVG', type: 'CPU · SVG elements', description: 'Every 2D chart, interaction and accessibility feature, drawn as real SVG elements you can inspect and style. Best up to a few thousand marks per chart.' },
          { name: 'D3 Canvas', type: 'CPU · 2D canvas', description: 'The same 2D charts painted on a 2D canvas, smooth with tens of thousands of marks.' },
        ]}
      />
      <p>
        Charts on the GPU are <b>RSC-GL</b>; the same charts on a D3 renderer are called <b>RSC-D3</b> on this page. Auto (the default) tries WebGPU, then
        WebGL2. Register the D3 renderers after them to fall back to D3 SVG when no GPU works (this site does), or pass one to{' '}
        <code>ChartsEngineProvider</code> to pin it. Setup is on the <a href={withBase('/d3')}>D3 renderers</a> page, and every page of these docs lists the
        renderers its demos support.
      </p>

      <H2>What the GPU adds</H2>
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
        label="What the GPU adds"
        headers={['Aspect', 'Technique', 'What it does']}
        rows={[
          { name: 'Marks per draw', type: 'GPU instancing', description: 'One draw call renders every bar / point / slice of a series; the CPU never touches individual marks while drawing.' },
          { name: 'Animation', type: 'GPU interpolation', description: 'Each instance stores from / to state. A transition typically costs one uniform write per frame, not a re-layout of every mark.' },
          { name: 'Crispness', type: 'Signed distance fields', description: 'Rounded bars, symbols, slices and line joins are evaluated per pixel with analytic anti-aliasing at any DPR or zoom.' },
          { name: 'Large data', type: 'Sampling + compute', description: 'LTTB / min-max / M4 sampling, worker decimation, and WebGPU compute shaders that reduce millions of samples in milliseconds.' },
          { name: 'Many charts', type: 'One device', description: 'All charts share one GPU device and one frame loop, so dashboards with dozens of charts never hit browser context limits.' },
        ]}
      />
      <Callout>
        See it measured on the <a href={withBase('/benchmark')}>benchmark page</a>: the same chart drawn by RSC-GL on the GPU, by RSC-D3 on SVG or Canvas, and
        by React Spectrum Charts, up to one million points. The <a href={withBase('/showcase')}>showcase</a> runs workloads that SVG and Canvas 2D struggle
        with: a 1M-row crossfilter, a 2M-point density map and 64 charts on one device.
      </Callout>

      <H2>Why WebGPU first</H2>
      <ul>
        <li>
          <b>Lower overhead.</b> Pipelines, bind groups and command buffers are validated once and replayed cheaply, which keeps per-frame CPU work flat as
          the number of charts grows.
        </li>
        <li>
          <b>Compute shaders.</b> WebGPU can reduce millions of samples on the GPU and read back only the points to draw: <code>gpuMinMaxIndices</code> runs
          min-max decimation in a compute shader, and the showcase density map bins two million points the same way. Charts do not call these for you yet:
          series sampling (<code>sampling: 'lttb' | 'minmax' | 'm4'</code>) runs on the CPU, or in a worker with <code>decimateInWorker</code>. See{' '}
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
          <b>Automatic fallback.</b> The engine tries WebGPU, then WebGL2. Device loss (driver reset, tab backgrounding) is recovered transparently. Register
          the <a href={withBase('/d3')}>D3 renderers</a> after them and a browser with no usable GPU still gets every 2D chart, as SVG or on a 2D canvas.
        </li>
      </ul>

      <H2>Why D3 SVG and D3 Canvas as well</H2>
      <ul>
        <li>
          <b>No GPU needed.</b> Virtual machines, remote desktops, locked-down corporate machines and old drivers often block WebGL or fall back to slow
          software rendering. The D3 renderers draw every 2D chart without one.
        </li>
        <li>
          <b>Same features for 2D.</b> Animation, the loading hand-off, chart-type morphing, tooltips, legends, zoom, annotations, keyboard navigation, the
          data table and export work the same way; see the <a href={withBase('/d3#feature-support')}>feature support</a> table.
        </li>
        <li>
          <b>Real SVG in the page.</b> With D3 SVG every mark and label is an element you can inspect, style with CSS and print crisply.
        </li>
        <li>
          <b>One switch.</b> The chart code does not change: a <code>ChartsEngineProvider</code> picks the renderer.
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
      <p>
        On the <a href={withBase('/d3')}>D3 renderers</a> steps 1, 3 and 5 are the same. Step 2 produces the same keyed items, and step 4 runs on the CPU:
        each frame the marks are interpolated in JavaScript, then joined by key into SVG elements (D3 SVG) or painted on a 2D canvas (D3 Canvas). With D3
        SVG, axes and labels are SVG text.
      </p>

      <H2>How tree-shaking works</H2>
      <p>You only ship what you render. Four mechanisms make that happen:</p>
      <PropsTable
        label="How tree-shaking works"
        headers={['Mechanism', 'How', 'What it does']}
        rows={[
          { name: 'Series registry', type: 'per chart', description: 'Each chart component registers only the series types it renders (BarChart → bar). Unused series code is never referenced.' },
          { name: 'Pure components', type: '/*#__PURE__*/', description: 'Component factories are annotated side-effect free and every package sets "sideEffects": false, so bundlers drop unused charts.' },
          { name: 'On-demand plugins', type: 'dynamic import', description: 'Zoom, annotations and the toolbar load in a separate chunk only when options ask for them. 3D types beyond bars / scatter / surfaces do the same.' },
          { name: 'Separate entry points', type: 'exports map', description: 'GPU backends (@rsc-gl/gpu/webgpu, /webgl2), the D3 renderers (@rsc-gl/core/d3), 3D (@rsc-gl/3d) and its React bindings are opt-in imports. d3 is imported per module.' },
        ]}
      />
      <p>
        Measured sizes for each of these entry points, next to D3 and React Spectrum Charts, are in{' '}
        <a href="#what-it-costs-to-download">What it costs to download</a> below.
      </p>
      <CodeBlock
        code={`// Bundles bar rendering only (plus the shared engine).
import { BarChart } from '@rsc-gl/react';

// Pick the renderers: here D3 SVG only.
import { ChartsEngineProvider } from '@rsc-gl/react';
import { d3SvgBackend } from '@rsc-gl/core/d3';

<ChartsEngineProvider backends={[d3SvgBackend]}>
  <BarChart … />
</ChartsEngineProvider>

// Framework-agnostic: register exactly the series types and renderers you use.
import { Chart, barSeries, lineSeries } from '@rsc-gl/core';
import { webgl2Backend } from '@rsc-gl/gpu/webgl2';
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
          hit-testing, keyboard and screen-reader support, animation of large data and export are code you write and ship on top. The RSC-D3 bar row is
          that whole chart, drawn through D3.
        </li>
        <li>
          <b>The React entries include both GPU backends</b> (WGSL and GLSL shaders) and the features listed in the table, because{' '}
          <code>@rsc-gl/react</code> registers WebGPU and WebGL2 by default, so they are bundled even when a provider picks other renderers. The RSC-D3 bar
          chart is therefore the RSC-GL bar chart plus the D3 renderers (about{' '}
          {((sizeOf('bar-d3')?.gzipKB ?? 0) - (sizeOf('bar')?.gzipKB ?? 0)).toLocaleString('en-US', { maximumFractionDigits: 1 })} KB). With{' '}
          <code>@rsc-gl/core</code> you ship only the renderers you register: compare the <i>Core + WebGL2</i>, <i>Core + WebGPU</i> and{' '}
          <i>RSC-D3 core</i> rows.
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
          <b>React is excluded everywhere</b>, since all of these run inside a React app. Servers that use brotli instead of gzip send less for all of
          them.
        </li>
      </ul>

      <H2>The same chart on every renderer</H2>
      <p>
        One bar chart component, rendered three times; each panel wraps it in a <code>ChartsEngineProvider</code> that pins one renderer. Axes, gridlines,
        the tooltip, legend, keyboard navigation, the data table and export are the same in all three; only the drawing differs. Hover the bars or tab
        into a chart to compare.
      </p>
      <Demo title="SameChartEverywhere.tsx" code={SameChartEverywhereSrc}>
        <SameChartEverywhere />
      </Demo>

      <H2>What needs WebGPU or WebGL2</H2>
      <p>
        Everything else on this site works on all four renderers. These features depend on the GPU itself (a depth buffer, compute shaders, a GPU in a
        worker) or on drawing every mark of a very large dataset each frame. Each one links to its page.
      </p>
      <GpuOnlyTable />

      <H2>RSC vs hand-written D3</H2>
      <p>
        D3 is a toolkit, not a chart library: scales, shapes, layouts, data joins and transitions that you assemble into a chart yourself. It draws to SVG,
        or to Canvas 2D if you write the drawing code. RSC uses the same mathematics (it depends on <code>d3-scale</code>, <code>d3-shape</code> and, for
        RSC-D3, <code>d3-selection</code>) but ships finished charts, drawn by the GPU (RSC-GL) or through D3 (RSC-D3).
      </p>
      <D3Table />
      <H3>When hand-written D3 is the better choice</H3>
      <ul>
        <li>
          <b>Bespoke, one-off visuals.</b> Explorable explanations, novel encodings and custom layouts that no chart library models are what D3 is built for.
        </li>
        <li>
          <b>Hand-authored SVG.</b> When the output is a document someone will edit in a vector editor, or the markup itself must follow a given structure,
          building the SVG directly gives full control. RSC-D3 draws real SVG elements too, but its markup is generated.
        </li>
      </ul>
      <p>The two also combine: D3 scales and layouts can compute positions that you hand to RSC series.</p>

      <H2>Stress race</H2>
      <p>
        The same scatter chart with eight clusters of points in both panels: RSC-D3 draws it with D3 Canvas on the CPU, RSC-GL with the GPU. Only the
        renderer differs. There are two workloads:
      </p>
      <ul>
        <li>
          <b>Highlight sweep</b> (the default): one cluster after another is highlighted and the rest fade, as when a pointer moves along a legend. RSC-GL
          animates the fade with a uniform on the GPU, so the points are not touched. RSC-D3 repaints every point on each frame of the fade (between fades
          it reuses cached shapes).
        </li>
        <li>
          <b>Pan</b>: the x window slides back and forth. Both recompute screen positions for every point on the CPU for each new window, so both do work
          proportional to the data. RSC-GL stays ahead at large sizes, but the gap is much smaller, and below a few tens of thousands of points RSC-D3 can be
          faster. The GPU still draws the points; it does not do the layout.
        </li>
      </ul>
      <p>
        Above 160,000 points (20,000 per cluster) RSC-D3 draws an evenly thinned subset, as it does everywhere; its panel then says how many points it
        draws.
      </p>
      <p>
        The panels take turns (3 seconds each) because they share one main thread: running them together would make each panel&apos;s clock count the
        other&apos;s work too. Frame time is the interval between animation frames while a panel runs alone, so it includes JavaScript, drawing and waiting
        for the GPU. It cannot go below the display&apos;s refresh interval (16.7 ms at 60 Hz). The race pauses when it scrolls off screen or the tab is
        hidden.
      </p>
      <Demo title="Stress race: RSC-D3 (D3 Canvas) vs RSC-GL" replayable={false} code={StressRaceSrc}>
        <GpuComparison what="the stress race" detail="its RSC-GL panel always draws with WebGPU or WebGL2 and its RSC-D3 panel with D3 Canvas">
          <StressRace />
        </GpuComparison>
      </Demo>
      <Callout>
        This is a quick, single-run comparison on your device. For controlled numbers (repeated rounds, counterbalanced order, confidence intervals and
        significance tests) use the <a href={withBase('/benchmark')}>benchmark page</a>.
      </Callout>

      <H2>Text, accessibility and output</H2>
      <ul>
        <li>
          Axis labels and annotations use the browser&apos;s text engine (a Canvas2D overlay, or SVG text with D3 SVG), so fonts, kerning and locales match
          the rest of the page.
        </li>
        <li>
          Legends, tooltips and popovers are HTML; the chart root has a generated description, keyboard navigation and a live region, on all four
          renderers.
        </li>
        <li>
          Every mark can describe itself as SVG, so <code>getSvg()</code>, print, and server rendering produce real vector output from the same code, and the
          D3 renderers draw from that same description.
        </li>
      </ul>

      <H2>FAQ</H2>
      <H3>What if neither WebGPU nor WebGL2 is available?</H3>
      <p>
        With the default backends, the chart shows an explanatory message. Register the <a href={withBase('/d3')}>D3 renderers</a> after the GPU
        backends (this site does) and 2D charts render as SVG instead, while 3D and worker charts show a notice. For static contexts (email, PDFs,
        crawlers) render on the server with <code>renderToSVGString</code> and hydrate on the client; see{' '}
        <a href={withBase('/features/hydration')}>SSR &amp; hydration</a>.
      </p>
      <H3>How many charts can a page hold?</H3>
      <p>
        As many as you like: they share one device and one frame loop, and idle charts cost nothing per frame. The D3 renderers use no GPU context either;
        with D3 SVG the size of the DOM (one element per mark) becomes the practical limit.
      </p>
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
