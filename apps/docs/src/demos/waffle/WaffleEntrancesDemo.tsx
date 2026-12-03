import { useEffect, useMemo, useRef, useState } from 'react';
import { WaffleChart, type EasingName, type WaffleEnter } from '@rsc-gl/react';
import { rng } from '../data';
import { useDemoScheme } from '../util';

const ENTRANCES: { id: WaffleEnter; label: string; easing: EasingName }[] = [
  { id: 'cascade', label: 'Cascade', easing: 'cubicOut' },
  { id: 'random', label: 'Random', easing: 'backOut' },
  { id: 'radial', label: 'Radial', easing: 'backOut' },
  { id: 'diagonal', label: 'Diagonal', easing: 'cubicOut' },
  { id: 'spiral', label: 'Spiral', easing: 'backOut' },
  { id: 'rain', label: 'Rain', easing: 'cubicOut' },
  { id: 'category', label: 'Category', easing: 'cubicOut' },
  { id: 'fade', label: 'Fade', easing: 'linear' },
];

const DEVICES = ['Phone', 'Desktop', 'Tablet', 'TV'];

function devices(seed: number) {
  const r = rng(seed);
  return DEVICES.map((label, i) => ({ label, value: Math.round(10 + r() * (60 - i * 12)) }));
}

/**
 * Each entrance replays on click. "New data" shows the update animation: with "Cells flow" each category keeps its
 * cells, which travel to their new places; with "Cells recolor" every cell stays put and changes color in fill order.
 */
export default function WaffleEntrancesDemo() {
  const scheme = useDemoScheme();
  const [enter, setEnter] = useState<WaffleEnter>('spiral');
  const [run, setRun] = useState(0);
  const [seed, setSeed] = useState(1);
  const [update, setUpdate] = useState<'flow' | 'recolor'>('flow');
  const [stagger, setStagger] = useState(0.7);
  const [duration, setDuration] = useState(1400);
  const easing = ENTRANCES.find((e) => e.id === enter)!.easing;
  const data = useMemo(() => devices(seed), [seed]);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  /** The mode only shows when the data changes: switch it, then bring new data a moment later to show it off. */
  const switchUpdate = (m: 'flow' | 'recolor') => {
    setUpdate(m);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setSeed((s) => s + 1), 120);
  };
  /** Timing changes show on the next run: replay the entrance when a slider is let go. */
  const replay = () => setRun((n) => n + 1);
  return (
    <div>
      <div className="seg seg-wrap" role="group" aria-label="Entrance" style={{ marginBottom: 10 }}>
        {ENTRANCES.map((e) => (
          <button
            key={e.id}
            aria-pressed={enter === e.id}
            onClick={() => {
              setEnter(e.id);
              setRun((n) => n + 1);
            }}
          >
            {e.label}
          </button>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 14, marginBottom: 10, flexWrap: 'wrap', alignItems: 'center', fontSize: 13 }}>
        <button className="btn" data-primary onClick={() => setSeed((s) => s + 1)}>
          New data
        </button>
        <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          On new data
          <span className="seg" role="group" aria-label="On new data">
            {(['flow', 'recolor'] as const).map((m) => (
              <button key={m} aria-pressed={update === m} onClick={() => switchUpdate(m)}>
                {m === 'flow' ? 'Cells flow' : 'Cells recolor'}
              </button>
            ))}
          </span>
        </span>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          Stagger {stagger.toFixed(1)}
          <input
            type="range"
            min={0}
            max={0.9}
            step={0.1}
            value={stagger}
            onChange={(e) => setStagger(Number(e.target.value))}
            onPointerUp={replay}
            onKeyUp={(e) => /^(Arrow|Home|End|Page)/.test(e.key) && replay()}
          />
        </label>
        <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          Duration {duration} ms
          <input
            type="range"
            min={300}
            max={3000}
            step={100}
            value={duration}
            aria-valuetext={`${duration} ms`}
            onChange={(e) => setDuration(Number(e.target.value))}
            onPointerUp={replay}
            onKeyUp={(e) => /^(Arrow|Home|End|Page)/.test(e.key) && replay()}
          />
        </label>
      </div>
      <WaffleChart
        key={run}
        height={320}
        colorScheme={scheme}
        series={[
          {
            data,
            label: 'Sessions',
            rows: 10,
            columns: 20,
            enterAnimation: enter,
            updateAnimation: update,
            animation: { duration, stagger, easing },
          },
        ]}
      />
    </div>
  );
}
