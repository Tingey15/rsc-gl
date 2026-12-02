import { Bar3DChart, Funnel3DChart, Pie3DChart, Scatter3DChart, Surface3DChart, Treemap3DChart } from '@rsc-gl/3d/react';
import { rng } from '../data';
import { useDemoScheme } from '../util';
import { A11yCard, A11yGrid } from './A11yCard';

const H = 240;
const r = rng(3);
const quarters = ['Q1', 'Q2', 'Q3', 'Q4'];
const regions = ['North', 'South', 'East'];
// Data is made once, so re-renders (theme, backend) keep what the descriptions and transcripts describe.
const revenue = regions.map((_, zi) => quarters.map((_, xi) => Math.round(30 + r() * 50 + xi * 5 + zi * 3)));
const clusters = ['Cluster A', 'Cluster B'].map((label, k) => ({
  label,
  data: Array.from({ length: 20 }, () => ({ x: k * 4 + r() * 5, y: r() * 10, z: k * 3 + r() * 5 })),
}));

/** 3D charts get the same layer: arrows move between items, Shift + arrows turn the camera. */
export default function A11yGallery3D() {
  const scheme = useDemoScheme();
  const common = { height: H, colorScheme: scheme };
  return (
    <A11yGrid>
      <A11yCard title="3D bars">
        <Bar3DChart {...common} x={quarters} z={regions} values={revenue} yAxis={{ label: 'Revenue' }} />
      </A11yCard>
      <A11yCard title="3D scatter">
        <Scatter3DChart {...common} series={clusters} />
      </A11yCard>
      <A11yCard title="3D surface">
        <Surface3DChart
          {...common}
          xs={Array.from({ length: 24 }, (_, i) => i / 4)}
          zs={Array.from({ length: 24 }, (_, i) => i / 4)}
          values={(x, z) => Math.sin(x) * Math.cos(z)}
        />
      </A11yCard>
      <A11yCard title="3D pie">
        <Pie3DChart
          {...common}
          data={[
            { label: 'Search', value: 42 },
            { label: 'Direct', value: 26 },
            { label: 'Social', value: 14 },
            { label: 'Email', value: 9 },
          ]}
          camera={{ elevation: 38, distance: 3.4 }}
        />
      </A11yCard>
      <A11yCard title="3D funnel">
        <Funnel3DChart
          {...common}
          data={[
            { label: 'Visited', value: 10000 },
            { label: 'Signed up', value: 4200 },
            { label: 'Paid', value: 640 },
          ]}
          camera={{ elevation: 14, distance: 3.5 }}
        />
      </A11yCard>
      <A11yCard title="3D treemap">
        <Treemap3DChart
          {...common}
          root={{
            name: 'Spend',
            children: [
              {
                name: 'Compute',
                children: [
                  { name: 'VMs', value: 420 },
                  { name: 'GPUs', value: 310 },
                ],
              },
              {
                name: 'Storage',
                children: [
                  { name: 'Object', value: 210 },
                  { name: 'Block', value: 130 },
                ],
              },
            ],
          }}
        />
      </A11yCard>
    </A11yGrid>
  );
}
