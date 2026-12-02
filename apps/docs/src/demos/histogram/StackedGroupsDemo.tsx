import { useState } from 'react';
import { HistogramChart } from '@rsc-gl/react';
import { rng } from '../data';
import { useDemoScheme } from '../util';

// Order values for three regions; each row is one order.
const r = rng(7);
const normal = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
const regions = [
  { region: 'North', mean: 42, sd: 9, n: 1400 },
  { region: 'South', mean: 58, sd: 11, n: 1100 },
  { region: 'West', mean: 75, sd: 8, n: 700 },
];
const orders = regions.flatMap(({ region, mean, sd, n }) => Array.from({ length: n }, () => ({ region, amount: mean + sd * normal() })));

export default function StackedGroupsDemo() {
  const scheme = useDemoScheme();
  const [layout, setLayout] = useState<'overlay' | 'stacked'>('stacked');
  return (
    <div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
        {(['stacked', 'overlay'] as const).map((l) => (
          <button key={l} className="btn" data-primary={layout === l} onClick={() => setLayout(l)}>
            {l}
          </button>
        ))}
      </div>
      <HistogramChart
        height={320}
        colorScheme={scheme}
        xAxis={[{ label: 'Order value ($)' }]}
        series={[{ data: orders, metric: 'amount', groupBy: 'region', bins: 30, layout }]}
      />
    </div>
  );
}
