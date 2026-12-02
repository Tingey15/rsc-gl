import { withBase } from '../base';
import { Callout, Demo, H2, Page } from '../components/docs';
import Crossfilter from '../demos/showcase/Crossfilter';
import CrossfilterSrc from '../demos/showcase/Crossfilter.tsx?raw';
import DensityMap from '../demos/showcase/DensityMap';
import DensityMapSrc from '../demos/showcase/DensityMap.tsx?raw';
import StreamingWall from '../demos/showcase/StreamingWall';
import StreamingWallSrc from '../demos/showcase/StreamingWall.tsx?raw';
import ContextBudget from '../demos/showcase/ContextBudget';
import ContextBudgetSrc from '../demos/showcase/ContextBudget.tsx?raw';
import IdleCost from '../demos/showcase/IdleCost';
import IdleCostSrc from '../demos/showcase/IdleCost.tsx?raw';

export function ShowcasePage() {
  return (
    <Page
      title="Showcase"
      lede="Five workloads that are hard for SVG and Canvas 2D charts. Timings and frame rates on this page are measured live in your browser, so they depend on your device and the backend in use."
    >
      <Callout>
        The animated workloads (auto-brush, fly-through, stream) run only after you press their Start button; demos pause when they scroll out of view and use
        smaller workloads on phones. For controlled, repeatable comparisons with other libraries, see the <a href={withBase('/benchmark')}>benchmark</a>; for
        the reasoning, see <a href={withBase('/why-gpu')}>Choosing a renderer</a>.
      </Callout>

      <H2>Crossfilter: 1,000,000 rows, five linked charts</H2>
      <p>
        Brush a range on any chart and the other four re-aggregate every row and redraw in the same frame. Each chart ignores its own brush, so the gray part of
        its bars is what that brush filters out. Aggregation is a single typed-array pass in JavaScript; the charts redraw on the shared GPU device (or, with a D3 renderer, as SVG or on a 2D canvas).
      </p>
      <Demo title="Crossfilter.tsx" replayable={false} code={CrossfilterSrc}>
        <Crossfilter />
      </Demo>

      <H2>Density map: 2,000,000 points</H2>
      <p>
        On every pan or zoom, all points are binned again into a grid at screen resolution and the cells are drawn as rectangles (GPU instances on WebGPU and WebGL2). On WebGPU the binning runs
        in a compute shader (<code>device.compute</code>, one atomic add per point); on WebGL2 and the D3 renderers it runs in a Web Worker. On WebGPU, switch
        between the two to compare.
        Colors are eight equal-count classes of the cell counts.
      </p>
      <Demo title="DensityMap.tsx" replayable={false} code={DensityMapSrc}>
        <DensityMap />
      </Demo>

      <H2>Streaming wall: 50 charts, 10 updates per second each</H2>
      <p>
        One timer appends a sample to every chart. All charts draw through one frame loop (and, on WebGPU or WebGL2, one GPU device), and the engine draws only
        when data changed, so its frame rate follows the update rate rather than the display refresh rate.
      </p>
      <Demo title="StreamingWall.tsx" replayable={false} code={StreamingWallSrc}>
        <StreamingWall />
      </Demo>

      <H2>Context budget: 64 charts on one page</H2>
      <p>
        Mount 64 scatter plots at once. The panels compare what the same page would cost with one GPU context per chart and with SVG, next to what this engine
        actually created.
      </p>
      <Demo title="ContextBudget.tsx" replayable={false} code={ContextBudgetSrc}>
        <ContextBudget />
      </Demo>

      <H2>Idle cost: no frames when nothing changes</H2>
      <p>
        The engine renders on demand. A chart draws while its data, size, hover state or animation changes, and draws nothing otherwise, which matters for
        battery life on dashboards that stay open all day.
      </p>
      <Demo title="IdleCost.tsx" code={IdleCostSrc}>
        <IdleCost />
      </Demo>
    </Page>
  );
}
