import { useEffect, useRef, useState, type RefObject } from 'react';
import { collectExportNodes, downloadBlob, exportPdf, exportPng, exportSvg, printSvg, type ExportProgress } from '@rsc-gl/react';
import { Chart3D } from '@rsc-gl/3d';
// The docs self-host Inter; the exported SVG embeds the same file as base64, so text matches on any machine.
import interLatin from '@fontsource-variable/inter/files/inter-latin-wght-normal.woff2?url';

type Kind = 'svg' | 'pdf' | 'png2' | 'png3' | 'png4' | 'print';
const ITEMS: { kind: Kind; label: string; hint: string }[] = [
  { kind: 'svg', label: 'SVG (vector)', hint: 'Editable, any zoom' },
  { kind: 'png2', label: 'PNG 2×', hint: 'Slides, docs' },
  { kind: 'png3', label: 'PNG 3×', hint: 'Retina screens' },
  { kind: 'png4', label: 'PNG 4×', hint: 'Print, posters' },
  { kind: 'pdf', label: 'PDF (A4)', hint: 'Vector pages, no print dialog' },
  { kind: 'print', label: 'Print', hint: 'Vector pages, charts kept whole' },
];

const FONTS = [{ family: ['Inter', 'Inter Variable'], url: interLatin, format: 'woff2' }];

/** Export menu for a dashboard: composes every chart inside `target` into one document. */
export function ExportMenu({
  target,
  fileName,
  title,
  onBusyChange,
}: {
  target: RefObject<HTMLElement | null>;
  fileName: string;
  title: string;
  onBusyChange?: (busy: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [status, setStatus] = useState('');
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  // The result note hides itself after a while (or on click).
  useEffect(() => {
    if (!status) return;
    const id = setTimeout(() => setStatus(''), 12_000);
    return () => clearTimeout(id);
  }, [status]);

  // Open: focus the first item. Close on a click outside, or when focus leaves the menu (Tab).
  useEffect(() => {
    if (!open) return;
    menu.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const close = (e: Event) => {
      if (!wrap.current?.contains(e.target as Node)) setOpen(false);
    };
    const leave = (e: FocusEvent) => {
      if (!wrap.current?.contains(e.relatedTarget as Node | null)) setOpen(false);
    };
    const el = wrap.current;
    document.addEventListener('pointerdown', close);
    el?.addEventListener('focusout', leave);
    return () => {
      document.removeEventListener('pointerdown', close);
      el?.removeEventListener('focusout', leave);
    };
  }, [open]);

  /** Menu keys: arrows / Home / End move between items, Escape closes and returns to the button. */
  const onMenuKey = (e: React.KeyboardEvent) => {
    const items = [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    const go = (j: number) => items[(j + items.length) % items.length]?.focus();
    if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(items.length - 1);
    else if (e.key === 'Escape') {
      setOpen(false);
      trigger.current?.focus();
    } else return;
    e.preventDefault();
  };

  const run = async (kind: Kind) => {
    const root = target.current;
    if (!root || progress) return;
    setOpen(false);
    setStatus('');
    onBusyChange?.(true);
    setProgress({ done: 0, total: 1, label: 'Starting' });
    try {
      // 2D charts are found automatically; the 3D chart is marked data-export="chart" and resolved here.
      const nodes = collectExportNodes(root, { resolveChart: (el) => Chart3D.fromElement(el.querySelector('canvas')) });
      const options = { root, fonts: FONTS, title, onProgress: setProgress };
      const fallbacks = (raster: string[]) => (raster.length ? `; raster fallback: ${raster.join(', ')}` : '');
      if (kind === 'pdf') {
        // PDF text uses the built-in Helvetica, so the web fonts are not fetched.
        const res = await exportPdf(nodes, { root, title, paper: 'a4', onProgress: setProgress });
        downloadBlob(res.blob, `${fileName}.pdf`);
        setStatus(`Saved ${fileName}.pdf: ${res.pages} page${res.pages === 1 ? '' : 's'}, ${Math.round(res.blob.size / 1024)} KB, ${res.vector.length} vector charts${fallbacks(res.raster)}.`);
      } else if (kind === 'png2' || kind === 'png3' || kind === 'png4') {
        const scale = Number(kind.slice(3));
        const res = await exportPng(nodes, { ...options, scale });
        const name = `${fileName}@${scale}x.png`;
        downloadBlob(res.blob, name);
        const capped = res.scale < scale ? ` (scale capped at ${res.scale.toFixed(2)}× by the browser's canvas limit)` : '';
        setStatus(`Saved ${name}: ${res.width} × ${res.height} px${capped}. ${res.vector.length} charts drawn as vectors${fallbacks(res.raster)}.`);
      } else {
        const res = await exportSvg(nodes, options);
        if (kind === 'svg') {
          downloadBlob(res.svg, `${fileName}.svg`);
          setStatus(
            `Saved ${fileName}.svg: ${res.width} × ${res.height}, ${Math.round(res.svg.length / 1024)} KB, ${res.vector.length} vector charts${fallbacks(res.raster)}.`,
          );
        } else {
          printSvg(res, title);
          setStatus('Opened the print dialog. Choose "Save as PDF" to keep it vector.');
        }
      }
    } catch (e) {
      setStatus(`Export failed: ${(e as Error).message}`);
    } finally {
      setProgress(null);
      onBusyChange?.(false);
      // The chosen item is gone and the button was disabled meanwhile: put focus back on it.
      setTimeout(() => {
        if (!document.activeElement || document.activeElement === document.body) trigger.current?.focus();
      });
    }
  };

  const pct = progress ? Math.round((progress.done / Math.max(1, progress.total)) * 100) : 0;
  return (
    <div className="dash-export" ref={wrap}>
      <button
        ref={trigger}
        className="btn"
        data-primary
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={!!progress}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        {progress ? 'Exporting…' : 'Export ▾'}
      </button>
      {open && (
        <div className="dash-menu" role="menu" aria-label="Export dashboard" ref={menu} onKeyDown={onMenuKey}>
          {ITEMS.map((it) => (
            <button key={it.kind} role="menuitem" tabIndex={-1} onClick={() => run(it.kind)}>
              <span>{it.label}</span>
              <small>{it.hint}</small>
            </button>
          ))}
        </div>
      )}
      {/* Always mounted, so screen readers announce the first message too; only its text changes. */}
      <div className="sr-only" role="status" aria-live="polite">
        {progress ? `Exporting: ${progress.label}` : status}
      </div>
      {(progress || status) && (
        <div className="dash-status" aria-hidden onClick={() => !progress && setStatus('')}>
          {progress ? (
            <>
              <div className="dash-progress" aria-hidden>
                <div style={{ width: `${pct}%` }} />
              </div>
              <span>
                {progress.label} ({progress.done}/{progress.total})
              </span>
            </>
          ) : (
            <span>{status}</span>
          )}
        </div>
      )}
    </div>
  );
}
