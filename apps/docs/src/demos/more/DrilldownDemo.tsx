import { useState } from 'react';
import { SunburstChart, TreemapChart } from '@rsc-gl/react';
import { useDemoScheme } from '../util';

const root = {
  name: 'Portfolio',
  children: [
    {
      name: 'Technology',
      children: [
        { name: 'Chips', children: [{ name: 'Design', value: 24 }, { name: 'Foundry', value: 18 }] },
        { name: 'Cloud', children: [{ name: 'Compute', value: 21 }, { name: 'Storage', value: 9 }, { name: 'Network', value: 5 }] },
        { name: 'Software', children: [{ name: 'Apps', value: 16 }, { name: 'Security', value: 12 }] },
        { name: 'Devices', value: 16 },
      ],
    },
    {
      name: 'Health',
      children: [
        { name: 'Pharma', children: [{ name: 'Oncology', value: 14 }, { name: 'Vaccines', value: 9 }, { name: 'Generics', value: 7 }] },
        { name: 'Devices', value: 12 },
        { name: 'Insurance', value: 9 },
      ],
    },
    { name: 'Energy', children: [{ name: 'Solar', value: 18 }, { name: 'Wind', value: 11 }, { name: 'Grid', value: 8 }] },
    { name: 'Finance', children: [{ name: 'Banks', value: 22 }, { name: 'Payments', value: 17 }] },
  ],
};

/**
 * Click a group to zoom into it; the breadcrumb, Backspace or Escape go back up. Both charts share one
 * path, so switching keeps the level.
 */
export default function DrilldownDemo() {
  const scheme = useDemoScheme();
  const [kind, setKind] = useState<'treemap' | 'sunburst'>('treemap');
  const [path, setPath] = useState<string[]>([]);
  const drilldown = { path, onDrill: setPath };
  return (
    <div>
      <div style={{ display: 'flex', gap: 10, marginBottom: 10, flexWrap: 'wrap', alignItems: 'center', fontSize: 13 }}>
        <div className="seg" role="group" aria-label="Chart type">
          <button aria-pressed={kind === 'treemap'} onClick={() => setKind('treemap')}>
            Treemap
          </button>
          <button aria-pressed={kind === 'sunburst'} onClick={() => setKind('sunburst')}>
            Sunburst
          </button>
        </div>
        <button className="btn" disabled={!path.length} onClick={() => setPath([])}>
          Back to the top
        </button>
        <span style={{ color: 'var(--muted)' }} aria-live="polite" data-testid="drill-path">
          Path: {path.length ? path.join(' / ') : '(top)'}
        </span>
      </div>
      {kind === 'treemap' ? (
        <TreemapChart height={400} colorScheme={scheme} drilldown={drilldown} series={[{ root, label: 'Allocation' }]} />
      ) : (
        <SunburstChart height={400} colorScheme={scheme} drilldown={drilldown} series={[{ root, label: 'Allocation' }]} />
      )}
    </div>
  );
}
