// The same interactive bar chart written with D3 and with RSC-GL, rendered live next to its source.
import { useEffect, useRef, type ReactNode } from 'react';
import { CodeBlock } from '../../components/highlight';
import { d3BarChart, type Datum } from './D3BarExample';
import { GlBarChart } from './GlBarExample';
import d3Src from './D3BarExample.ts?raw';
import glSrc from './GlBarExample.tsx?raw';

const DATA: Datum[] = [
  { month: 'Jan', value: 4200 },
  { month: 'Feb', value: 5100 },
  { month: 'Mar', value: 4800 },
  { month: 'Apr', value: 6300 },
  { month: 'May', value: 7100 },
  { month: 'Jun', value: 6600 },
];

/** Docs-only lines (theme hook) are not part of the example. */
const glCode = glSrc
  .replace(/import \{ useDemoScheme \} from '[^']+';\r?\n/, '')
  .replace(/\s*const scheme = useDemoScheme\(\);/, '')
  .replace(/\s*colorScheme=\{scheme\}/, '')
  .trim();
const d3Code = d3Src.trim();

/** Non-blank lines, so formatting choices count less. */
export const countLines = (code: string) => code.split(/\r?\n/).filter((l) => l.trim() !== '').length;
export const D3_LINES = countLines(d3Code);
export const GL_LINES = countLines(glCode);

function D3Live() {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => d3BarChart(host.current!, DATA), []);
  return <div ref={host} style={{ fontSize: 11, color: 'var(--muted)' }} />;
}

function Panel({ title, lines, children, code }: { title: string; lines: number; children: ReactNode; code: string }) {
  return (
    <div style={{ minWidth: 0, display: 'grid', gap: 8, alignContent: 'start' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
        <b>{title}</b>
        <span style={{ fontSize: 12, color: 'var(--muted)' }}>{lines} non-blank lines</span>
      </div>
      <div style={{ minWidth: 0, border: '1px solid var(--border)', borderRadius: 10, padding: 8, background: 'var(--bg-elev)' }}>{children}</div>
      {/* Long listings scroll inside their own box. */}
      <div style={{ maxHeight: 420, overflow: 'auto', minWidth: 0 }} tabIndex={0} aria-label={`${title} source code`}>
        <CodeBlock code={code} />
      </div>
    </div>
  );
}

export default function CodeCompare() {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))', gap: 16, margin: '12px 0 24px' }}>
      <Panel title="D3 + SVG" lines={D3_LINES} code={d3Code}>
        <D3Live />
      </Panel>
      <Panel title="RSC-GL" lines={GL_LINES} code={glCode}>
        <GlBarChart data={DATA} />
      </Panel>
    </div>
  );
}
