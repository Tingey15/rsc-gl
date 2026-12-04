import { MarimekkoChart } from '@rsc-gl/react';
import { useDemoScheme } from '../util';

// Market size by region (column width) and the share each vendor holds within it.
const regions: [string, number, number[]][] = [
  ['North America', 420, [0.38, 0.27, 0.2, 0.15]],
  ['Europe', 310, [0.22, 0.34, 0.26, 0.18]],
  ['Asia Pacific', 520, [0.18, 0.21, 0.41, 0.2]],
  ['Latin America', 120, [0.3, 0.25, 0.15, 0.3]],
  ['Middle East & Africa', 90, [0.25, 0.3, 0.2, 0.25]],
];
const vendors = ['Aster', 'Brightline', 'Cobalt', 'Others'];
const data = regions.flatMap(([region, size, shares]) => vendors.map((vendor, i) => ({ region, vendor, revenue: Math.round(size * shares[i]) })));

export default function MarimekkoDemo() {
  const scheme = useDemoScheme();
  return <MarimekkoChart height={380} colorScheme={scheme} series={[{ data, dimension: 'region', segmentField: 'vendor', metric: 'revenue', numberFormat: '$,.0f' }]} />;
}
