import { useState } from 'react';
import { AreaChart } from '@rsc-gl/react';
import { useDemoScheme } from '../util';

const genres = ['Rock', 'Pop', 'Hip hop', 'Electronic', 'Jazz', 'Classical'];
const years = Array.from({ length: 30 }, (_, i) => 1995 + i);

/** Listening hours per genre and year (made up): smooth rises and falls that cross each other. */
const plays = genres.map((_, g) =>
  years.map((_, i) => {
    const peak = 4 + g * 4.5;
    const width = 5 + (g % 3) * 2;
    return Math.round((8 + 60 * Math.exp(-((i - peak) ** 2) / (2 * width * width)) + 6 * Math.sin(i / 3 + g)) * 10) / 10;
  }),
);

const OFFSETS = ['wiggle', 'silhouette', 'expand', 'zero'] as const;

/** A streamgraph: stacked areas around a moving baseline. Tooltips show each layer's own value. */
export default function Streamgraph() {
  const scheme = useDemoScheme();
  const [offset, setOffset] = useState<(typeof OFFSETS)[number]>('wiggle');
  return (
    <div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 10, flexWrap: 'wrap' }} role="group" aria-label="Stack offset">
        {OFFSETS.map((o) => (
          <button key={o} className="btn" aria-pressed={offset === o} onClick={() => setOffset(o)}>
            stackOffset: '{o}'
          </button>
        ))}
      </div>
      <AreaChart
        height={340}
        colorScheme={scheme}
        tooltip={{ trigger: 'axis' }}
        xAxis={[{ data: years, scaleType: 'point', valueFormatter: (v) => String(v) }]}
        // The baseline moves, so the y values only matter as thickness: hide the labels except for shares.
        yAxis={[offset === 'expand' ? { labelFormat: 'percentage' } : offset === 'zero' ? {} : { hideTickLabels: true, disableTicks: true }]}
        series={genres.map((g, i) => ({ data: plays[i], label: g, stack: 'genres', stackOffset: offset, opacity: 0.9 }))}
      />
    </div>
  );
}
