import { useEffect, useState } from 'react';
import { WaffleChart, type WaffleLayout } from '@rsc-gl/react';
import { useDemoScheme } from '../util';

const data = [
  { label: 'Housing', value: 34 },
  { label: 'Food', value: 22 },
  { label: 'Transport', value: 17 },
  { label: 'Health', value: 11 },
  { label: 'Leisure', value: 9 },
  { label: 'Savings', value: 7 },
];
const LAYOUTS: { id: WaffleLayout; label: string }[] = [
  { id: 'grid', label: 'Grid' },
  { id: 'multiples', label: 'Per category' },
  { id: 'bars', label: 'Bars' },
  { id: 'arc', label: 'Half arc' },
  { id: 'circle', label: 'Circle' },
  { id: 'clusters', label: 'Clusters' },
];

/** Every cell keeps its identity, so switching layouts flies each one to its new place. */
export default function WaffleMorphDemo() {
  const scheme = useDemoScheme();
  const [layout, setLayout] = useState<WaffleLayout>('grid');
  const [auto, setAuto] = useState(false);
  useEffect(() => {
    if (!auto) return;
    const id = setInterval(() => setLayout((l) => LAYOUTS[(LAYOUTS.findIndex((x) => x.id === l) + 1) % LAYOUTS.length].id), 2600);
    return () => clearInterval(id);
  }, [auto]);
  return (
    <div>
      <div style={{ display: 'flex', gap: 10, marginBottom: 10, flexWrap: 'wrap', alignItems: 'center', fontSize: 13 }}>
        <div className="seg seg-wrap" role="group" aria-label="Layout">
          {LAYOUTS.map((l) => (
            <button key={l.id} aria-pressed={layout === l.id} onClick={() => setLayout(l.id)}>
              {l.label}
            </button>
          ))}
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Cycle automatically
        </label>
      </div>
      <WaffleChart
        height={360}
        colorScheme={scheme}
        title="Household budget"
        animation={{ duration: 1300, easing: 'cubicInOut', stagger: 0.45 }}
        series={[{ data, layout, label: 'Budget', valueFormatter: (v) => (v === null ? '' : `${v}%`) }]}
      />
    </div>
  );
}
