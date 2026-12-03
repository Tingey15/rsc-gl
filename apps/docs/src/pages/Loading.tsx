import LoadingMorph from '../demos/loading/LoadingMorph';
import LoadingMorphSrc from '../demos/loading/LoadingMorph.tsx?raw';
import { CodeBlock } from '../components/highlight';
import { Callout, Demo, H2, Page, PropsTable } from '../components/docs';

export function LoadingPage() {
  return (
    <Page
      title="Loading → chart"
      lede="While data loads, each chart shows a loader. When the data arrives, every mark starts exactly where the loader drew it and travels one smooth path to its place, so the loader becomes the chart."
    >
      <H2>Skeleton (default)</H2>
      <p>A shimmering ghost of the chart itself. Every mark settles out of its ghost:</p>
      <ul>
        <li>
          <b>Bars and histograms:</b> each bar starts at the height of the ghost under it and rises or falls to its value. Stacked bars move as one column.
        </li>
        <li>
          <b>Lines and areas:</b> one ghost curve per series, in that series&apos; color. The line glides from its ghost into the data, left to right, while the
          ink deepens.
        </li>
        <li>
          <b>Pies, donuts, sunbursts and radial bars:</b> slices start as equal segments of the ghost ring and turn into their real shares.
        </li>
        <li>
          <b>Heatmaps, treemaps, candles and boxplots:</b> tiles and cells grow out from their centers in a sweep across the chart.
        </li>
        <li>
          <b>Waffles:</b> the skeleton is a ghost waffle. Each cell fills in from the ghost cell under it, in a sweep across the grid.
        </li>
        <li>
          <b>Flows and funnels:</b> unfold from their center line. <b>Scatter:</b> points rise into place.
        </li>
      </ul>
      <Demo title="LoadingMorph.tsx" code={LoadingMorphSrc} replayMode="remount">
        <LoadingMorph />
      </Demo>
      <H2>Spinner, orbit and wave</H2>
      <p>
        Three more loaders, each with its own way into every chart type. Marks follow curved paths out of the loader rather than straight lines, so the motion
        reads as one continuous gesture.
      </p>
      <ul>
        <li>
          <b>Spinner:</b> colored arcs, one per series, turning together. Each arc straightens into a level stroke, then stretches into its line. Bars peel off
          as beads, sweep down onto the baseline and rise. Slices are cut from the arcs and swell into place. Points fan out sideways, then settle. Waffle
          cells grow out of beads cut from the arcs, one category per arc color.
        </li>
        <li>
          <b>Orbit:</b> comets circling the center, one per series, with companions. A line unfurls from its comet&apos;s trail as the comet carries on along
          its orbit. Bars, points and slices leave the swarm along curves that continue their orbit, in a scattered order.
        </li>
        <li>
          <b>Wave:</b> one flowing wave per series. Lines snake out of their wave head first. Bars drop out of the wave as slivers and grow, points settle from
          it, and slices bloom from dots along it.
        </li>
      </ul>
      <Demo title="LoadingMorph.tsx" code={LoadingMorphSrc} replayMode="remount">
        <LoadingMorph styles={['spinner', 'orbit', 'wave']} />
      </Demo>
      <H2>Usage</H2>
      <p>
        Set <code>loading</code> while a request is in flight. The skeleton and the hand-off are the default; pick another loader with <code>loadingStyle</code>
        . Both work with the props API and the composable <code>&lt;Chart&gt;</code>.
      </p>
      <CodeBlock
        code={`const { data, isLoading } = useQuery(...);

<BarChart loading={isLoading} series={[{ data }]} />
<LineChart loading={isLoading} loadingStyle="spinner" series={series} />

// Composable API
<Chart data={rows} loading={isLoading} loadingStyle="wave">
  <Line dimension="datetime" metric="value" color="series" />
</Chart>`}
      />
      <PropsTable
        rows={[
          {
            name: 'loading',
            type: 'boolean',
            description: 'Shows the loader. Marks already on screen step aside while it shows.',
          },
          {
            name: 'loadingStyle',
            type: "'skeleton' | 'spinner' | 'orbit' | 'wave'",
            default: "'skeleton'",
            description: 'What shows while loading.',
          },
          {
            name: 'loadingAnimation',
            type: "'morph' | 'fade' | 'none'",
            default: "'morph'",
            description: "'morph' turns the loader into the chart; 'fade' replays the normal entrance; 'none' keeps marks visible under an overlay.",
          },
          {
            name: 'loadingText',
            type: 'string',
            default: "'Loading…'",
            description: 'Announced to screen readers while loading (the chart is aria-busy).',
          },
        ]}
      />
      <H2>How it works</H2>
      <p>
        The loader is drawn by the chart itself, so the engine knows exactly where every ghost bar, arc, comet and wave is. When the data arrives, the next
        layout runs with the loader as its starting point. Each mark kind (rectangles, points, arcs, meshes and paths) asks the loader where it starts and,
        optionally, a point its path bends through, so every chart type gets the hand-off without chart-specific code. On WebGPU and WebGL2, straight moves
        animate entirely on the GPU (start and end states are uploaded once and interpolated in the vertex shader); the D3 renderers interpolate every move
        on the CPU. Curved moves, and line vertices that each run on their own schedule,
        are computed per frame on the CPU for the length of the hand-off only.
      </p>
      <Callout>
        With the operating system&apos;s reduced-motion setting (or <code>animation=&#123;false&#125;</code>), the chart skips the hand-off and fades the marks
        in.
      </Callout>
    </Page>
  );
}
