import { useEffect, useMemo, useRef, useState } from 'react';
import { RenderEngine } from '@rsc-gl/core';
import { LineChart } from '@rsc-gl/react';
import { rng } from '../data';
import { useDemoScheme } from '../util';
import { Note, Readouts, Rolling, Toolbar, int, isPhone, ms, useFrameStats, useGpuDevices, useInView } from './shared';

const WINDOW = 60;
const XS = Array.from({ length: WINDOW }, (_, i) => i);
/** Values above this draw in red, with a ▲ next to the reading. */
const HIGH = 80;

/** Fifty sensors, each a 60-sample window, all updated together on one GPU device. */
export default function StreamingWall() {
  const scheme = useDemoScheme();
  const phone = useMemo(isPhone, []);
  const charts = phone ? 16 : 50;
  const hz = phone ? 5 : 10;
  const box = useRef<HTMLDivElement>(null);
  const inView = useInView(box);
  // The charts mount the first time the demo scrolls into view, and stay mounted after that.
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (inView) setSeen(true);
  }, [inView]);
  const [running, setRunning] = useState(false);
  const r = useMemo(() => rng(5), []);
  const [values, setValues] = useState(() =>
    Array.from({ length: charts }, (_, c) => {
      let v = 30 + r() * 40;
      return Array.from({ length: WINDOW }, (_, i) => (v = step(v, r, c + i)));
    }),
  );
  const ticks = useRef(0);
  const tStart = useRef(0);
  const committed = useRef<number | null>(null);
  const cost = useRef(new Rolling(20));
  const [readout, setReadout] = useState<{ updates: number; engineFps: number; cost: number } | null>(null);
  const devices = useGpuDevices();

  // One timer drives every chart: each tick appends a sample to all of them.
  useEffect(() => {
    if (!running || !inView) return;
    ticks.current = 0;
    tStart.current = performance.now();
    const id = setInterval(() => {
      committed.current = performance.now();
      ticks.current++;
      setValues((prev) => prev.map((v, c) => [...v.slice(1), step(v[v.length - 1], r, c + ticks.current)]));
    }, 1000 / hz);
    const report = setInterval(() => {
      const secs = (performance.now() - tStart.current) / 1000;
      setReadout({ updates: (ticks.current * charts) / secs, engineFps: RenderEngine.all().find((e) => e.backend && e.size > 0)?.fps ?? 0, cost: cost.current.median });
    }, 500);
    return () => {
      clearInterval(id);
      clearInterval(report);
    };
  }, [running, inView]);

  // Runs after all charts applied their new data: React render + layout of every chart.
  useEffect(() => {
    if (committed.current === null) return;
    cost.current.push(performance.now() - committed.current);
    committed.current = null;
  }, [values]);

  const frames = useFrameStats(running && inView);
  return (
    <div ref={box}>
      <Toolbar>
        <button className="btn" data-primary={running} onClick={() => setRunning((x) => !x)}>
          {running ? 'Stop stream' : 'Start stream'}
        </button>
        <Note>
          {charts} charts × {hz} updates per second{phone ? ' (reduced on phones)' : ''}. Pauses when scrolled away. Red with ▲: latest value above {HIGH}.
        </Note>
      </Toolbar>
      <Readouts
        items={[
          { label: 'Chart updates / s', value: running && readout ? int(readout.updates) : '–', title: 'Measured: timer ticks × charts per second' },
          { label: 'Update cost', value: running && readout ? ms(readout.cost) : '–', title: 'React render plus layout of every chart for one tick (median)' },
          {
            label: 'Engine frames / s',
            value: running && readout ? int(readout.engineFps) : '–',
            title: 'Frames the shared engine drew in the last second. It draws only when data changes.',
          },
          { label: 'Page fps', value: running && frames ? `${frames.fps.toFixed(0)} fps` : '–' },
          { label: 'Frame p95', value: running && frames ? ms(frames.p95) : '–' },
          {
            label: 'GPU devices',
            value: devices.count ? `${devices.count} (${devices.backend})` : devices.vector ? `0 (${devices.backend})` : '–',
            title: devices.vector ? 'The D3 renderers draw without a GPU device.' : 'GPU devices created on this page. Every chart on the page shares it.',
          },
        ]}
      />
      <div style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fill, minmax(${phone ? 100 : 118}px, 1fr))`, gap: 6 }}>
        {values.map((v, c) => (
          <div key={c} style={{ border: '1px solid var(--border)', borderRadius: 6, padding: '3px 4px 0', minWidth: 0 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10.5, color: 'var(--muted)', fontVariantNumeric: 'tabular-nums' }}>
              <span>S{String(c + 1).padStart(2, '0')}</span>
              <b style={{ color: 'var(--text)' }}>
                {v[v.length - 1] > HIGH ? '▲ ' : ''}
                {v[v.length - 1].toFixed(1)}
              </b>
            </div>
            {!seen ? (
              <div style={{ height: 44 }} />
            ) : (
              <LineChart
                height={44}
                colorScheme={scheme}
                hideLegend
                skipAnimation
                tooltip={false}
                disableKeyboardNavigation
                margin={{ top: 2, right: 0, bottom: 2, left: 0 }}
                grid={{}}
                xAxis={[{ data: XS, scaleType: 'linear', position: 'none', domainLimit: 'strict' }]}
                yAxis={[{ min: 0, max: 100, position: 'none' }]}
                series={[{ data: v, curve: 'linear', area: true, showMark: false, lineWidth: 1.25, color: v[v.length - 1] > HIGH ? '#d9475b' : undefined }]}
              />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Bounded random walk with a slow wave per sensor. */
function step(v: number, r: () => number, t: number): number {
  return Math.max(2, Math.min(98, v + (r() - 0.5) * 9 + Math.sin(t / 9) * 1.5));
}
