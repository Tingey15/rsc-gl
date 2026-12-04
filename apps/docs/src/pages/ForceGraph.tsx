import ForceGraphDemo from '../demos/force/ForceGraphDemo';
import ForceGraphSrc from '../demos/force/ForceGraphDemo.tsx?raw';
import ForceStressDemo from '../demos/force/ForceStressDemo';
import ForceStressSrc from '../demos/force/ForceStressDemo.tsx?raw';
import { Callout, Demo, H2, Page, PropsTable } from '../components/docs';
import { CodeBlock } from '../components/highlight';

export function ForceGraphPage() {
  return (
    <Page
      title="Force-directed graph"
      lede="A network laid out by a physics simulation: nodes repel each other, links pull their ends together, and the layout cools until it settles. Colors follow the node group, node area follows its value, link width follows the link value. Nodes are one instanced draw and links another, so thousands of each stay interactive."
    >
      <H2>Network</H2>
      <p>
        Hover a person to light up their collaborators, drag one to pin it where you drop it (the others move around it), double-click it to let go. The
        legend hides a team. Arrow keys walk through the nodes and the screen reader hears each one with its links.
      </p>
      <Demo title="ForceGraphDemo.tsx" code={ForceGraphSrc}>
        <ForceGraphDemo />
      </Demo>
      <CodeBlock
        code={`<ForceGraphChart
  series={[{
    nodes: [{ id: 'ada', label: 'Ada', group: 'Platform', value: 42 }, ...],
    links: [{ source: 'ada', target: 'ben', value: 3 }, ...],
    seed: 1,            // same data + seed: the same layout
    ticks: 300,         // the cooling schedule
    animate: true,      // play the layout instead of showing its end state
    linkDistance: 30, charge: -30, gravity: 0.05, collide: 0.7,
    showLabels: 10,     // label the 10 most connected nodes
  }]}
/>`}
      />

      <H2>5,000 nodes and 20,000 links</H2>
      <p>
        Above 500 nodes the repulsion uses a Barnes–Hut quadtree, so a tick costs O(n log n) instead of O(n²). Here 40 ticks run before the first frame and the
        rest of the cooling plays one tick per frame; untick the box to run all 300 ticks up front and see what the full layout costs. The readout shows
        the layout time and the frame rate.
      </p>
      <Demo title="ForceStressDemo.tsx" code={ForceStressSrc} replayable={false}>
        <ForceStressDemo />
      </Demo>
      <Callout>
        Measured in headless Chromium: the full 300-tick layout of this graph takes about 1.4 s (under 5 ms per tick), and while it cools each frame
        spends about 5 ms on the tick and under 1 ms uploading the 25,000 instances. Hover finds nodes through a grid index, so it stays instant at
        any size. The D3 renderers draw the links as one path per color and width.
      </Callout>

      <H2>Without React</H2>
      <CodeBlock
        code={`import { Chart, forceSeries, forceDragPlugin } from '@rsc-gl/core';

new Chart(el, { series: [{ type: 'force', nodes, links }] }, {
  series: [forceSeries],
  plugins: [forceDragPlugin()], // drag, pin and release nodes
});

// Or just the layout, headless:
import { ForceSimulation, forceGraph } from '@rsc-gl/core';
const g = forceGraph({ nodes, links });
const sim = new ForceSimulation(g.nodes.length, g.source, g.target, { seed: 1 });
sim.run(); // sim.x / sim.y hold the positions`}
      />

      <H2>Options</H2>
      <PropsTable
        label="Force series options"
        rows={[
          { name: 'nodes', type: 'ForceNode[]', description: '{ id, label?, group?, value?, color?, x?, y?, fixed? }. Ids only seen in links become plain nodes.' },
          { name: 'links', type: 'ForceLink[]', description: '{ source, target, value? }' },
          { name: 'seed', type: 'number', default: '1', description: 'Same data and seed, same layout.' },
          { name: 'ticks', type: 'number', default: '300', description: 'Ticks the cooling takes (alpha from 1 to alphaMin).' },
          { name: 'animate', type: 'boolean', default: 'false', description: 'Play the cooling live after warmupTicks.' },
          { name: 'warmupTicks', type: 'number', default: '0', description: 'Ticks run before the first frame when animating.' },
          { name: 'charge', type: 'number', default: '-30', description: 'Many-body strength (negative repels).' },
          { name: 'theta / barnesHutThreshold', type: 'number', default: '0.9 / 500', description: 'Barnes–Hut accuracy, and the node count above which it is used.' },
          { name: 'linkDistance / linkStrength', type: 'number', default: '30 / auto', description: 'Spring rest length and stiffness (auto: 1 / smaller degree).' },
          { name: 'gravity', type: 'number', default: '0.05', description: 'Pull towards the middle (keeps disconnected parts together).' },
          { name: 'collide / collidePadding', type: 'number', default: '0.7 / 1', description: 'Collision strength and extra space between nodes.' },
          { name: 'nodeSize', type: 'number | [min, max]', default: '[4, 12] or 5', description: 'Radius, scaled by value (area) when a range.' },
          { name: 'linkWidth', type: 'number | [min, max]', default: '[1, 4] or 1', description: 'Link width in px, scaled by link value.' },
          { name: 'linkColor / linkOpacity', type: "color | 'source' | 'target' / number", default: 'gray / 0.4', description: 'Link paint.' },
          { name: 'showLabels', type: 'boolean | number', default: 'all ≤ 40 nodes, else 8', description: 'Labels, or how many of the most connected nodes get one.' },
          { name: 'pinOnDrag', type: 'boolean', default: 'true', description: 'A dropped node stays where it is (double-click releases it).' },
          { name: 'onLayout', type: '(info) => void', description: 'Ticks run and milliseconds taken by each new layout.' },
        ]}
      />
    </Page>
  );
}
