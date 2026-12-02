// Stress race: the same point cloud animated by D3 on Canvas 2D and by RSC-GL, taking turns, with measured frame times.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import * as d3 from 'd3';
import { ScatterChart, type ChartHandle } from '@rsc-gl/react';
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
const COLORS = ['#4f6bed', '#22a884', '#e06d3c', '#d9a400', '#a656d6', '#2fa3c7', '#d9475b', '#7a8b99'];
/** Visible part of the x domain while panning. */
const WINDOW = 40;
/** Highlight sweep: a cluster is highlighted for HOLD_MS of every CYCLE_MS, like a pointer moving along a legend. */
const CYCLE_MS = 500;
const HOLD_MS = 300;
/** The chart's hover fade (duration, easing, faded opacity); the D3 panel animates the same fade. */
const FADE_MS = 180;
const FADED = 0.2;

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
const cubicOut = (t: number) => 1 - Math.pow(1 - t, 3);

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

/** What the D3 panel shows: x window, highlighted cluster and fade amount (0 = none faded, 1 = fully faded). */
interface View {
  domain: [number, number];
  series: number;
  fade: number;
}

/** D3 on Canvas 2D, written the way the D3 canvas examples do it: scales map every point, every redraw. */
function useD3Canvas(canvas: RefObject<HTMLCanvasElement | null>, clusters: Float32Array[], scheme: 'light' | 'dark') {
  return useCallback(
    ({ domain, series, fade }: View) => {
      const el = canvas.current;
      if (!el) return;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const width = el.clientWidth;
      if (el.width !== Math.round(width * dpr)) {
        el.width = Math.round(width * dpr);
        el.height = Math.round(HEIGHT * dpr);
      }
      const ctx = el.getContext('2d')!;
      const m = { top: 8, right: 8, bottom: 22, left: 30 };
      const x = d3
        .scaleLinear()
        .domain(domain)
        .range([m.left, width - m.right]);
      const y = d3
        .scaleLinear()
        .domain([0, 100])
        .range([HEIGHT - m.bottom, m.top]);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, HEIGHT);
      // Axes.
      ctx.globalAlpha = 1;
      ctx.fillStyle = scheme === 'dark' ? '#9ea2ad' : '#5d606b';
      ctx.font = '10px system-ui, sans-serif';
      ctx.textAlign = 'center';
      for (const t of x.ticks(5)) ctx.fillText(String(t), x(t), HEIGHT - 6);
      ctx.textAlign = 'right';
      for (const t of y.ticks(4)) ctx.fillText(String(t), m.left - 4, y(t) + 3);
      // Points.
      ctx.save();
      ctx.beginPath();
      ctx.rect(m.left, m.top, width - m.left - m.right, HEIGHT - m.top - m.bottom);
      ctx.clip();
      const n = clusters.reduce((a, c) => a + c.length / 2, 0);
      const s = markerSize(n);
      const alpha = opacity(n);
      const [x0, x1] = domain;
      clusters.forEach((pos, k) => {
        ctx.fillStyle = COLORS[k];
        ctx.globalAlpha = series >= 0 && k !== series ? alpha * (1 - fade * (1 - FADED)) : alpha;
        for (let i = 0; i < pos.length; i += 2) {
          const vx = pos[i];
          if (vx < x0 || vx > x1) continue;
          ctx.fillRect(x(vx) - s / 2, y(pos[i + 1]) - s / 2, s, s);
        }
      });
      ctx.restore();
    },
    [canvas, clusters, scheme],
  );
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

const FULL: View = { domain: [0, 100], series: -1, fade: 0 };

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
  const canvas = useRef<HTMLCanvasElement>(null);
  const gl = useRef<ChartHandle>(null);
  const drawD3 = useD3Canvas(canvas, clusters, scheme);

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

  // Static frames while idle: the full view, nothing highlighted, in both panels.
  useEffect(() => {
    if (running) return;
    drawD3(FULL);
    const c = gl.current?.chart;
    c?.setZoom('x', null);
    c?.highlightSeries(null);
    // Canvas 2D does not redraw itself: repaint the idle frame when the panel changes size.
    const el = canvas.current;
    if (!el) return;
    const ro = new ResizeObserver(() => drawD3(FULL));
    ro.observe(el);
    return () => ro.disconnect();
  }, [drawD3, running]);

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
    // Highlight state, mirrored from the chart engine so the D3 panel fades the same way.
    let target = -1;
    let shown = -1;
    let fadeFrom = 0;
    let fadeTo = 0;
    let fadeStart = 0;
    let drawn = '';
    const fadeAt = (now: number) => fadeFrom + (fadeTo - fadeFrom) * cubicOut(Math.min(1, (now - fadeStart) / FADE_MS));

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
        if (lib === 'd3') drawD3(FULL);
        else {
          gl.current?.chart?.highlightSeries(null);
          if (mode === 'pan') gl.current?.chart?.setZoom('x', null);
        }
        lib = lib === 'd3' ? 'gl' : 'd3';
        setActive(lib);
        samples = [];
        turnStart = now;
        target = -1;
        fadeFrom = fadeTo = 0;
        // The hand-over frame is not counted for either panel.
        last = 0;
      }
      const t = now - t0;
      if (mode === 'pan') {
        if (lib === 'd3') drawD3({ domain: windowAt(t), series: -1, fade: 0 });
        else gl.current?.chart?.setZoom('x', windowAt(t));
      } else {
        const next = highlightAt(t);
        if (next !== target) {
          if (lib === 'gl') gl.current?.chart?.highlightSeries(next < 0 ? null : `c${next}`);
          // Same rule as the engine: fade in when a highlight starts, out when it ends.
          if (target < 0 !== next < 0) {
            fadeFrom = fadeAt(now);
            fadeTo = next < 0 ? 0 : 1;
            fadeStart = now;
          }
          if (next >= 0) shown = next;
          target = next;
        }
        if (lib === 'd3') {
          const view = { domain: [0, 100] as [number, number], series: shown, fade: fadeAt(now) };
          // Canvas 2D keeps its pixels: redraw only when something visible changed.
          const key = `${view.series}:${view.fade.toFixed(4)}`;
          if (key !== drawn) {
            drawD3(view);
            drawn = key;
          }
        }
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(raf);
      gl.current?.chart?.highlightSeries(null);
      // A pan run leaves the GPU chart zoomed; both panels start the next run on the full range.
      gl.current?.chart?.setZoom('x', null);
    };
  }, [running, paused, drawD3, mode]);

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
        {panel('d3', 'D3 + Canvas 2D', 'CPU draws every point', <canvas ref={canvas} style={{ width: '100%', height: HEIGHT, display: 'block' }} />)}
        {panel(
          'gl',
          'RSC-GL',
          'GPU draws every point',
          <ScatterChart
            ref={gl}
            height={HEIGHT}
            colorScheme={scheme}
            hideLegend
            tooltip={false}
            xAxis={[{ min: 0, max: 100 }]}
            yAxis={[{ min: 0, max: 100 }]}
            series={series}
          />,
        )}
      </div>
      <div aria-live="polite" className="sr-only" style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clip: 'rect(0 0 0 0)' }}>
        {!running && stats.d3 && stats.gl ? `D3 ${stats.d3.fps.toFixed(0)} fps, RSC-GL ${stats.gl.fps.toFixed(0)} fps` : ''}
      </div>
    </div>
  );
}
