import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Chart } from '@rsc-gl/core';
import { Chart3D } from '@rsc-gl/3d';

/** The chart root (2D or 3D) rendered inside `host`. */
const rootOf = (host: HTMLElement | null) => host?.querySelector<HTMLElement>('[role="graphics-document"]') ?? null;

/** The chart instance behind a root element. */
const chartOf = (root: HTMLElement | null) => (root?.classList.contains('rgl-root3d') ? Chart3D.fromElement(root) : Chart.fromElement(root));

/**
 * A chart with what a screen reader would get from it: a transcript of its
 * live region (what is announced while you arrow through it), the generated
 * description, and the data table.
 */
export function A11yCard({ title, children }: { title: string; children: ReactNode }) {
  const host = useRef<HTMLDivElement>(null);
  const log = useRef<HTMLOListElement>(null);
  const [lines, setLines] = useState<string[]>([]);
  const [summary, setSummary] = useState('');
  const [table, setTable] = useState(false);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let region: Element | null = null;
    let regionObserver: MutationObserver | null = null;
    // The chart creates its DOM after mount: watch the host until the live region exists, and
    // keep reading the generated description (it updates shortly after every layout).
    const sync = () => {
      const root = rootOf(el);
      const next = root?.querySelector('.rgl-sr[aria-live]') ?? null;
      if (next && next !== region) {
        region = next;
        regionObserver?.disconnect();
        regionObserver = new MutationObserver(() => {
          const text = next.textContent?.trim();
          if (text) setLines((l) => [...l.slice(-39), text]);
        });
        regionObserver.observe(next, { childList: true, characterData: true, subtree: true });
      }
      const id = root?.getAttribute('aria-describedby')?.split(' ')[0];
      const text = (id && document.getElementById(id)?.textContent) || '';
      setSummary((s) => (s === text ? s : text));
      // The table can also open from the chart's own button or the T key: read it back.
      setTable(!!chartOf(root)?.dataTableVisible);
    };
    const hostObserver = new MutationObserver(sync);
    hostObserver.observe(el, { childList: true, subtree: true, characterData: true });
    sync();
    return () => {
      hostObserver.disconnect();
      regionObserver?.disconnect();
    };
  }, []);

  useEffect(() => {
    const l = log.current;
    if (l) l.scrollTop = l.scrollHeight;
  }, [lines]);

  return (
    <section style={card} aria-label={`${title} example`}>
      <div style={head}>
        <b style={{ fontSize: 14 }}>{title}</b>
        <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button className="btn" onClick={() => rootOf(host.current)?.focus()}>
            Try with keyboard
          </button>
          <button className="btn" aria-pressed={table} onClick={() => chartOf(rootOf(host.current))?.toggleDataTable()}>
            Data table
          </button>
        </span>
      </div>
      <div ref={host}>{children}</div>
      <div style={label}>Screen reader transcript</div>
      {/* Scrollable, so it takes focus: keyboard users can scroll back through it. */}
      <ol ref={log} style={transcript} aria-label={`${title} transcript`} tabIndex={0}>
        {lines.length ? (
          lines.map((t, i) => <li key={i}>{t}</li>)
        ) : (
          <li style={{ listStyle: 'none', marginLeft: -18, color: 'var(--muted)' }}>Focus the chart and press the arrow keys.</li>
        )}
      </ol>
      <details style={{ marginTop: 8, fontSize: 13 }}>
        <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Generated description</summary>
        <p style={{ margin: '6px 0 0', color: 'var(--muted)', overflowWrap: 'anywhere' }}>{summary || '…'}</p>
      </details>
    </section>
  );
}

/** Responsive grid of cards that never scrolls sideways on phones. */
export function A11yGrid({ children }: { children: ReactNode }) {
  return <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 300px), 1fr))', gap: 12 }}>{children}</div>;
}

const card: CSSProperties = { border: '1px solid var(--border)', borderRadius: 10, padding: 10, minWidth: 0 };
const head: CSSProperties = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', marginBottom: 6 };
const label: CSSProperties = { fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--muted)', margin: '8px 0 4px' };
const transcript: CSSProperties = {
  height: 96,
  overflowY: 'auto',
  margin: 0,
  padding: '6px 8px 6px 26px',
  fontSize: 12.5,
  lineHeight: 1.45,
  background: 'var(--bg-soft)',
  border: '1px solid var(--border)',
  borderRadius: 8,
  overflowWrap: 'anywhere',
};
