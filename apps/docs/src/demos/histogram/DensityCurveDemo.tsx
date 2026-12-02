import { HistogramChart } from '@rsc-gl/react';
import { rng } from '../data';
import { useDemoScheme } from '../util';

// A bimodal sample: two overlapping populations. The kernel density curve shows the shape
// independently of the bin edges.
const r = rng(3);
const normal = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
const heights = Array.from({ length: 4000 }, () => (r() < 0.55 ? 163 + 6.5 * normal() : 178 + 7 * normal()));

export default function DensityCurveDemo() {
  const scheme = useDemoScheme();
  return (
    <HistogramChart
      height={320}
      colorScheme={scheme}
      xAxis={[{ label: 'Height (cm)' }]}
      series={[{ data: heights, bins: 40, normalize: 'density', densityCurve: true, label: 'Density' }]}
    />
  );
}
