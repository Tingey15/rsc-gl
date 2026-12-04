import { useMemo } from 'react';
import { HeatmapChart } from '@rsc-gl/react';
import { rng } from '../data';
import { useDemoScheme } from '../util';

/**
 * 400,000 raw (x, y) points counted into a 12 × 8 grid of cells. With `binning: 'auto'` the counting
 * runs in a WebGPU compute shader when the renderer is WebGPU, else on the CPU; the counts are the same.
 */
export default function HeatmapBinnedDemo() {
  const scheme = useDemoScheme();
  const { x, y } = useMemo(() => {
    const r = rng(12);
    const n = 400_000;
    const x = new Float32Array(n);
    const y = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const g = Math.sqrt(-2 * Math.log(r() || 1e-9)) * Math.cos(2 * Math.PI * r());
      x[i] = r() * 24;
      y[i] = 50 + 12 * Math.sin((x[i] / 24) * Math.PI * 2) + g * 9;
    }
    return { x, y };
  }, []);
  return (
    <HeatmapChart
      height={340}
      colorScheme={scheme}
      series={[{ x, y, binsX: 12, binsY: 8, domainX: [0, 24], domainY: [10, 90], binning: 'auto', colorScheme: 'viridis', cellGap: 1, borderRadius: 2, label: 'Points' }]}
    />
  );
}
