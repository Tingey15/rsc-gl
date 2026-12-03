import { useState } from 'react';
import { WaffleChart } from '@rsc-gl/react';
import { useDemoScheme } from '../util';

/** Seats of a fictional 450-seat assembly after three elections. */
const GROUPS = ['Harbor', 'Meadow', 'Summit', 'Valley', 'Coast', 'Independents'];
const ELECTIONS: Record<string, number[]> = {
  '2019': [150, 110, 95, 45, 30, 20],
  '2022': [120, 135, 80, 60, 38, 17],
  '2025': [95, 150, 70, 72, 50, 13],
};
const SWEEPS = [
  { id: 180, label: 'Half circle' },
  { id: 240, label: 'Wide arc' },
  { id: 360, label: 'Ring' },
];

/**
 * A parliament chart: `layout: 'arc'` with `unit: 1` draws one cell per seat in concentric rows. Changing the
 * election moves seats between groups; the sweep, hole, rows and fill order reshape the arc.
 */
export default function WaffleArcDemo() {
  const scheme = useDemoScheme();
  const [year, setYear] = useState('2025');
  const [sweep, setSweep] = useState(180);
  const [inner, setInner] = useState(0.4);
  const [rows, setRows] = useState(0);
  const [fill, setFill] = useState<'wedge' | 'rows'>('wedge');
  const [shape, setShape] = useState<'circle' | 'rounded' | 'square'>('circle');
  const seats = ELECTIONS[year];
  const total = seats.reduce((a, v) => a + v, 0);
  const data = GROUPS.map((label, i) => ({ label, value: seats[i] }));
  return (
    <div>
      <div style={{ display: 'flex', gap: 10, marginBottom: 10, flexWrap: 'wrap', alignItems: 'center', fontSize: 13 }}>
        <div className="seg" role="group" aria-label="Election">
          {Object.keys(ELECTIONS).map((y) => (
            <button key={y} aria-pressed={year === y} onClick={() => setYear(y)}>
              {y}
            </button>
          ))}
        </div>
        <div className="seg" role="group" aria-label="Sweep">
          {SWEEPS.map((s) => (
            <button key={s.id} aria-pressed={sweep === s.id} onClick={() => setSweep(s.id)}>
              {s.label}
            </button>
          ))}
        </div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          Hole {Math.round(inner * 100)}%
          <input type="range" min={0} max={0.8} step={0.05} value={inner} onChange={(e) => setInner(Number(e.target.value))} aria-label="Hole" aria-valuetext={`${Math.round(inner * 100)}%`} />
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          Rows
          <select className="btn" value={rows} onChange={(e) => setRows(Number(e.target.value))} aria-label="Rows">
            <option value={0}>Auto</option>
            {[4, 6, 8, 12, 16].map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          Fill
          <select className="btn" value={fill} onChange={(e) => setFill(e.target.value as typeof fill)} aria-label="Fill">
            <option value="wedge">Slices</option>
            <option value="rows">Row by row</option>
          </select>
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          Cells
          <select className="btn" value={shape} onChange={(e) => setShape(e.target.value as typeof shape)} aria-label="Cells">
            <option value="circle">Circle</option>
            <option value="rounded">Rounded</option>
            <option value="square">Square</option>
          </select>
        </label>
      </div>
      <WaffleChart
        height={380}
        colorScheme={scheme}
        legend={{ position: 'bottom' }}
        title={`Assembly seats, ${year}`}
        animation={{ duration: 1100, easing: 'cubicInOut' }}
        series={[
          {
            data,
            label: 'Seats',
            layout: 'arc',
            unit: 1,
            arcAngle: sweep,
            innerRadius: inner,
            arcRows: rows || undefined,
            arcFill: fill,
            cellShape: shape,
            legendValue: 'value',
            centerLabel: String(total),
            centerCaption: `seats · majority ${Math.floor(total / 2) + 1}`,
          },
        ]}
      />
    </div>
  );
}
