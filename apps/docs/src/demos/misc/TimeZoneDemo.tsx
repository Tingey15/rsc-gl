import { useMemo, useState } from 'react';
import { LineChart } from '@rsc-gl/react';
import { useDemoScheme } from '../util';

const ZONES = ['America/New_York', 'Europe/London', 'Asia/Kolkata'];

const RANGES = {
  week: { label: '26 Oct – 4 Nov 2024 (London and New York both fall back)', start: Date.UTC(2024, 9, 26), hours: 9 * 24 },
  night: { label: '3 Nov 2024, 03:00–09:00 UTC (New York repeats 1 AM)', start: Date.UTC(2024, 10, 3, 3), hours: 6 },
};

/** One set of timestamps, drawn on time axes in three zones: ticks fall on each zone's midnights and whole hours. */
export default function TimeZoneDemo() {
  const scheme = useDemoScheme();
  const [range, setRange] = useState<keyof typeof RANGES>('week');
  const { times, values } = useMemo(() => {
    const r = RANGES[range];
    const step = range === 'week' ? 36e5 : 3e5;
    const n = (r.hours * 36e5) / step;
    const times = Array.from({ length: n + 1 }, (_, i) => r.start + i * step);
    const values = times.map((t) => Math.round((50 + 30 * Math.sin((t / 864e5) * 2 * Math.PI) + 8 * Math.sin(t / 7e6)) * 10) / 10);
    return { times, values };
  }, [range]);
  return (
    <div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
        <select className="btn" aria-label="Time range" value={range} onChange={(e) => setRange(e.target.value as keyof typeof RANGES)}>
          {Object.entries(RANGES).map(([k, r]) => (
            <option key={k} value={k}>
              {r.label}
            </option>
          ))}
        </select>
      </div>
      <div style={{ display: 'grid', gap: 12 }}>
        {ZONES.map((zone) => (
          <LineChart
            key={zone}
            height={170}
            colorScheme={scheme}
            hideLegend
            title={zone}
            xAxis={[{ data: times, scaleType: 'time', timeZone: zone, granularity: range === 'week' ? 'day' : 'hour', grid: true }]}
            yAxis={[{ tickNumber: 3 }]}
            series={[{ data: values, label: 'Load', curve: 'monotoneX' }]}
          />
        ))}
      </div>
    </div>
  );
}
