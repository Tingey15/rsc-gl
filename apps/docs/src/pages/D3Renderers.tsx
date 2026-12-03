import { withBase } from '../base';
import D3SideBySide from '../demos/d3/D3SideBySide';
import D3SideBySideSrc from '../demos/d3/D3SideBySide.tsx?raw';
import { Callout, Demo, H2, H3, Page, PropsTable } from '../components/docs';
import { CodeBlock } from '../components/highlight';

export function D3RenderersPage() {
  return (
    <Page
      title="D3 renderers (SVG & Canvas)"
      lede="Every 2D chart can also render through D3, as SVG elements or on a 2D canvas, with no GPU at all. Same options, same animations, same interaction and accessibility."
    >
      <Callout>
        Use the renderer switch in the header to view any page with <b>D3 SVG</b> or <b>D3 Canvas</b>. The demo below pins each column to one renderer.
        Charts drawn this way are called <b>RSC-D3</b> on the <a href={withBase('/benchmark')}>benchmark</a> and{' '}
        <a href={withBase('/why-gpu')}>Choosing a renderer</a> pages.
      </Callout>
      <Demo title="D3SideBySide.tsx" code={D3SideBySideSrc}>
        <D3SideBySide />
      </Demo>

      <H2>Using a D3 renderer</H2>
      <p>
        The D3 renderers are backends, like WebGPU and WebGL2. Import them from <code>@rsc-gl/core/d3</code> and pass them to the engine. Only the
        renderers you import are bundled.
      </p>
      <CodeBlock
        code={`import { ChartsEngineProvider, DEFAULT_BACKENDS } from '@rsc-gl/react';
import { d3SvgBackend, d3CanvasBackend } from '@rsc-gl/core/d3';

// Always draw with D3 (SVG elements):
<ChartsEngineProvider backends={[d3SvgBackend]}>{charts}</ChartsEngineProvider>

// GPU when available, D3 Canvas on browsers without WebGPU or WebGL2:
<ChartsEngineProvider backends={[...DEFAULT_BACKENDS, d3CanvasBackend]}>{charts}</ChartsEngineProvider>

// Several backends, one forced (as the header switch does):
<ChartsEngineProvider backends={[...DEFAULT_BACKENDS, d3SvgBackend, d3CanvasBackend]} prefer="d3-svg">…</ChartsEngineProvider>`}
      />
      <p>Without React, pass the backends in the chart's engine options:</p>
      <CodeBlock
        code={`import { Chart, barSeries } from '@rsc-gl/core';
import { d3SvgBackend } from '@rsc-gl/core/d3';

const chart = new Chart(el, options, { series: [barSeries], engine: { backends: [d3SvgBackend] } });
chart.backend; // 'd3-svg'`}
      />

      <H2>SVG or Canvas?</H2>
      <PropsTable
        label="SVG or Canvas"
        headers={['Renderer', 'Draws with', 'Best for']}
        rows={[
          { name: 'D3 SVG (d3-svg)', type: 'one element per mark', description: 'Real SVG elements, axes and labels included, that you can inspect and style with CSS; crisp at any zoom. Best up to a few thousand marks per chart.' },
          { name: 'D3 Canvas (d3-canvas)', type: '2D canvas', description: 'Paints the same marks on a canvas, so it stays smooth with tens of thousands of marks. Static marks reuse their cached Path2D between frames.' },
          { name: 'WebGPU / WebGL2', type: 'GPU', description: 'Instanced GPU rendering: millions of points, GPU picking, compute, and 3D.' },
        ]}
      />

      <H2>How it works</H2>
      <p>
        Every frame, the chart describes its marks as keyed vector nodes: the same description the SVG export uses. A D3 data join matches the nodes to
        elements by key, so a bar keeps its element while it animates, enters and exits. D3 SVG joins into live SVG elements. D3 Canvas joins into a
        detached node tree and paints it in order (the usual D3 + Canvas pattern). Pie, donut, sunburst and radial-bar slices come from d3-shape's{' '}
        <code>arc()</code>, with the same padding and rounded corners as the GPU shape.
      </p>
      <p>
        Hovering costs little even on large charts: settled marks keep their node between frames, the join re-binds elements in place when nothing
        entered or left, and only attributes that changed are written. Each chart root carries <code>data-renderer</code> (for example{' '}
        <code>d3-svg</code>), so you can target a renderer from CSS.
      </p>
      <p>
        Motion runs on the chart's frame loop rather than <code>d3-transition</code>, so easing, staggering, interrupted transitions, highlight fades, the
        loading hand-off and chart-type morphing match the GPU renderers exactly. Hit testing, tooltips, the legend, axes and labels, and the accessibility
        layer are shared by all four renderers.
      </p>

      <H2>Feature support</H2>
      <PropsTable
        label="D3 renderer feature support"
        headers={['Feature', 'On D3', 'Details']}
        rows={[
          { name: 'All 2D chart types', type: 'supported', description: 'Bars, lines, areas, scatter, pie, heatmap, candlestick, Gantt, waterfall, boxplot, histogram, waffle, funnel, treemap, sunburst, Sankey, chord, Venn, bullet, radar, radial, maps, small multiples.' },
          { name: 'Animation', type: 'supported', description: 'Enter / update / exit, staggering, loaders that turn into the chart, chart-type morphing, reduced-motion support.' },
          { name: 'Interaction', type: 'supported', description: 'Hover highlight and fade, tooltips, legend toggles, zoom and pan, marquee, crosshair, reference lines, annotations, toolbar.' },
          { name: 'Accessibility', type: 'supported', description: 'Keyboard navigation and focus ring, live announcements, generated description, data table, sonification. Marks are aria-hidden; the HTML layer carries the semantics, as on the GPU.' },
          { name: 'Export', type: 'supported', description: 'PNG (toDataURL / download), true vector SVG (toSVG), CSV / TSV / JSON / .xlsx, print, server-side SVG and hydration.' },
          { name: 'Large typed-array scatter', type: 'thinned', description: 'Direct (typed-array) scatter draws at most 20,000 evenly spaced points on D3. Hover and tooltips still see every point.' },
          { name: 'GPU compute decimation', type: 'fallback', description: 'Runs in a Web Worker or on the CPU instead, automatically.' },
          { name: '3D charts', type: 'not supported', description: 'D3 does not support this: 3D charts need WebGPU or WebGL2. They show a notice on D3 renderers.' },
          { name: 'Worker rendering', type: 'not supported', description: 'D3 does not support this: WorkerChart draws on an OffscreenCanvas with a GPU inside a Web Worker.' },
        ]}
      />
      <H3>Text and axes</H3>
      <p>
        D3 SVG draws axes, tick and data labels, annotations and crosshair labels as SVG <code>&lt;text&gt;</code>, so they stay crisp when the page
        is zoomed and can be styled with CSS. D3 Canvas, WebGPU and WebGL2 draw them on a Canvas2D overlay. PNG exports draw text on canvas for every
        renderer (an SVG drawn as an image cannot use the page's web fonts), and <code>toSVG</code> always writes real SVG text.
      </p>
      <p>
        Labels are drawn through a recording context that supports paths, text, rectangles, arcs, dashes, transforms and images. If a custom plugin's{' '}
        <code>drawOverlay</code> needs more of the canvas API, keep text on canvas:
      </p>
      <CodeBlock
        code={`import { createD3SvgBackend } from '@rsc-gl/core/d3';

<ChartsEngineProvider backends={[createD3SvgBackend({ text: 'canvas' })]}>{charts}</ChartsEngineProvider>`}
      />
    </Page>
  );
}
