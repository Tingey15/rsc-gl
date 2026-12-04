import { useEffect, useMemo, useRef, useState } from 'react';
import { RenderEngine, binPoints2D, createBinningWorker, getInterpolator, type BinGrid2D, type BinningWorker } from '@rsc-gl/core';
import type { GpuDevice } from '@rsc-gl/gpu';
import { ScatterChart, type ChartHandle } from '@rsc-gl/react';
import { bigPositions } from '../data';
import { useDemoScheme } from '../util';
import { Note, Readouts, Rolling, Toolbar, int, isPhone, ms, useFrameStats, useInView } from './shared';

const LEVELS = 8;
type Plot = { x: number; y: number; width: number; height: number };
/** Viewport: center in data units and data units per CSS pixel (same on both axes). */
type View = { cx: number; cy: number; k: number };

interface Frame {
  levels: Float32Array[];
  grid: BinGrid2D;
  cells: number;
}

export default function DensityMap() {
  const scheme = useDemoScheme();
  const phone = useMemo(isPhone, []);
  const count = phone ? 500_000 : 2_000_000;
  const cellPx = phone ? 6 : 5;
  const wrap = useRef<HTMLDivElement>(null);
  const chart = useRef<ChartHandle>(null);
  const inView = useInView(wrap);
  const [positions, setPositions] = useState<Float32Array | null>(null);
  const [plot, setPlot] = useState<Plot | null>(null);
  const [mode, setMode] = useState<'gpu' | 'worker' | null>(null);
  const [hasCompute, setHasCompute] = useState(false);
  const [frame, setFrame] = useState<Frame | null>(null);
  const [binMs, setBinMs] = useState<number | null>(null);
  const [rate, setRate] = useState<number | null>(null);
  const [flying, setFlying] = useState(false);
  const device = useRef<GpuDevice | null>(null);
  const worker = useRef<BinningWorker | null>(null);
  const view = useRef<View | null>(null);
  const full = useRef<View | null>(null);
  const busy = useRef(false);
  const dirty = useRef(false);
  const binTimes = useRef(new Rolling(30));
  const binsDone = useRef(0);

  // Points are generated the first time the demo is on screen.
  useEffect(() => {
    if (!inView || positions) return;
    // A short delay lets the "Generating…" placeholder paint first.
    const id = setTimeout(() => setPositions(bigPositions(count)), 30);
    return () => clearTimeout(id);
  }, [inView, positions, count]);

  useEffect(() => {
    if (!positions) return;
    worker.current = createBinningWorker({ positions });
    return () => worker.current?.terminate();
  }, [positions]);

  // Plot rectangle from the chart's layout, so cells map 1:1 to pixels. The engine chart can be
  // recreated (backend switch, strict mode), so follow whichever instance is current.
  const watched = useRef<{ chart: object; off: () => void } | null>(null);
  useEffect(() => {
    const c = chart.current?.chart;
    if (!c || watched.current?.chart === c) return;
    watched.current?.off();
    const read = () => {
      const p = c.layoutContext?.plot;
      if (p)
        setPlot((old) =>
          old && old.x === p.x && old.y === p.y && old.width === p.width && old.height === p.height
            ? old
            : { x: p.x, y: p.y, width: p.width, height: p.height },
        );
    };
    watched.current = { chart: c, off: c.on('layout', read) };
    read();
  });
  useEffect(() => () => watched.current?.off(), []);

  const onBackend = async () => {
    const engine = RenderEngine.all().find((e) => e.gpu && e.size > 0);
    const d = engine ? await engine.getDevice() : null;
    device.current = d;
    setHasCompute(!!d?.compute);
    setMode((m) => m ?? (d?.compute ? 'gpu' : 'worker'));
  };

  const gridFor = (v: View, p: Plot): BinGrid2D => {
    const nx = Math.max(1, Math.floor(p.width / cellPx));
    const ny = Math.max(1, Math.floor(p.height / cellPx));
    const x0 = v.cx - (v.k * p.width) / 2;
    const y0 = v.cy - (v.k * p.height) / 2;
    return { x0, y0, x1: x0 + nx * cellPx * v.k, y1: y0 + ny * cellPx * v.k, nx, ny };
  };

  /** Bins the current view; while a job runs, later requests collapse into one. */
  const live = useRef({ positions, plot, mode });
  live.current = { positions, plot, mode };
  const pump = async () => {
    const { positions, plot, mode } = live.current;
    if (busy.current || !dirty.current || !positions || !plot || !mode || !view.current) return;
    dirty.current = false;
    busy.current = true;
    const g = gridFor(view.current, plot);
    const t0 = performance.now();
    try {
      // The library bins on the GPU (WebGPU compute) or in a worker; both give the same counts.
      const res = mode === 'gpu' && device.current?.compute ? await binPoints2D(device.current, { positions }, g, { mode: 'gpu' }) : await worker.current?.bin(g);
      if (!res) return;
      const bins = res.counts;
      binTimes.current.push(performance.now() - t0);
      binsDone.current++;
      setFrame(toLevels(bins, g));
      setBinMs(binTimes.current.median);
    } catch (err) {
      // A lost device or a terminated worker: keep the last frame; the next view change tries again.
      if (!worker.current || !(err instanceof Error && err.message.includes('terminated'))) console.warn('Density map binning failed', err);
    } finally {
      busy.current = false;
    }
    pump();
  };
  const request = () => {
    dirty.current = true;
    pump();
  };

  // Fit the whole data set once both the data and the plot size are known.
  useEffect(() => {
    if (!positions || !plot) return;
    if (!full.current) {
      let x0 = Infinity,
        x1 = -Infinity,
        y0 = Infinity,
        y1 = -Infinity;
      for (let i = 0; i < positions.length; i += 2) {
        const x = positions[i],
          y = positions[i + 1];
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
      full.current = { cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, k: 1.04 * Math.max((x1 - x0) / plot.width, (y1 - y0) / plot.height) };
      view.current = { ...full.current };
    }
    request();
  }, [positions, plot, mode]);

  /* ---------------------------------------------------------------- pan, wheel zoom, pinch */

  const zoomAt = (factor: number, px: number, py: number) => {
    const v = view.current;
    const p = live.current.plot;
    if (!v || !p || !full.current) return;
    const k = Math.min(full.current.k * 2, Math.max(full.current.k / 400, v.k * factor));
    const dx = px - p.x - p.width / 2;
    const dy = py - p.y - p.height / 2;
    const ax = v.cx + dx * v.k;
    const ay = v.cy - dy * v.k;
    view.current = { cx: ax - dx * k, cy: ay + dy * k, k };
    request();
  };

  // The wheel zooms only once the map is engaged (pressed, until the pointer leaves) or with
  // Ctrl / ⌘ (which is also what a trackpad pinch sends), so scrolling the page past it still scrolls.
  const engaged = useRef(false);
  const [wheelHint, setWheelHint] = useState(false);
  const zoomRef = useRef(zoomAt);
  zoomRef.current = zoomAt;
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    let hintTimer = 0;
    const onWheel = (e: WheelEvent) => {
      if (!view.current) return;
      if (!engaged.current && !e.ctrlKey && !e.metaKey) {
        setWheelHint(true);
        clearTimeout(hintTimer);
        hintTimer = window.setTimeout(() => setWheelHint(false), 1200);
        return;
      }
      e.preventDefault();
      setFlying(false);
      setWheelHint(false);
      const r = el.getBoundingClientRect();
      zoomRef.current(Math.exp(e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top);
    };
    const onLeave = () => (engaged.current = false);
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('pointerleave', onLeave);
    return () => {
      clearTimeout(hintTimer);
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('pointerleave', onLeave);
    };
  }, []);

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const onPointerDown = (e: React.PointerEvent) => {
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    engaged.current = true;
    setFlying(false);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const ps = pointers.current;
    const prev = ps.get(e.pointerId);
    const v = view.current;
    if (!prev || !v) return;
    if (ps.size === 1) {
      view.current = { ...v, cx: v.cx - (e.clientX - prev.x) * v.k, cy: v.cy + (e.clientY - prev.y) * v.k };
      request();
    } else if (ps.size === 2) {
      const other = [...ps.entries()].find(([id]) => id !== e.pointerId)![1];
      const d0 = Math.hypot(prev.x - other.x, prev.y - other.y);
      const d1 = Math.hypot(e.clientX - other.x, e.clientY - other.y);
      const r = wrap.current!.getBoundingClientRect();
      if (d0 > 0 && d1 > 0) zoomAt(d0 / d1, (e.clientX + other.x) / 2 - r.left, (e.clientY + other.y) / 2 - r.top);
    }
    ps.set(e.pointerId, { x: e.clientX, y: e.clientY });
  };
  const onPointerUp = (e: React.PointerEvent) => pointers.current.delete(e.pointerId);

  /* ---------------------------------------------------------------- automatic fly-through (Start / Stop) */

  useEffect(() => {
    if (!flying || !inView || !full.current) return;
    const f = full.current;
    let raf = 0;
    const t0 = performance.now();
    const start = binsDone.current;
    const tick = (now: number) => {
      const t = (now - t0) / 1000;
      const zoom = 0.5 + 0.5 * Math.cos(t * 0.6);
      view.current = { cx: f.cx + 26 * Math.cos(t * 0.35) * (1 - zoom), cy: f.cy + 26 * Math.sin(t * 0.35) * (1 - zoom), k: f.k * (0.06 + 0.94 * zoom) };
      request();
      if (t > 1) setRate(((binsDone.current - start) / t) | 0);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [flying, inView]);
  const frames = useFrameStats(flying && inView);

  const reset = () => {
    setFlying(false);
    if (full.current) view.current = { ...full.current };
    request();
  };

  const colors = useMemo(() => {
    const interp = getInterpolator(scheme === 'dark' ? 'viridis' : 'blues')!;
    return Array.from({ length: LEVELS }, (_, i) => interp(scheme === 'dark' ? 0.12 + (0.88 * i) / (LEVELS - 1) : 0.28 + (0.72 * i) / (LEVELS - 1)));
  }, [scheme]);

  const g = frame?.grid;
  return (
    <div>
      <Toolbar>
        <button className="btn" data-primary={flying} disabled={!frame} onClick={() => setFlying((f) => !f)}>
          {flying ? 'Stop fly-through' : 'Start fly-through'}
        </button>
        <button className="btn" disabled={!frame} onClick={reset}>
          Reset view
        </button>
        <span className="seg" role="group" aria-label="Binning">
          <button
            aria-pressed={mode === 'gpu'}
            disabled={!hasCompute}
            onClick={() => (setMode('gpu'), binTimes.current.clear())}
            title={hasCompute ? '' : 'Needs WebGPU (compute shaders)'}
          >
            GPU compute
          </button>
          <button aria-pressed={mode === 'worker'} onClick={() => (setMode('worker'), binTimes.current.clear())}>
            Web Worker
          </button>
        </span>
      </Toolbar>
      <Readouts
        items={[
          { label: 'Points', value: int(count), title: phone ? 'Capped at 500,000 on phones' : undefined },
          { label: 'Cells drawn', value: frame ? int(frame.cells) : '–', title: g ? `${g.nx} × ${g.ny} grid, ${cellPx} px cells` : undefined },
          {
            label: mode === 'gpu' ? 'Bin (WebGPU compute)' : 'Bin (Web Worker)',
            value: ms(binMs),
            title:
              mode === 'gpu'
                ? 'Median of the last 30 re-bins, including the upload of all points and the readback'
                : 'Median of the last 30 re-bins, including the message round trip',
          },
          { label: 'Re-bins / s', value: flying ? int(rate) : '–' },
          { label: 'Page fps', value: frames && flying ? `${frames.fps.toFixed(0)} fps` : '–' },
          { label: 'Frame p95', value: frames && flying ? ms(frames.p95) : '–' },
        ]}
      />
      <div
        ref={wrap}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={reset}
        style={{ position: 'relative', touchAction: 'none', cursor: 'grab', userSelect: 'none' }}
      >
        {wheelHint && (
          <div className="map-hint" aria-hidden>
            Click the map first, or hold Ctrl / ⌘, to zoom with the wheel
          </div>
        )}
        {positions ? (
          <ScatterChart
            ref={chart}
            height={phone ? 320 : 420}
            colorScheme={scheme}
            hideLegend
            skipAnimation
            tooltip={false}
            disableKeyboardNavigation
            onBackend={onBackend}
            margin={{ top: 8, right: 12, bottom: 8, left: 8 }}
            xAxis={[{ min: g?.x0 ?? -60, max: g?.x1 ?? 60, domainLimit: 'strict', maxTicks: phone ? 4 : 8 }]}
            yAxis={[{ min: g?.y0 ?? -60, max: g?.y1 ?? 60, domainLimit: 'strict', maxTicks: 6 }]}
            series={(frame?.levels ?? []).flatMap((p, i) =>
              p.length ? [{ id: `level-${i}`, positions: p, markerSize: cellPx + 1, shape: 'square' as const, color: colors[i], opacity: 1 }] : [],
            )}
          />
        ) : (
          <div style={{ height: phone ? 320 : 420, display: 'grid', placeItems: 'center', color: 'var(--muted)', fontSize: 13 }}>
            Generating {int(count)} points…
          </div>
        )}
      </div>
      <Note>
        Drag to pan, pinch or click then scroll to zoom (or Ctrl / ⌘ + scroll), double-click to reset. Every view change re-bins all points into a fresh grid at
        screen resolution.
      </Note>
    </div>
  );
}

/** Splits non-empty cells into equal-count color classes (quantiles) as interleaved cell-center positions. */
function toLevels(bins: Uint32Array, g: BinGrid2D): Frame {
  const nonEmpty = bins.filter((c) => c > 0).sort();
  const breaks = Array.from({ length: LEVELS - 1 }, (_, i) => nonEmpty[Math.floor(((i + 1) * nonEmpty.length) / LEVELS)] ?? Infinity);
  const level = (c: number) => {
    let l = 0;
    while (l < LEVELS - 1 && c >= breaks[l]) l++;
    return l;
  };
  const counts = new Array<number>(LEVELS).fill(0);
  let cells = 0;
  for (let i = 0; i < bins.length; i++) if (bins[i]) (counts[level(bins[i])]++, cells++);
  const levels = counts.map((n) => new Float32Array(n * 2));
  const fill = new Array<number>(LEVELS).fill(0);
  const w = (g.x1 - g.x0) / g.nx;
  const h = (g.y1 - g.y0) / g.ny;
  for (let cy = 0; cy < g.ny; cy++) {
    for (let cx = 0; cx < g.nx; cx++) {
      const c = bins[cy * g.nx + cx];
      if (!c) continue;
      const l = level(c);
      const o = fill[l]++ * 2;
      levels[l][o] = g.x0 + (cx + 0.5) * w;
      levels[l][o + 1] = g.y0 + (cy + 0.5) * h;
    }
  }
  return { levels, grid: g, cells };
}
