import { Axis, Chart, ChartTooltip, Histogram, Legend } from '@rsc-gl/react';
import { rng } from '../data';
import { useDemoScheme } from '../util';

// The composable API: rows in, a <Histogram> mark with the metric to bin.
const r = rng(5);
const data = ['Mobile', 'Desktop'].flatMap((device, k) =>
  Array.from({ length: 1500 }, () => ({ device, seconds: 20 + k * 25 + (r() + r() + r() - 1.5) * 30 })),
);

export default function ComposableDemo() {
  const scheme = useDemoScheme();
  return (
    <Chart data={data} height={300} colorScheme={scheme}>
      <Axis position="bottom" title="Session length (s)" ticks baseline />
      <Axis position="left" grid />
      <Histogram metric="seconds" color="device" bins={30} layout="overlay">
        <ChartTooltip />
      </Histogram>
      <Legend />
    </Chart>
  );
}
