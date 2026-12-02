import { useState } from 'react';
import { Morph } from './Morph';
import { HEIGHT, PAIRS } from './pairs';
import { useDemoScheme } from '../util';

/** Pick a chart, then morph it from 2D into 3D and back. */
export default function TwoToThreeDemo() {
  const scheme = useDemoScheme();
  const [id, setId] = useState(PAIRS[0].id);
  const pair = PAIRS.find((p) => p.id === id) ?? PAIRS[0];
  const [options, setOptions] = useState<Record<string, number>>({});
  const option = pair.option ? (options[pair.id] ?? pair.option.initial) : undefined;
  const match = typeof pair.match === 'function' ? pair.match(option) : pair.match;
  return (
    <div>
      <div role="group" aria-label="Chart type" style={{ display: 'flex', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
        {PAIRS.map((p) => (
          <button key={p.id} className="btn" data-primary={p.id === id} aria-pressed={p.id === id} onClick={() => setId(p.id)}>
            {p.label}
          </button>
        ))}
      </div>
      <p style={{ margin: '0 0 10px', fontSize: 14, opacity: 0.8 }}>{pair.note}</p>
      {pair.option && (
        <div role="group" aria-label={pair.option.label} style={{ display: 'flex', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
          {pair.option.values.map((v) => (
            <button key={v} className="btn" data-primary={v === option} aria-pressed={v === option} onClick={() => setOptions((o) => ({ ...o, [pair.id]: v }))}>
              {v} × {v} {pair.option!.label}
            </button>
          ))}
        </div>
      )}
      {/* Keyed by chart type and setting: a change starts again in 2D. */}
      <Morph
        key={`${pair.id}|${option ?? ''}`}
        height={HEIGHT}
        chart2d={pair.chart2d(scheme, option)}
        chart3d={(camera, rect) => pair.chart3d(scheme, camera, rect, option)}
        pose={pair.pose}
        match={match}
        flatPose={pair.flatPose}
      />
    </div>
  );
}
