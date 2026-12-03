import { useMemo, useState } from 'react';
import { LineChart, type MarqueeComparison } from '@rsc-gl/react';
import { useDemoScheme } from '../util';

/**
 * Ready-made comparison: `marquee={{ compare: true }}` shows the values at both ends of the selection, the change
 * and the % change for every series, marks the compared points, and announces the result to screen readers.
 */
export default function MarqueeCompareDemo() {
  const scheme = useDemoScheme();
  const [between, setBetween] = useState<'ends' | 'extremes'>('ends');
  const [stats, setStats] = useState(false);
  const [action, setAction] = useState<'select' | 'zoom'>('select');
  const [result, setResult] = useState<MarqueeComparison | null>(null);
  const data = useMemo(() => {
    const start = Date.UTC(2025, 0, 1);
    let rev = 120;
    let cost = 80;
    return Array.from({ length: 60 }, (_, i) => {
      rev += Math.sin(i / 4) * 3 + (i > 30 ? 1.1 : -0.4);
      cost += Math.cos(i / 5) * 1.6 + 0.35;
      return { t: start + i * 864e5, revenue: Math.round(rev * 10) / 10, costs: Math.round(cost * 10) / 10 };
    });
  }, []);
  return (
    <div>
      <div style={{ display: 'flex', gap: 10, marginBottom: 10, flexWrap: 'wrap', alignItems: 'center', fontSize: 13 }}>
        <div className="seg" role="group" aria-label="Compare">
          <button aria-pressed={between === 'ends'} aria-label="First to last" onClick={() => setBetween('ends')}>
            First → last
          </button>
          <button aria-pressed={between === 'extremes'} aria-label="Lowest to highest" onClick={() => setBetween('extremes')}>
            Low ↔ high
          </button>
        </div>
        <div className="seg" role="group" aria-label="After the drag">
          {/* The chart remounts for the new action: start over with no result. */}
          <button
            aria-pressed={action === 'select'}
            onClick={() => {
              setAction('select');
              setResult(null);
            }}
          >
            Keep selection
          </button>
          <button
            aria-pressed={action === 'zoom'}
            onClick={() => {
              setAction('zoom');
              setResult(null);
            }}
          >
            Zoom in
          </button>
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <input type="checkbox" checked={stats} onChange={(e) => setStats(e.target.checked)} /> Low, high and average
        </label>
      </div>
      <LineChart
        key={action}
        height={340}
        colorScheme={scheme}
        // Costs going down is good news: invert just that series.
        marquee={{ action, compare: { between, stats, invert: ['costs'] }, onCompare: setResult }}
        xAxis={[{ data: data.map((d) => d.t), scaleType: 'time' }]}
        series={[
          { data: data.map((d) => d.revenue), label: 'Revenue', curve: 'monotoneX', valueFormatter: (v) => (v === null ? '' : `$${v.toFixed(1)}k`) },
          { id: 'costs', data: data.map((d) => d.costs), label: 'Costs', curve: 'monotoneX', valueFormatter: (v) => (v === null ? '' : `$${v.toFixed(1)}k`) },
        ]}
      />
      <p style={{ fontSize: 13, color: 'var(--muted)', minHeight: 20, margin: '8px 0 0' }}>
        {result ? <>onCompare: {result.text}</> : 'Drag across the chart to compare two points.'}
      </p>
    </div>
  );
}
