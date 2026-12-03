import { Chart, isD3Backend } from '@rsc-gl/core';
import { d3CanvasBackend, d3SvgBackend } from '@rsc-gl/core/d3';
import { ChartsEngineProvider, DEFAULT_BACKENDS } from '@rsc-gl/react';
import { createContext, Fragment, useContext, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { highlight } from './highlight';

/* ------------------------------------------------------------------ site settings */

/** Renderer choice in the header: automatic (best GPU), a GPU backend, or a D3 renderer. */
export type SiteBackend = 'auto' | 'webgpu' | 'webgl2' | 'd3-svg' | 'd3-canvas';

export const isD3 = isD3Backend;

/** GPU backends first (what Auto picks), then the D3 renderers (used when chosen in the header, or when no GPU works). */
export const SITE_BACKENDS = [...DEFAULT_BACKENDS, d3SvgBackend, d3CanvasBackend];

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
  /** Which renderers the current page's demos work with (pages without demos have none). */
  support?: Support;
}

/* ------------------------------------------------------------------ renderer support */

export type RendererId = 'webgpu' | 'webgl2' | 'd3-svg' | 'd3-canvas';
export type SupportLevel = 'full' | 'partial' | 'none';
export interface Support {
  levels: Record<RendererId, SupportLevel>;
  /** Short notes on what differs between renderers (shown under the line). */
  notes?: string[];
}

const RENDERERS: RendererId[] = ['webgpu', 'webgl2', 'd3-svg', 'd3-canvas'];
const LEVEL_TEXT: Record<SupportLevel, string> = { full: 'supported', partial: 'partly supported', none: 'not supported' };
/** 10 px status icons (drawn, so they look the same in every font). */
const LEVEL_ICON: Record<SupportLevel, ReactNode> = {
  full: <path d="M1.5 5.2 4 7.6 8.5 2.6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />,
  partial: (
    <>
      <circle cx="5" cy="5" r="3.9" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <path d="M5 1.1a3.9 3.9 0 0 1 0 7.8z" fill="currentColor" />
    </>
  ),
  none: <path d="m2 2 6 6M8 2 2 8" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />,
};

/** "Supported by" line under a page's lede: one chip per renderer, the one in use outlined. */
function SupportLine() {
  const { support, activeBackend, backend } = useSite();
  const id = useId();
  if (!support) return null;
  // Before any chart has made a device (e.g. a demo that renders on click), go by the header choice.
  const inUse = activeBackend ?? (backend === 'auto' ? null : backend);
  return (
    <div className="support">
      <div className="support-row">
        <span className="support-label" id={id}>
          Supported by
        </span>
        <ul aria-labelledby={id}>
          {RENDERERS.map((r) => {
            const level = support.levels[r];
            const active = inUse === r;
            return (
              <li key={r} data-level={level} data-active={active || undefined} title={`${BACKEND_LABELS[r]}: ${LEVEL_TEXT[level]}${active ? ' (in use)' : ''}`}>
                <svg aria-hidden className="support-icon" viewBox="0 0 10 10" width="10" height="10">
                  {LEVEL_ICON[level]}
                </svg>
                {BACKEND_LABELS[r]}
                <span className="sr-only">
                  : {LEVEL_TEXT[level]}
                  {active ? ', in use' : ''}
                </span>
              </li>
            );
          })}
        </ul>
      </div>
      {support.notes?.map((n) => (
        <p key={n} className="support-note">
          {n}
        </p>
      ))}
    </div>
  );
}

export const SiteContext = createContext<SiteSettings>(null as never);
export const useSite = () => useContext(SiteContext);

/* ------------------------------------------------------------------ page structure */

export function Page({
  title,
  lede,
  gpuComparison,
  gpuComparisonDetail,
  children,
}: {
  title: string;
  lede?: ReactNode;
  /** The page compares renderers: its RSC-GL charts stay on the GPU whatever the header says (see {@link GpuComparison}). */
  gpuComparison?: string;
  /** What the comparison pins, shown while a D3 renderer is chosen in the header. */
  gpuComparisonDetail?: string;
  children: ReactNode;
}) {
  useEffect(() => {
    document.title = `${title} · RSC-GL Charts`;
  }, [title]);
  return (
    <article>
      <h1>{title}</h1>
      {lede && <p className="lede">{lede}</p>}
      <SupportLine />
      <GpuOnlyNotice />
      {gpuComparison ? (
        <GpuComparison what={gpuComparison} detail={gpuComparisonDetail}>
          {children}
        </GpuComparison>
      ) : (
        children
      )}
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

/** Inline notice for one demo or option that the D3 renderers cannot show (shown only while a D3 renderer is chosen). */
export function D3Unsupported({ children }: { children: ReactNode }) {
  const { backend } = useSite();
  if (!isD3(backend)) return null;
  return (
    <div className="callout" data-kind="warning" role="note">
      <strong>D3 does not support this.</strong> {children}
    </div>
  );
}

/**
 * Keeps a GPU-versus-CPU comparison on fixed renderers whatever the header says, and says so while a D3 renderer is chosen.
 * Its RSC-GL charts use WebGPU or WebGL2 (D3 SVG only when no GPU works, like Auto); `detail` says what the comparison pins.
 */
export function GpuComparison({ what, detail, children }: { what: string; detail?: string; children: ReactNode }) {
  const { backend } = useSite();
  return (
    <ChartsEngineProvider backends={SITE_BACKENDS}>
      {isD3(backend) && (
        <div className="callout" role="note">
          The header is set to {BACKEND_LABELS[backend]}, but {what} does not follow it: {detail ?? 'its RSC-GL panel always draws with WebGPU or WebGL2'}.
        </div>
      )}
      {children}
    </ChartsEngineProvider>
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
  replayMode = 'charts',
}: {
  title?: string;
  code?: string;
  children: ReactNode;
  bg?: 'soft';
  defaultOpen?: boolean;
  /** Show the Replay button. Off for heavy demos, where remounting regenerates data and stops runs. */
  replayable?: boolean;
  /**
   * 'charts' replays each chart's entrance in place, keeping the demo's settings; 'remount' starts the demo over
   * (for demos whose point is what happens before the chart, such as a loader).
   */
  replayMode?: 'charts' | 'remount';
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [copied, setCopied] = useState(false);
  const [replay, setReplay] = useState(0);
  const preview = useRef<HTMLDivElement>(null);
  const clean = code ? stripDemoWrapper(code) : '';
  /** Replays every chart's entrance in place, so the demo's own controls keep their settings. */
  const onReplay = () => {
    const root = preview.current;
    // 3D scenes and plain HTML have no 2D chart to replay, and a chart kept mounted but hidden (the 2D side of a
    // 2D-to-3D switch) would replay unseen: those demos start over instead.
    const inPlace = replayMode === 'charts' && root && !root.querySelector('.rgl-root3d, [aria-hidden="true"] .rgl-root');
    const charts = inPlace ? [...root.querySelectorAll('.rgl-root')].map((el) => Chart.fromElement(el)).filter((c) => c !== undefined) : [];
    if (charts.length) for (const c of charts) c.replay();
    else setReplay((r) => r + 1);
  };
  return (
    <div className="demo">
      <div className="demo-preview" data-bg={bg} ref={preview}>
        <Fragment key={replay}>{children}</Fragment>
      </div>
      <div className="demo-toolbar">
        <span className="title">{title}</span>
        {replayable && <ReplayButton onReplay={onReplay} />}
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

export function PropsTable({
  rows,
  label = 'Props',
  headers = ['Name', 'Type', 'Description'],
}: {
  rows: PropRow[];
  /** Accessible name of the table (the default suits a component's props). */
  label?: string;
  /** Column headings: name, type and description (the Default column shows only when some row has a default). */
  headers?: [string, string, string];
}) {
  const hasDefault = rows.some((r) => r.default);
  return (
    // Scrolls sideways on narrow screens, so it takes focus for keyboard scrolling.
    <table className="props" tabIndex={0} aria-label={label}>
      <thead>
        <tr>
          <th style={{ width: '20%' }}>{headers[0]}</th>
          <th style={{ width: hasDefault ? '30%' : '26%' }}>{headers[1]}</th>
          {hasDefault && <th style={{ width: '14%' }}>Default</th>}
          <th>{headers[2]}</th>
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
            {hasDefault && <td>{r.default ? <code>{r.default}</code> : '–'}</td>}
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
