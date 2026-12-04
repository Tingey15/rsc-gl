import { useState } from 'react';
import { CalendarChart } from '@rsc-gl/react';
import { rng } from '../data';
import { useDemoScheme } from '../util';

// Two years of daily commits: quieter weekends, a holiday lull and release crunches.
const r = rng(14);
const data: { date: string; commits: number }[] = [];
for (let t = new Date(2025, 0, 1); t.getFullYear() < 2027; t = new Date(t.getFullYear(), t.getMonth(), t.getDate() + 1)) {
  const weekend = t.getDay() === 0 || t.getDay() === 6;
  const holiday = t.getMonth() === 11 && t.getDate() > 20;
  const crunch = [2, 5, 9].includes(t.getMonth()) && t.getDate() > 18;
  const base = weekend ? 1 : 6;
  const n = Math.round(base * (holiday ? 0.2 : 1) * (crunch ? 2.2 : 1) * (0.4 + r() * 1.2));
  if (n > 0) data.push({ date: `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`, commits: n });
}

export default function CalendarDemo() {
  const scheme = useDemoScheme();
  const [monday, setMonday] = useState(true);
  return (
    <div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
        <button className="btn" aria-pressed={monday} data-primary={monday} onClick={() => setMonday((v) => !v)}>
          weeks start on Monday
        </button>
      </div>
      <CalendarChart height={300} colorScheme={scheme} series={[{ data, metric: 'commits', label: 'Commits', weekStart: monday ? 1 : 0, colorScheme: 'greens' }]} />
    </div>
  );
}
