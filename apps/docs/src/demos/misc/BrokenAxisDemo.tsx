import { useState } from 'react';
import { BarChart } from '@rsc-gl/react';
import { useDemoScheme } from '../util';

/** Monthly orders per store: one flagship store dwarfs the rest. */
const stores = [
  { store: 'Flagship', orders: 9420 },
  { store: 'Harbor', orders: 610 },
  { store: 'Old Town', orders: 480 },
  { store: 'Airport', orders: 735 },
  { store: 'Mall', orders: 552 },
  { store: 'Station', orders: 398 },
];

/** A broken value axis skips 1,000 to 9,000 so the small stores stay readable next to the flagship. */
export default function BrokenAxisDemo() {
  const scheme = useDemoScheme();
  const [broken, setBroken] = useState(true);
  return (
    <div>
      <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center', marginBottom: 10 }}>
        <input type="checkbox" checked={broken} onChange={(e) => setBroken(e.target.checked)} />
        Break the axis between 1,000 and 9,000
      </label>
      <BarChart
        height={320}
        colorScheme={scheme}
        xAxis={[{ scaleType: 'band' }]}
        yAxis={[{ label: 'Orders', breaks: broken ? [{ from: 1000, to: 9000, gap: 14 }] : undefined }]}
        series={[{ data: stores, dimension: 'store', metric: 'orders', label: 'Orders', barLabel: 'value' }]}
      />
    </div>
  );
}
