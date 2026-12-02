import { HistogramChart } from '@rsc-gl/react';
import { rng } from '../data';
import { useDemoScheme } from '../util';

// Page load times: the cumulative share answers "what fraction loads within x seconds?".
const r = rng(21);
const normal = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
const loads = Array.from({ length: 3000 }, () => Math.exp(0.6 + 0.5 * normal()));

export default function CumulativeDemo() {
  const scheme = useDemoScheme();
  return (
    <HistogramChart
      height={320}
      colorScheme={scheme}
      xAxis={[{ label: 'Load time (s)' }]}
      series={[{ data: loads, bins: [0, 0.5, 1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 12], normalize: 'percent', cumulative: true, densityCurve: true, label: 'Loaded' }]}
    />
  );
}
