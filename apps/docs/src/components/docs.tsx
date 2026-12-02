import { isD3Backend } from '@rsc-gl/core';
import { createContext, Fragment, useContext, useEffect, useId, useState, type ReactNode } from 'react';
import { highlight } from './highlight';

/* ------------------------------------------------------------------ site settings */

/** Renderer choice in the header: automatic (best GPU), a GPU backend, or a D3 renderer. */
export type SiteBackend = 'auto' | 'webgpu' | 'webgl2' | 'd3-svg' | 'd3-canvas';

export const isD3 = isD3Backend;

export const BACKEND_LABELS: Record<SiteBackend, string> = { auto: 'Auto', webgpu: 'WebGPU', webgl2: 'WebGL2', 'd3-svg': 'D3 SVG', 'd3-canvas': 'D3 Canvas' };

export interface SiteSettings {
  scheme: 'light' | 'dark';
  backend: SiteBackend;
  setScheme(s: 'light' | 'dark'): void;
  setBackend(b: SiteBackend): void;
  activeBackend: string | null;
  reportBackend(b: string): void;
  /** Set on pages whose demos need a GPU: why the D3 renderers cannot show them. */
  gpuOnly?: string;
}

export const SiteContext = createContext<SiteSettings>(null as never);
export const useSite = () => useContext(SiteContext);

/* ------------------------------------------------------------------ page structure */

export function Page({ title, lede, children }: { title: string; lede?: ReactNode; children: ReactNode }) {
  useEffect(() => {
    document.title = `${title} · RSC-GL Charts`;
  }, [title]);
  return (
    <article>
      <h1>{title}</h1>
      {lede && <p className="lede">{lede}</p>}
      <GpuOnlyNotice />
      {children}
    </article>
  );
}

/** On D3 renderers, pages whose demos need a GPU say so, with a way back to a GPU renderer. */
function GpuOnlyNotice() {
  const { backend, gpuOnly, setBackend } = useSite();
  if (!gpuOnly || !isD3(backend)) return null;
  return (
    <div className="callout gpu-only" data-kind="warning" role="note">
      <p>
        <strong>D3 does not support this.</strong> {gpuOnly}
      </p>
      <button className="btn" data-primary onClick={() => setBackend('auto')}>
        Switch to Auto
      </button>
    </div>
  );
}

export const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');

export function H2({ children, id }: { children: string; id?: string }) {
  const s = id ?? slug(children);
  return (
    <h2 id={s} data-toc>
      {children}
      <a className="anchor" href={`#${s}`} aria-hidden tabIndex={-1}>
        #
      </a>
    </h2>
  );
}

export function H3({ children, id }: { children: string; id?: string }) {
  const s = id ?? slug(children);
  return (
    <h3 id={s} data-toc data-level="3">
      {children}
    </h3>
  );
}

export function Callout({ kind = 'info', children }: { kind?: 'info' | 'warning'; children: ReactNode }) {
  return (
    <div className="callout" data-kind={kind}>
      {children}
    </div>
  );
}

/* ------------------------------------------------------------------ demo frame */

export function Demo({
  title,
  code,
  children,
  bg,
  defaultOpen = false,
  replayable = true,
}: {
  title?: string;
  code?: string;
  children: ReactNode;
  bg?: 'soft';
  defaultOpen?: boolean;
  /** Show the Replay button. Off for heavy demos, where remounting regenerates data and stops runs. */
  replayable?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [copied, setCopied] = useState(false);
  const [replay, setReplay] = useState(0);
  const clean = code ? stripDemoWrapper(code) : '';
  return (
    <div className="demo">
      <div className="demo-preview" data-bg={bg}>
        {/* Remounting recreates the charts, which replays their entrance animations. */}
        <Fragment key={replay}>{children}</Fragment>
      </div>
      <div className="demo-toolbar">
        <span className="title">{title}</span>
        {replayable && <ReplayButton onReplay={() => setReplay((r) => r + 1)} />}
        {code && (
          <>
            <button className="btn" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
              {open ? 'Hide code' : 'Show code'}
            </button>
            <button
              className="btn"
              onClick={() => {
                navigator.clipboard?.writeText(clean);
                setCopied(true);
                setTimeout(() => setCopied(false), 1200);
              }}
            >
              {copied ? 'Copied' : 'Copy'}
            </button>
          </>
        )}
      </div>
      {code && open && (
        <pre className="code" tabIndex={0}>
          <code>{highlight(clean)}</code>
        </pre>
      )}
    </div>
  );
}

export function ReplayButton({ onReplay }: { onReplay: () => void }) {
  return (
    <button className="btn" onClick={onReplay} title="Replay the entrance animation" aria-label="Replay animation">
      ↻ Replay
    </button>
  );
}

/** Demo source files share data helpers; show them as standalone examples. */
function stripDemoWrapper(code: string): string {
  return code
    .replace(/import \{ useDemoScheme \} from '[^']+';\r?\n/g, '')
    .replace(/const scheme = useDemoScheme\(\);\r?\n\s*/g, '')
    .replace(/\s*colorScheme=\{scheme\}/g, '')
    .replace(/colorScheme: scheme,?\s*/g, '')
    .trim();
}

/* ------------------------------------------------------------------ props table */

export interface PropRow {
  name: string;
  type: string;
  default?: string;
  description: ReactNode;
}

/** Renders `backtick` spans in a plain string as inline code; other nodes pass through. */
export function inline(text: ReactNode): ReactNode {
  if (typeof text !== 'string' || !text.includes('`')) return text;
  return text.split(/`([^`]+)`/).map((part, i) => (i % 2 ? <code key={i}>{part}</code> : part));
}

export function PropsTable({ rows }: { rows: PropRow[] }) {
  return (
    // Scrolls sideways on narrow screens, so it takes focus for keyboard scrolling.
    <table className="props" tabIndex={0} aria-label="Props">
      <thead>
        <tr>
          <th style={{ width: '20%' }}>Name</th>
          <th style={{ width: '30%' }}>Type</th>
          <th style={{ width: '14%' }}>Default</th>
          <th>Description</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.name}>
            <td>
              <code>{r.name}</code>
            </td>
            <td>
              <code>{r.type}</code>
            </td>
            <td>{r.default ? <code>{r.default}</code> : '–'}</td>
            <td>{inline(r.description)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/* ------------------------------------------------------------------ playground */

export type Knob =
  | { kind: 'range'; label: string; min: number; max: number; step?: number; value: number }
  | { kind: 'select'; label: string; options: string[]; value: string }
  | { kind: 'switch'; label: string; value: boolean };

export function Playground<K extends Record<string, Knob>>({
  knobs,
  render,
  code,
}: {
  knobs: K;
  render: (v: { [P in keyof K]: K[P]['value'] }) => ReactNode;
  code: (v: { [P in keyof K]: K[P]['value'] }) => string;
}) {
  const [values, setValues] = useState(() => Object.fromEntries(Object.entries(knobs).map(([k, v]) => [k, v.value])) as { [P in keyof K]: K[P]['value'] });
  const set = (k: string, v: unknown) => setValues((prev) => ({ ...prev, [k]: v }));
  const [replay, setReplay] = useState(0);
  const uid = useId();
  return (
    <div className="demo">
      <div className="playground">
        <div className="demo-preview">
          <Fragment key={replay}>{render(values)}</Fragment>
        </div>
        <div className="knobs">
          <ReplayButton onReplay={() => setReplay((r) => r + 1)} />
          {Object.entries(knobs).map(([k, knob]) => (
            <div className="knob" key={k}>
              {knob.kind === 'range' && (
                <>
                  <label htmlFor={`${uid}-${k}`}>
                    {knob.label} <span>{String(values[k])}</span>
                  </label>
                  <input id={`${uid}-${k}`} type="range" min={knob.min} max={knob.max} step={knob.step ?? 1} value={values[k] as number} onChange={(e) => set(k, Number(e.target.value))} />
                </>
              )}
              {knob.kind === 'select' && (
                <>
                  <label htmlFor={`${uid}-${k}`}>{knob.label}</label>
                  <select id={`${uid}-${k}`} value={values[k] as string} onChange={(e) => set(k, e.target.value)}>
                    {knob.options.map((o) => (
                      <option key={o}>{o}</option>
                    ))}
                  </select>
                </>
              )}
              {knob.kind === 'switch' && (
                <label className="switch">
                  {knob.label}
                  <input type="checkbox" checked={values[k] as boolean} onChange={(e) => set(k, e.target.checked)} />
                </label>
              )}
            </div>
          ))}
        </div>
      </div>
      <pre className="code" tabIndex={0}>
        <code>{highlight(code(values))}</code>
      </pre>
    </div>
  );
}
