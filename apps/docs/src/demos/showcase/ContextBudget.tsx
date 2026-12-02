import { useEffect, useMemo, useRef, useState } from 'react';
import { ScatterChart, type ChartHandle } from '@rsc-gl/react';
import { rng } from '../data';
import { useDemoScheme } from '../util';
import { Note, Readouts, Toolbar, int, isPhone, ms, useGpuDevices } from './shared';

const CHARTS = 64;
/** Typical WebGL context cap per page in Chromium-based browsers. */
const CONTEXT_CAP = 16;
/** Rough SVG cost of a chart's frame: axis lines, ticks, tick labels, gridlines, wrappers. */
const SVG_FRAME_NODES = 30;

function Tile({ index, points, scheme, onPainted }: { index: number; points: number; scheme: 'light' | 'dark'; onPainted: (i: number) => void }) {
  const ref = useRef<ChartHandle>(null);
  const positions = useMemo(() => clusters(points, index + 1), [points, index]);
  useEffect(() => {
    const c = ref.current?.chart;
    if (!c) return;
    const off = c.on('render', () => {
      off();
      onPainted(index);
    });
    return off;
  }, [index, onPainted]);
  return (
    <div style={{ border: '1px solid var(--border)', borderRadius: 6, minWidth: 0 }}>
      <ScatterChart
        ref={ref}
        height={64}
        colorScheme={scheme}
        hideLegend
        skipAnimation
        tooltip={false}
        disableKeyboardNavigation
        margin={{ top: 3, right: 3, bottom: 3, left: 3 }}
        grid={{}}
        xAxis={[{ position: 'none', disableLine: true }]}
        yAxis={[{ position: 'none', disableLine: true }]}
        series={[
          { positions, markerSize: 2, opacity: Math.min(0.85, 400 / points), color: `hsl(${(index * 37) % 360}, 65%, ${scheme === 'dark' ? 65 : 45}%)` },
        ]}
      />
    </div>
  );
}

/** Mounts 64 charts at once and measures what they cost. */
export default function ContextBudget() {
  const scheme = useDemoScheme();
  const phone = useMemo(isPhone, []);
  const choices = phone ? [200, 1_000] : [200, 1_000, 5_000];
  const [points, setPoints] = useState(phone ? 200 : 1_000);
  const [mounted, setMounted] = useState(false);
  const [run, setRun] = useState(0);
  const [paintMs, setPaintMs] = useState<number | null>(null);
  const [dom, setDom] = useState<{ nodes: number; canvases: number } | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  const t0 = useRef(0);
  const painted = useRef(new Set<number>());
  const devices = useGpuDevices();

  const mount = (n: number) => {
    painted.current = new Set();
    setPaintMs(null);
    setDom(null);
    setPoints(n);
    setRun((r) => r + 1);
    t0.current = performance.now();
    setMounted(true);
  };

  const onPainted = useMemo(
    () => (i: number) => {
      painted.current.add(i);
      if (painted.current.size === CHARTS) {
        setPaintMs(performance.now() - t0.current);
        const el = grid.current;
        if (el) setDom({ nodes: el.querySelectorAll('*').length, canvases: el.querySelectorAll('canvas').length });
      }
    },
    [run],
  );

  const svgNodes = CHARTS * points + CHARTS * SVG_FRAME_NODES;
  return (
    <div>
      <Toolbar>
        {choices.map((n) => (
          <button key={n} className="btn" data-primary={mounted && points === n} onClick={() => mount(n)}>
            Mount 64 × {int(n)} points
          </button>
        ))}
        <button className="btn" disabled={!mounted} onClick={() => (setMounted(false), setPaintMs(null), setDom(null))}>
          Unmount
        </button>
      </Toolbar>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12, margin: '10px 0' }}>
        <Panel title="One context per chart">
          A GPU library that gives every chart its own WebGL context asks for {CHARTS} contexts here. Chromium-based browsers keep at most {CONTEXT_CAP} live
          contexts per page and drop the oldest when a new one is created, so {CHARTS - CONTEXT_CAP} of these charts would go blank or have to be rebuilt as you
          scroll.
        </Panel>
        <Panel title="SVG">
          One element per mark: {CHARTS} charts × {int(points)} points = <b>{int(CHARTS * points)}</b> nodes, plus about {SVG_FRAME_NODES} per chart for axes
          and gridlines: <b>{int(svgNodes)}</b> DOM nodes to create, style and lay out.
        </Panel>
        <Panel title={`RSC-GL (measured${devices.backend !== '–' ? `, ${devices.backend}` : ''})`}>
          {dom ? (
            <>
              <b>{int(dom.nodes)}</b> DOM nodes and {dom.canvases} canvases for all {CHARTS} charts,{' '}
              {devices.vector ? (
                <>drawn with {devices.backend} and no GPU device.</>
              ) : (
                <>
                  on <b>{devices.count}</b> GPU device ({devices.backend}).
                </>
              )}{' '}
              {devices.backend === 'D3 SVG' ? 'With D3 SVG every point is an element, so the node count grows with the data.' : 'The node count does not change with the number of points.'}
            </>
          ) : (
            'Mount the charts to measure.'
          )}
        </Panel>
      </div>
      <Readouts
        items={[
          { label: 'Charts', value: mounted ? CHARTS : 0 },
          { label: 'Points in total', value: mounted ? int(CHARTS * points) : '–' },
          { label: 'Mount → all painted', value: ms(paintMs, 0), title: 'From the click until every chart has drawn its first frame' },
          { label: 'DOM nodes (measured)', value: dom ? int(dom.nodes) : '–' },
          { label: 'SVG estimate', value: int(svgNodes), title: `${CHARTS} × ${points} marks + ${CHARTS} × ${SVG_FRAME_NODES} frame nodes` },
          { label: 'GPU devices', value: devices.count ? `${devices.count} (${devices.backend})` : devices.vector ? `0 (${devices.backend})` : '–' },
        ]}
      />
      {mounted ? (
        <div ref={grid} key={run} style={{ display: 'grid', gridTemplateColumns: `repeat(auto-fill, minmax(${phone ? 64 : 84}px, 1fr))`, gap: 4 }}>
          {Array.from({ length: CHARTS }, (_, i) => (
            <Tile key={i} index={i} points={points} scheme={scheme} onPainted={onPainted} />
          ))}
        </div>
      ) : (
        <Note>Nothing mounted. Pick a size above.</Note>
      )}
    </div>
  );
}

/** A few Gaussian clusters per chart, different for every seed. */
function clusters(n: number, seed: number): Float32Array {
  const r = rng(seed * 7919);
  const centers = Array.from({ length: 3 }, () => [r() * 10, r() * 10, 0.4 + r() * 1.6]);
  const out = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const [cx, cy, s] = centers[i % 3];
    out[i * 2] = cx + (r() + r() + r() - 1.5) * s;
    out[i * 2 + 1] = cy + (r() + r() + r() - 1.5) * s;
  }
  return out;
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div style={{ border: '1px solid var(--border)', borderRadius: 8, padding: '10px 12px', fontSize: 13, lineHeight: 1.5, background: 'var(--bg-soft)' }}>
      <div style={{ fontWeight: 700, marginBottom: 4 }}>{title}</div>
      {children}
    </div>
  );
}
