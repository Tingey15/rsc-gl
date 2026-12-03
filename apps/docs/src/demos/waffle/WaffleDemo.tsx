import { useMemo, useState } from 'react';
import { WaffleChart, type WaffleLayout, type WaffleOrigin } from '@rsc-gl/react';
import { rng } from '../data';
import { useDemoScheme } from '../util';

const SOURCES = ['Search', 'Social', 'Direct', 'Email', 'Referral'];
const LAYOUTS: { id: WaffleLayout; label: string }[] = [
  { id: 'grid', label: 'Grid' },
  { id: 'multiples', label: 'Per category' },
  { id: 'bars', label: 'Bars' },
  { id: 'arc', label: 'Half arc' },
  { id: 'circle', label: 'Circle' },
  { id: 'clusters', label: 'Clusters' },
];

/** Shares of 100 (to one decimal), so each cell is 1%. */
function shares(seed: number) {
  const r = rng(seed);
  const raw = SOURCES.map((_, i) => 6 + r() * (40 - i * 6));
  const sum = raw.reduce((a, v) => a + v, 0);
  return SOURCES.map((label, i) => ({ label, value: Math.round((raw[i] / sum) * 1000) / 10 }));
}

const row = { display: 'flex', alignItems: 'center', gap: 6 } as const;

export default function WaffleDemo() {
  const scheme = useDemoScheme();
  const [seed, setSeed] = useState(3);
  const [layout, setLayout] = useState<WaffleLayout>('grid');
  const [shape, setShape] = useState<'auto' | 'rounded' | 'square' | 'circle'>('auto');
  const [fill, setFill] = useState<'row' | 'column'>('row');
  const [origin, setOrigin] = useState<WaffleOrigin>('top-left');
  const [arcFill, setArcFill] = useState<'wedge' | 'rows'>('wedge');
  const [snake, setSnake] = useState(false);
  const [horizontal, setHorizontal] = useState(false);
  const [partial, setPartial] = useState(false);
  const [sort, setSort] = useState<'none' | 'desc'>('desc');
  const data = useMemo(() => shares(seed), [seed]);
  // Each layout shows only the options that change it.
  const gridLike = layout === 'grid' || layout === 'multiples';
  const round = layout === 'arc' || layout === 'circle';
  return (
    <div>
      <div style={{ display: 'flex', gap: 10, marginBottom: 10, flexWrap: 'wrap', alignItems: 'center', fontSize: 13 }}>
        <div className="seg seg-wrap" role="group" aria-label="Layout">
          {LAYOUTS.map((l) => (
            <button key={l.id} aria-pressed={layout === l.id} onClick={() => setLayout(l.id)}>
              {l.label}
            </button>
          ))}
        </div>
        <button className="btn" data-primary onClick={() => setSeed((s) => s + 1)}>
          New data
        </button>
        <label style={row}>
          Cells
          <select className="btn" value={shape} onChange={(e) => setShape(e.target.value as typeof shape)} aria-label="Cells">
            <option value="auto">Default</option>
            <option value="rounded">Rounded</option>
            <option value="square">Square</option>
            <option value="circle">Circle</option>
          </select>
        </label>
        {gridLike && (
          <>
            <label style={row}>
              Fill
              <select className="btn" value={fill} onChange={(e) => setFill(e.target.value as typeof fill)} aria-label="Fill">
                <option value="row">Along rows</option>
                <option value="column">Down columns</option>
              </select>
            </label>
            <label style={row}>
              From
              <select className="btn" value={origin} onChange={(e) => setOrigin(e.target.value as WaffleOrigin)} aria-label="From">
                <option value="top-left">Top left</option>
                <option value="top-right">Top right</option>
                <option value="bottom-left">Bottom left</option>
                <option value="bottom-right">Bottom right</option>
              </select>
            </label>
            <label style={row}>
              <input type="checkbox" checked={snake} onChange={(e) => setSnake(e.target.checked)} /> Snake
            </label>
          </>
        )}
        {round && (
          <label style={row}>
            Fill
            <select className="btn" value={arcFill} onChange={(e) => setArcFill(e.target.value as typeof arcFill)} aria-label="Fill">
              <option value="wedge">Slices</option>
              <option value="rows">{layout === 'arc' ? 'Row by row' : 'From the bottom'}</option>
            </select>
          </label>
        )}
        {layout === 'bars' && (
          <label style={row}>
            <input type="checkbox" checked={horizontal} onChange={(e) => setHorizontal(e.target.checked)} /> Horizontal
          </label>
        )}
        {!round && (
          <label style={row}>
            <input type="checkbox" checked={partial} onChange={(e) => setPartial(e.target.checked)} /> Partial cells
          </label>
        )}
        <label style={row}>
          <input type="checkbox" checked={sort === 'desc'} onChange={(e) => setSort(e.target.checked ? 'desc' : 'none')} /> Largest first
        </label>
      </div>
      <WaffleChart
        height={360}
        colorScheme={scheme}
        title="Traffic by source"
        animation={{ duration: 900 }}
        series={[
          {
            data,
            label: 'Share of visits',
            // Rounded shares can add up to 99.9 or 100.1: measure them against 100.
            total: 100,
            layout,
            orientation: horizontal ? 'horizontal' : 'vertical',
            cellShape: shape === 'auto' ? undefined : shape,
            fillDirection: fill,
            origin,
            snake,
            arcFill,
            partialCells: partial,
            sort,
            valueFormatter: (v) => (v === null ? '' : `${v}%`),
          },
        ]}
      />
    </div>
  );
}
