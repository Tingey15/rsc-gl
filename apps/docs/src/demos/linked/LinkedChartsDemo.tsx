import { useMemo, useState } from 'react';
import { BarChart, ChartGroup, LineChart, ScatterChart, crosshairPlugin, useChartGroup, type LinkedSelectionEntry } from '@rsc-gl/react';
import { useDemoScheme } from '../util';

const DAY = 864e5;
const START = Date.UTC(2025, 2, 1);
const DAYS = 42;

/** Six weeks of a small web shop: visits per day, orders per day and individual deals. */
function makeData() {
  const dates = Array.from({ length: DAYS }, (_, i) => new Date(START + i * DAY));
  let v = 1200;
  const visits = dates.map((_, i) => (v = Math.round(v + Math.sin(i / 3) * 90 + (i % 7 === 5 ? -220 : 40))));
  const orders = visits.map((x, i) => Math.round(x / 28 + (i % 5) * 2));
  const deals = dates.flatMap((d, i) =>
    Array.from({ length: 3 }, (_, k) => ({ id: `${i}-${k}`, x: d.getTime() + (k + 1) * 6 * 36e5, y: Math.round(40 + ((i * 37 + k * 53) % 120) + orders[i] / 2) })),
  );
  return { dates, visits, orders, deals };
}

const day = (t: number) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

/** Clears every brush in the surrounding group. */
function ClearButton() {
  const group = useChartGroup();
  return <button onClick={() => group.clearSelection()}>Clear selection</button>;
}

/**
 * Three charts in one `<ChartGroup>`: hovering one shows the crosshair and tooltip at the same date in the
 * others, zooming one (Ctrl / ⌘ + wheel) zooms all three, and a brush shows in every chart.
 */
export default function LinkedChartsDemo() {
  const scheme = useDemoScheme();
  const { dates, visits, orders, deals } = useMemo(makeData, []);
  const [selection, setSelection] = useState<LinkedSelectionEntry[]>([]);
  // One plugin instance per chart (plugins keep per-chart state).
  const crosshairs = useMemo(() => [crosshairPlugin({ y: false }), crosshairPlugin({ y: false }), crosshairPlugin({ y: false })], []);
  const range = selection[0]?.selection.x;
  return (
    <ChartGroup onSelectionChange={setSelection}>
      <div style={{ display: 'grid', gap: 12 }}>
        <LineChart
          className="linked-visits"
          height={220}
          colorScheme={scheme}
          title="Visits per day"
          plugins={[crosshairs[0]]}
          marquee={{ action: 'select', modifier: 'shift' }}
          xAxis={[{ scaleType: 'time', data: dates, zoom: true }]}
          series={[{ id: 'visits', label: 'Visits', data: visits, curve: 'monotoneX', showMark: false }]}
        />
        <BarChart
          className="linked-orders"
          height={200}
          colorScheme={scheme}
          title="Orders per day"
          plugins={[crosshairs[1]]}
          xAxis={[{ scaleType: 'band', data: dates, valueFormatter: (d) => day(Number(d)) }]}
          series={[{ id: 'orders', label: 'Orders', data: orders }]}
        />
        <ScatterChart
          className="linked-deals"
          height={220}
          colorScheme={scheme}
          title="Deal size (each deal)"
          plugins={[crosshairs[2]]}
          xAxis={[{ scaleType: 'time', min: START, max: START + DAYS * DAY, zoom: true }]}
          series={[{ id: 'deals', label: 'Deal size', data: deals, valueFormatter: (v) => (v === null ? '' : `$${v}`) }]}
        />
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', fontSize: 13, color: 'var(--muted)' }}>
          <ClearButton />
          <span>{range ? `Selected ${day(Number(range[0]))} – ${day(Number(range[1]))}` : 'Shift + drag across the line chart to brush a range.'}</span>
        </div>
      </div>
    </ChartGroup>
  );
}
