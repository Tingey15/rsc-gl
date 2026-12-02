// Stress race: the same RSC scatter chart on the D3 Canvas renderer (RSC-D3) and on the GPU (RSC-GL), taking turns, with measured frame times.
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { ChartsEngineProvider, ScatterChart, type ChartHandle } from '@rsc-gl/react';
import { d3CanvasBackend } from '@rsc-gl/core/d3';
import { useDemoScheme } from '../util';

const MIN_POINTS = 1_000;
const MAX_POINTS = 2_000_000;
const DEFAULT_POINTS = 50_000;
/** Above this, ask before running: slow devices can stall for seconds per frame. */
const CONFIRM_ABOVE = 500_000;
/** Each panel animates alone for this long, then hands over. */
const TURN_MS = 3000;
/** A single frame longer than this stops the race. */
const WATCHDOG_MS = 2500;
const HEIGHT = 240;
/** Points per series the D3 renderers draw from typed arrays (the rest are thinned evenly). */
const MAX_D3_POINTS = 20_000;
const COLORS = ['#4f6bed', '#22a884', '#e06d3c', '#d9a400', '#a656d6', '#2fa3c7', '#d9475b', '#7a8b99'];
/** Visible part of the x domain while panning. */
const WINDOW = 40;
/** Highlight sweep: a cluster is highlighted for HOLD_MS of every CYCLE_MS, like a pointer moving along a legend. */
const CYCLE_MS = 500;
const HOLD_MS = 300;

type Lib = 'd3' | 'gl';
type Mode = 'highlight' | 'pan';
interface Stats {
  fps: number;
  mean: number;
  p95: number;
  frames: number;
}

/** Slider position (0..1000, logarithmic) ↔ point count, rounded to two significant digits. */
const toCount = (s: number) => {
  const raw = MIN_POINTS * Math.pow(MAX_POINTS / MIN_POINTS, s / 1000);
  const mag = Math.pow(10, Math.floor(Math.log10(raw)) - 1);
  return Math.min(MAX_POINTS, Math.max(MIN_POINTS, Math.round(raw / mag) * mag));
};
const toSlider = (n: number) => Math.round((1000 * Math.log(n / MIN_POINTS)) / Math.log(MAX_POINTS / MIN_POINTS));

/** Deterministic clusters in [0, 100]², one interleaved x, y array per cluster. */
function makeClusters(n: number): Float32Array[] {
  let seed = 7;
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return COLORS.map((_, k) => {
    const m = Math.floor(n / COLORS.length) + (k < n % COLORS.length ? 1 : 0);
    const [cx, cy, r] = [8 + rnd() * 84, 15 + rnd() * 70, 4 + rnd() * 8];
    const out = new Float32Array(m * 2);
    for (let i = 0; i < m; i++) {
      // Box-Muller: normal around the cluster center.
      const a = Math.sqrt(-2 * Math.log(rnd() + 1e-9));
      const b = 2 * Math.PI * rnd();
      out[i * 2] = Math.min(100, Math.max(0, cx + a * Math.cos(b) * r));
      out[i * 2 + 1] = Math.min(100, Math.max(0, cy + a * Math.sin(b) * r));
    }
    return out;
  });
}

const markerSize = (n: number) => (n > 100_000 ? 2 : 4);
/** Low per-point opacity so dense clusters do not saturate and the fade stays visible. */
const opacity = (n: number) => Math.min(0.7, Math.max(0.04, 6_000 / n));

/** The pan window at time t (ms): a slow back-and-forth sweep. */
const windowAt = (t: number): [number, number] => {
  const c = 50 + (50 - WINDOW / 2) * Math.sin((2 * Math.PI * t) / 5000);
  return [c - WINDOW / 2, c + WINDOW / 2];
};
/** Highlighted cluster at time t (ms), or -1 between highlights. */
const highlightAt = (t: number) => (t % CYCLE_MS < HOLD_MS ? Math.floor(t / CYCLE_MS) % COLORS.length : -1);

function summarize(samples: number[]): Stats | null {
  if (samples.length < 3) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  const total = samples.reduce((a, b) => a + b, 0);
  return {
    fps: (samples.length * 1000) / total,
    mean: total / samples.length,
    p95: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))],
    frames: samples.length,
  };
}

function StatLine({ stats, active, running }: { stats: Stats | null; active: boolean; running: boolean }) {
  const big = { fontSize: 'clamp(14px, 4vw, 18px)', fontVariantNumeric: 'tabular-nums' as const, whiteSpace: 'nowrap' as const };
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6, fontSize: 12 }}>
      <div>
        <div style={{ color: 'var(--muted)' }}>fps</div>
        <b style={big}>{stats ? stats.fps.toFixed(0) : '–'}</b>
      </div>
      <div>
        <div style={{ color: 'var(--muted)' }}>mean frame</div>
        <b style={big}>{stats ? `${stats.mean.toFixed(1)} ms` : '–'}</b>
      </div>
      <div>
        <div style={{ color: 'var(--muted)' }}>p95 frame</div>
        <b style={big}>{stats ? `${stats.p95.toFixed(1)} ms` : '–'}</b>
      </div>
      <div style={{ gridColumn: '1 / -1', color: 'var(--muted)' }}>
        {running ? (active ? 'Running now' : 'Waiting for its turn') : stats ? `${stats.frames} frames in its last turn` : 'Not run yet'}
      </div>
    </div>
  );
}

/** The RSC-D3 panel's engine: the D3 Canvas renderer only, whatever the page uses. */
const D3_CANVAS_ONLY = [d3CanvasBackend];

export default function StressRace() {
  const scheme = useDemoScheme();
  const [slider, setSlider] = useState(toSlider(DEFAULT_POINTS));
  const [count, setCount] = useState(DEFAULT_POINTS);
  const [mode, setMode] = useState<Mode>('highlight');
  const [running, setRunning] = useState(false);
  const [paused, setPaused] = useState(false);
  const [active, setActive] = useState<Lib>('d3');
  const [confirmedLarge, setConfirmedLarge] = useState(false);
  const [askLarge, setAskLarge] = useState(false);
  const [stats, setStats] = useState<Record<Lib, Stats | null>>({ d3: null, gl: null });
  const [note, setNote] = useState<string | null>(null);

  const clusters = useMemo(() => makeClusters(count), [count]);
  const root = useRef<HTMLDivElement>(null);
  const charts: Record<Lib, RefObject<ChartHandle | null>> = { d3: useRef<ChartHandle>(null), gl: useRef<ChartHandle>(null) };

  // Commit slider moves after a short pause, so dragging does not regenerate millions of points per step.
  const pending = toCount(slider);
  useEffect(() => {
    const t = setTimeout(() => setCount(pending), 250);
    return () => clearTimeout(t);
  }, [pending]);

  // Moving past the confirmation threshold stops the race until the user agrees.
  useEffect(() => {
    if (count > CONFIRM_ABOVE && !confirmedLarge && running) {
      setRunning(false);
      setAskLarge(true);
    }
  }, [count, confirmedLarge, running]);

  // Both panels rest on the full view with nothing highlighted.
  const rest = (lib: Lib) => {
    const c = charts[lib].current?.chart;
    c?.highlightSeries(null);
    c?.setZoom('x', null);
  };

  // Pause off screen (and in background tabs); resume when visible again.
  const visible = useRef(true);
  useEffect(() => {
    const io = new IntersectionObserver(([e]) => {
      visible.current = e.isIntersecting;
      setPaused(!e.isIntersecting || document.hidden);
    });
    io.observe(root.current!);
    const onVis = () => setPaused(document.hidden || !visible.current);
    document.addEventListener('visibilitychange', onVis);
    return () => {
      io.disconnect();
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  // The race loop: one requestAnimationFrame loop drives whichever panel has the turn.
  useEffect(() => {
    if (!running || paused) return;
    let raf = 0;
    let last = 0;
    let lib: Lib = 'd3';
    setActive(lib);
    let turnStart = performance.now();
    let samples: number[] = [];
    let lastPublish = 0;
    const t0 = performance.now();
    let target = -1;

    const step = (now: number) => {
      if (last) {
        const dt = now - last;
        samples.push(dt);
        if (dt > WATCHDOG_MS) {
          setNote(`A frame took ${Math.round(dt)} ms, so the race stopped to keep the page responsive. Try fewer points.`);
          const snap = summarize(samples);
          setStats((s) => ({ ...s, [lib]: snap }));
          setRunning(false);
          return;
        }
      }
      if (now - lastPublish > 500 && samples.length >= 3) {
        lastPublish = now;
        const snap = summarize(samples);
        const which = lib;
        setStats((s) => ({ ...s, [which]: snap }));
      }
      last = now;
      if (now - turnStart > TURN_MS) {
        const done = summarize(samples);
        const finished = lib;
        setStats((s) => ({ ...s, [finished]: done }));
        // Leave the finished panel in its resting state (this frame's work is not counted, see below).
        rest(lib);
        lib = lib === 'd3' ? 'gl' : 'd3';
        setActive(lib);
        samples = [];
        turnStart = now;
        target = -1;
        // The hand-over frame is not counted for either panel.
        last = 0;
      }
      // Both panels get the same calls; each chart animates its own highlight fade.
      const t = now - t0;
      const chart = charts[lib].current?.chart;
      if (mode === 'pan') chart?.setZoom('x', windowAt(t));
      else {
        const next = highlightAt(t);
        if (next !== target) {
          chart?.highlightSeries(next < 0 ? null : `c${next}`);
          target = next;
        }
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
      // Both panels start the next run on the full range, nothing highlighted.
      rest('d3');
      rest('gl');
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running, paused, mode]);

  const begin = () => {
    setNote(null);
    setStats({ d3: null, gl: null });
    setRunning(true);
  };
  const start = () => {
    if (count > CONFIRM_ABOVE && !confirmedLarge) {
      setAskLarge(true);
      return;
    }
    begin();
  };

  const panel = (lib: Lib, title: string, subtitle: string, body: ReactNode) => {
    const isActive = running && !paused && active === lib;
    return (
      <div
        style={{
          minWidth: 0,
          border: `1px solid ${isActive ? 'var(--accent)' : 'var(--border)'}`,
          borderRadius: 12,
          padding: 12,
          display: 'grid',
          gap: 10,
          background: 'var(--bg-elev)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', alignItems: 'baseline' }}>
          <b>{title}</b>
          <span style={{ fontSize: 12, color: 'var(--muted)' }}>{subtitle}</span>
        </div>
        <div style={{ opacity: running && !isActive ? 0.55 : 1, transition: 'opacity .2s' }}>{body}</div>
        <StatLine stats={stats[lib]} active={isActive} running={running && !paused} />
      </div>
    );
  };

  const n = clusters.reduce((a, c) => a + c.length / 2, 0);
  const series = useMemo(
    () =>
      clusters.map((positions, k) => ({ id: `c${k}`, label: `Cluster ${k + 1}`, positions, markerSize: markerSize(n), color: COLORS[k], opacity: opacity(n) })),
    [clusters, n],
  );
  const perCluster = Math.ceil(n / COLORS.length);
  const chart = (lib: Lib) => (
    <ScatterChart
      ref={charts[lib]}
      height={HEIGHT}
      colorScheme={scheme}
      hideLegend
      tooltip={false}
      xAxis={[{ min: 0, max: 100 }]}
      yAxis={[{ min: 0, max: 100 }]}
      series={series}
    />
  );
  return (
    <div ref={root} style={{ display: 'grid', gap: 12, minWidth: 0 }}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', flex: '1 1 240px', minWidth: 0, fontSize: 14 }}>
          <span>Points</span>
          <input
            type="range"
            min={0}
            max={1000}
            value={slider}
            onChange={(e) => setSlider(Number(e.target.value))}
            style={{ flex: 1, minWidth: 0 }}
            aria-valuetext={`${pending.toLocaleString('en-US')} points`}
          />
          <b style={{ minWidth: 76, textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{pending.toLocaleString('en-US')}</b>
        </label>
        <div role="group" aria-label="Workload" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button className="btn" data-primary={mode === 'highlight'} aria-pressed={mode === 'highlight'} onClick={() => setMode('highlight')}>
            Highlight sweep
          </button>
          <button className="btn" data-primary={mode === 'pan'} aria-pressed={mode === 'pan'} onClick={() => setMode('pan')}>
            Pan
          </button>
        </div>
        {running ? (
          <button className="btn" onClick={() => setRunning(false)}>
            Stop
          </button>
        ) : (
          <button className="btn" data-primary="true" onClick={start}>
            Start
          </button>
        )}
      </div>
      {askLarge && !running && (
        <div className="callout" data-kind="warning" style={{ margin: 0 }}>
          {count.toLocaleString('en-US')} points can take seconds per frame on phones and older laptops. The race stops itself if a single frame takes longer
          than {WATCHDOG_MS / 1000} s.{' '}
          <button
            className="btn"
            onClick={() => {
              setConfirmedLarge(true);
              setAskLarge(false);
              begin();
            }}
          >
            Run anyway
          </button>{' '}
          <button className="btn" onClick={() => setAskLarge(false)}>
            Cancel
          </button>
        </div>
      )}
      {note && <div style={{ fontSize: 13, color: 'var(--muted)' }}>{note}</div>}
      {running && paused && <div style={{ fontSize: 13, color: 'var(--muted)' }}>Paused while the race is off screen.</div>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))', gap: 12 }}>
        {panel(
          'd3',
          'RSC-D3',
          perCluster > MAX_D3_POINTS ? `D3 Canvas: CPU draws ${(MAX_D3_POINTS * COLORS.length).toLocaleString('en-US')} of them` : 'D3 Canvas: CPU draws every point',
          <ChartsEngineProvider backends={D3_CANVAS_ONLY}>{chart('d3')}</ChartsEngineProvider>,
        )}
        {panel('gl', 'RSC-GL', 'WebGPU / WebGL2: GPU draws every point', chart('gl'))}
      </div>
      <div aria-live="polite" className="sr-only" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>
        {!running && stats.d3 && stats.gl ? `RSC-D3 ${stats.d3.fps.toFixed(0)} fps, RSC-GL ${stats.gl.fps.toFixed(0)} fps` : ''}
      </div>
    </div>
  );
}
