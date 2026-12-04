import { DumbbellChart } from '@rsc-gl/react';
import { useDemoScheme } from '../util';

// Life expectancy in 2000 and 2024 for six (fictional) countries.
const life = [
  { country: 'Aldoria', y2000: 64.2, y2024: 73.1 },
  { country: 'Belmont', y2000: 71.5, y2024: 78.9 },
  { country: 'Corvia', y2000: 58.8, y2024: 69.4 },
  { country: 'Dunmere', y2000: 76.1, y2024: 81.2 },
  { country: 'Estria', y2000: 69.9, y2024: 68.7 },
  { country: 'Fenwick', y2000: 61.3, y2024: 72.6 },
  { country: 'Galen', y2000: 66.0, y2024: 74.8 },
];

export default function DumbbellDemo() {
  const scheme = useDemoScheme();
  return (
    <DumbbellChart
      height={320}
      colorScheme={scheme}
      xAxis={[{ label: 'Life expectancy (years)' }]}
      series={[{ data: life, dimension: 'country', startField: 'y2000', endField: 'y2024', startLabel: '2000', endLabel: '2024', sort: 'descending', showValues: true, numberFormat: '.1f' }]}
    />
  );
}
