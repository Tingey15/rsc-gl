import TwoToThreeDemo from '../demos/two3/TwoToThreeDemo';
import TwoToThreeDemoSrc from '../demos/two3/TwoToThreeDemo.tsx?raw';
import MorphSrc from '../demos/two3/Morph.tsx?raw';
import { Callout, Demo, H2, H3, Page, PropsTable } from '../components/docs';
import { CodeBlock } from '../components/highlight';

export function TwoToThreePage() {
  return (
    <Page
      title="2D → 3D"
      lede="Start with an ordinary 2D chart, then press “View in 3D”: the flat marks grow depth and the view tilts into perspective. “Back to 2D” runs it in reverse."
    >
      <Demo title="TwoToThreeDemo.tsx" code={TwoToThreeDemoSrc}>
        <TwoToThreeDemo />
      </Demo>
      <Callout>Both charts use the same data and colors. With reduced motion turned on, the button switches views instantly.</Callout>

      <H2>How it works</H2>
      <p>The 2D chart and its 3D counterpart share one box. The trick is to start the 3D chart in a pose where it looks exactly like the 2D one:</p>
      <ol>
        <li>
          <b>Match.</b> The 3D chart mounts with a front-on camera (azimuth 0°, elevation 0°; 2D histograms, heatmaps and maps look straight down instead), a 2°
          field of view from far away, which is close to orthographic, and zero depth. Lighting is off, the grid and labels are hidden, and a screen-space
          transform stretches its plot box over the 2D chart's plot area. <code>match2D()</code> reads that area from the 2D chart's axes.
        </li>
        <li>
          <b>Swap.</b> The 3D canvas fades in over the 2D one in 150 ms. At that moment both show the same picture, so the swap is invisible.
        </li>
        <li>
          <b>Extrude.</b> The camera then animates to its normal angle with a <code>transition</code>. Depth, field of view, lighting, grid and labels move with
          it. The distance follows the field of view (a dolly zoom), so the chart keeps its size while perspective builds up.
        </li>
      </ol>
      <CodeBlock
        code={`import { Chart } from '@rsc-gl/core';
import { Chart3D, match2D } from '@rsc-gl/3d';

// 1. Flat pose that lines the 3D plot box up with the 2D chart.
const flat = match2D(Chart.fromElement(plot2d)!, box);
setCamera(flat);                    // <Bar3DChart camera={camera} animation={false} … />
await Chart3D.fromElement(box3d)!.ready();
// 2. Cross-fade (CSS opacity, 150 ms), then 3. animate into 3D.
setCamera({ azimuth: 34, elevation: 22, transition: { duration: 1200 } });`}
      />
      <H3>Morph.tsx</H3>
      <p>The reusable component behind the demo above: it renders the 2D chart and the 3D chart in one box and runs the three steps.</p>
      <CodeBlock code={MorphSrc} />

      <H2>Camera options</H2>
      <PropsTable
        rows={[
          {
            name: 'camera.fov',
            type: 'number',
            default: '38',
            description: 'Vertical field of view in degrees. When `distance` is not set, the camera backs off so the chart keeps its size.',
          },
          { name: 'camera.depth', type: 'number', default: '1', description: 'Extrusion of the depth axis: 0 flattens the scene onto a plane.' },
          {
            name: 'camera.depthAxis',
            type: "'z' | 'y'",
            default: "'z'",
            description: "The axis `depth` scales: 'z' for front-on views, 'y' for top-down views (maps, surfaces).",
          },
          {
            name: 'camera.flat',
            type: 'number',
            default: '0',
            description: 'Blend (0..1) towards the 2D look: unlit colors, no grid or labels, plot box stretched over `frame2d`.',
          },
          { name: 'camera.frame2d', type: '{ x, y, width, height }', description: 'Screen rectangle (CSS px) the plot box covers when `flat` is 1.' },
          {
            name: 'camera.transition',
            type: 'boolean | { duration, easing }',
            description: 'Animate camera changes (angles, distance, fov, depth, flat). Reduced motion jumps.',
          },
          { name: 'flatPose(rect, { axis })', type: 'CameraOptions', description: 'The flat, 2D-matching pose for a plot rectangle.' },
          {
            name: 'match2D(chart, host, options)',
            type: 'CameraOptions | null',
            description: "Flat pose read from a 2D chart's axes (`x` / `y` data ends, `band: 'edges' | 'centers'`).",
          },
          { name: 'chart.ready()', type: 'Promise<void>', description: 'Resolves after the 3D chart has drawn its data.' },
        ]}
      />
    </Page>
  );
}
