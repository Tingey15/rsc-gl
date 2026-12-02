import { LineChart } from '@rsc-gl/react';
import { useDemoScheme } from '../util';
import { A11yCard } from './A11yCard';

const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A visible "Data table" button, opt-in sonification (S), and announcements in your own words. */
export default function DataTableSound() {
  const scheme = useDemoScheme();
  return (
    <A11yCard title="Data table button, sound and custom wording">
      <LineChart
        height={280}
        colorScheme={scheme}
        title="Average temperature"
        xAxis={[{ data: months, scaleType: 'point' }]}
        series={[{ data: [3, 4, 8, 12, 16, 20, 23, 22, 18, 13, 7, 4], label: 'Berlin', valueFormatter: (v) => (v === null ? '' : `${v} °C`) }]}
        dataTableButton
        sonification
        describeItem={(item, text) => (item.value !== null && item.value !== undefined && item.value >= 20 ? `${text}. Summer peak` : text)}
      />
    </A11yCard>
  );
}
