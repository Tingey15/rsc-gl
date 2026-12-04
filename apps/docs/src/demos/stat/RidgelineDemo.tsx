import { RidgelineChart } from '@rsc-gl/react';
import { rng } from '../data';
import { useDemoScheme } from '../util';

// Daily high temperatures (°C) per month for a temperate city.
const r = rng(17);
const normal = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const data = months.flatMap((month, m) => {
  const mean = 11 - 10 * Math.cos(((m + 0.5) / 12) * 2 * Math.PI);
  return Array.from({ length: 31 * 5 }, () => ({ month, high: mean + normal() * (3 + (m > 3 && m < 9 ? 1.5 : 0)) }));
});

export default function RidgelineDemo() {
  const scheme = useDemoScheme();
  return <RidgelineChart height={420} colorScheme={scheme} xAxis={[{ label: 'Daily high (°C)' }]} series={[{ data, dimension: 'month', metric: 'high', overlap: 1.8, showMedian: true, numberFormat: '.1f' }]} />;
}
