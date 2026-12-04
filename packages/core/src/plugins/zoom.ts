import type { Chart } from '../chart/chart';
import type { ChartPlugin, PlotPoint } from '../chart/plugin';
import type { ResolvedAxis } from '../series/types';
import { wheelDecision, wheelHintText, wheelMode, wheelPixels } from '../chart/input';
import { injectCss } from '../components/styles';
import { messagesOf } from '../i18n/messages';

export interface ZoomRangeButton {
  label: string;
  /** Visible span in axis units (ms for time axes); null resets. */
  span: number | null;
}

export interface ZoomPluginOptions {
  /** Zoom slider with a data preview below the plot. */
  slider?: boolean;
  /**
   * Wheel / trackpad-pinch zoom. 'focus' (default, also `true`): Ctrl / ⌘ + wheel or trackpad pinch
   * zooms; a plain wheel zooms only once the chart has focus (clicked or tabbed to), otherwise the page
   * scrolls and a short hint says how to zoom. 'always': every wheel over the plot zooms. `false`: off.
   * A wheel that changes nothing (zooming out when fully zoomed out) always scrolls the page.
   */
  wheel?: boolean | 'always' | 'focus';
  /** Two-finger pinch zoom on touch screens. Default true. */
  pinch?: boolean;
  /** Drag to pan. Default true (Shift+drag when a marquee owns plain drags). */
  pan?: boolean;
  /** +/- / 0 and Shift+arrows. Default true. */
  keyboard?: boolean;
  /** Preset spans shown as buttons in the top-right corner. */
  rangeButtons?: ZoomRangeButton[];
  /** Smallest visible span, in axis units. */
  minSpan?: number;
}

const SLIDER_H = 30;
/** How long (ms) the wheel hint stays after the last plain wheel. */
const HINT_MS = 1500;

const HINT_CSS = `.rgl-wheel-hint{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:8;max-width:calc(100% - 16px);padding:6px 12px;border-radius:8px;background:rgba(20,20,24,.82);color:#fff;font:500 12px/1.35 var(--rgl-font);text-align:center;pointer-events:none;opacity:0;transition:opacity .2s ease}
.rgl-wheel-hint[data-show]{opacity:1}
@media (prefers-reduced-motion: reduce){.rgl-wheel-hint{transition:none}}
@media (forced-colors: active){.rgl-wheel-hint{border:1px solid CanvasText}}`;

type Drag =
  | { kind: 'pan'; x: number; start: Map<string, [number, number]> }
  | { kind: 'slider'; handle: 'left' | 'right' | 'window'; x: number; start: [number, number]; axis: string };

/**
 * Zoom & pan for continuous x axes that set `zoom: true`: wheel and pinch
 * zoom around the cursor, drag to pan, double-click to reset, keyboard
 * shortcuts, preset range buttons and an optional slider with a preview.
 */
export function zoomPlugin(options: ZoomPluginOptions = {}): ChartPlugin {
  let chart: Chart | null = null;
  let drag: Drag | null = null;
  const full = new Map<string, [number, number]>();
  let buttons: HTMLElement | null = null;
  let initialApplied = false;
  /** Two-finger pinch: finger distance and the domains when it started, and the data value under the midpoint. */
  let pinch: { d0: number; start: Map<string, [number, number]>; anchor: Map<string, number> } | null = null;
  let hint: HTMLElement | null = null;
  let hintTimer: ReturnType<typeof setTimeout> | null = null;
  const mode = wheelMode(options.wheel);

  /** "Hold Ctrl and scroll to zoom", over the plot for a moment: decorative (aria-hidden), no layout shift. */
  const showHint = () => {
    if (!chart) return;
    if (!hint) {
      injectCss(chart.root, 'wheel-hint', HINT_CSS, chart.getOptions().nonce);
      hint = chart.root.ownerDocument.createElement('div');
      hint.className = 'rgl-wheel-hint';
      hint.setAttribute('aria-hidden', 'true');
      chart.plotEl.appendChild(hint);
    }
    hint.textContent = wheelHintText(undefined, messagesOf(chart).wheelHint);
    hint.toggleAttribute('data-show', true);
    if (hintTimer) clearTimeout(hintTimer);
    hintTimer = setTimeout(() => {
      hintTimer = null;
      hint?.removeAttribute('data-show');
    }, HINT_MS);
  };
  const hideHint = () => {
    if (hintTimer) clearTimeout(hintTimer);
    hintTimer = null;
    hint?.removeAttribute('data-show');
  };

  const axes = (): ResolvedAxis[] => chart?.zoomableAxes() ?? [];
  /** The axis' window, including changes not laid out yet (zoom changes apply on the next frame). */
  const domainOf = (a: ResolvedAxis) => chart?.getZoom(a.id) ?? (a.scale.domain().map(Number) as [number, number]);
  /** Data value at a pixel of the axis, in its current window (several wheel events can arrive within a frame). */
  const valueAt = (a: ResolvedAxis, px: number) => {
    const [d0, d1] = domainOf(a);
    const laid = a.scale.domain().map(Number);
    // Laid out already: the scale knows.
    if (laid[0] === d0 && laid[laid.length - 1] === d1) return Number(a.scale.invert(px));
    const [r0, r1] = a.scale.range();
    const t = (px - r0) / (r1 - r0 || 1);
    if (a.scaleType === 'log' && d0 > 0 && d1 > 0) return Math.exp(Math.log(d0) + t * (Math.log(d1) - Math.log(d0)));
    return d0 + t * (d1 - d0);
  };
  const fullOf = (a: ResolvedAxis) => full.get(a.id) ?? domainOf(a);

  const clamp = (a: ResolvedAxis, n0: number, n1: number): [number, number] | null => {
    const [f0, f1] = fullOf(a);
    const min = minSpanOf(a);
    let span = Math.max(min, n1 - n0);
    span = Math.min(span, f1 - f0);
    let s0 = n0;
    if (s0 < f0) s0 = f0;
    if (s0 + span > f1) s0 = f1 - span;
    if (span >= f1 - f0 - 1e-9) return null;
    return [s0, s0 + span];
  };

  const minSpanOf = (a: ResolvedAxis) => {
    const [f0, f1] = fullOf(a);
    return options.minSpan ?? (typeof a.options.zoom === 'object' ? a.options.zoom.minSpan : undefined) ?? (f1 - f0) / 2000;
  };

  /** Sets an axis' window when it differs from the current one; true when it changed. */
  const apply = (a: ResolvedAxis, next: [number, number] | null, animate = false): boolean => {
    const cur = chart!.getZoom(a.id) ?? null;
    if (!cur && !next) return false;
    if (cur && next) {
      const eps = Math.abs(cur[1] - cur[0]) * 1e-9;
      if (Math.abs(cur[0] - next[0]) <= eps && Math.abs(cur[1] - next[1]) <= eps) return false;
    }
    chart!.setZoom(a.id, next, animate);
    return true;
  };

  /** Zooms every zoomable axis by `factor` around a pixel (default: the middle); true when any window changed. */
  const zoomBy = (factor: number, centerPx?: number): boolean => {
    let changed = false;
    for (const a of axes()) {
      const [d0, d1] = domainOf(a);
      // Already at the smallest span: zooming in further would only shift the window.
      if (factor < 1 && d1 - d0 <= minSpanOf(a) * (1 + 1e-9)) continue;
      const c = centerPx !== undefined ? valueAt(a, centerPx) : (d0 + d1) / 2;
      changed = apply(a, clamp(a, c - (c - d0) * factor, c + (d1 - c) * factor)) || changed;
    }
    return changed;
  };

  const panBy = (fraction: number) => {
    for (const a of axes()) {
      const [d0, d1] = domainOf(a);
      const shift = (d1 - d0) * fraction;
      if (chart!.getZoom(a.id)) chart!.setZoom(a.id, clamp(a, d0 + shift, d1 + shift));
    }
  };

  const sliderRect = () => {
    const ctx = chart?.layoutContext;
    const cart = chart?.cartesianLayout;
    if (!ctx || !cart || !options.slider) return null;
    const xa = cart.xAxes[0];
    const y = ctx.plot.y + ctx.plot.height + (xa?.size ?? 24) + 10;
    return { x: ctx.plot.x, y, width: ctx.plot.width, height: SLIDER_H - 6 };
  };

  const windowPx = (a: ResolvedAxis, r: { x: number; width: number }) => {
    const [f0, f1] = fullOf(a);
    const [d0, d1] = domainOf(a);
    const sx = (v: number) => r.x + ((v - f0) / (f1 - f0 || 1)) * r.width;
    return [sx(d0), sx(d1)];
  };

  const setButtons = () => {
    if (!chart || !options.rangeButtons?.length || buttons) return;
    buttons = document.createElement('div');
    buttons.className = 'rgl-zoom-ranges';
    buttons.setAttribute('role', 'group');
    buttons.setAttribute('aria-label', messagesOf(chart).zoomRanges);
    // In the chart's control strip (top right, before the toolbar), which wraps instead of overlapping.
    Object.assign(buttons.style, { display: 'flex', flexWrap: 'wrap', gap: '4px', order: '1' });
    for (const b of options.rangeButtons) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = b.label;
      Object.assign(btn.style, {
        font: '600 11px var(--rgl-font)',
        padding: '2px 8px',
        borderRadius: '6px',
        border: '1px solid var(--rgl-tooltip-border)',
        background: 'var(--rgl-tooltip-bg)',
        color: 'var(--rgl-text)',
        cursor: 'pointer',
      });
      btn.addEventListener('click', () => {
        for (const a of axes()) {
          if (b.span === null) chart!.setZoom(a.id, null, true);
          else {
            const [, f1] = fullOf(a);
            chart!.setZoom(a.id, clamp(a, f1 - b.span, f1), true);
          }
        }
      });
      buttons.appendChild(btn);
    }
    chart.controlStrip.appendChild(buttons);
  };

  return {
    name: 'zoom',
    attach(c) {
      chart = c;
    },
    reserveBottom: () => (options.slider ? SLIDER_H + 6 : 0),
    layout(c) {
      setButtons();
      if (!drag) for (const a of axes()) full.set(a.id, c.fullDomain(a.id));
      if (!initialApplied) {
        initialApplied = true;
        const init = c.getOptions().initialZoom;
        if (init?.length) queueMicrotask(() => init.forEach((z) => c.setZoom(z.axisId, [z.start, z.end])));
      }
    },
    touchAction: () => (axes().length ? 'pan-y' : undefined),
    onWheel(e, p) {
      if (mode === 'off' || !axes().length || !chart?.layoutContext) return false;
      const ctx = chart.layoutContext;
      if (p.y > ctx.plot.y + ctx.plot.height + 4 && !sliderRect()) return false;
      const dy = wheelPixels(e);
      // Sideways scrolling (trackpads) is not a zoom.
      if (dy === 0 || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return false;
      const decision = wheelDecision(mode, { focused: chart.hasFocus(), ctrlKey: e.ctrlKey, metaKey: e.metaKey });
      if (decision !== 'zoom') {
        if (decision === 'hint') showHint();
        return false;
      }
      hideHint();
      // Trackpad pinch arrives as ctrl+wheel with small deltas.
      const factor = Math.exp(dy * (e.ctrlKey ? 0.01 : 0.0015));
      // Only a wheel that changed the window keeps the page from scrolling.
      return zoomBy(factor, p.x);
    },
    onPinch(phase, pts) {
      if (options.pinch === false || !chart?.layoutContext) return false;
      const list = axes();
      if (!list.length) return false;
      const dist = Math.max(1, Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y));
      const mid = (pts[0].x + pts[1].x) / 2;
      if (phase === 'start') {
        drag = null;
        pinch = { d0: dist, start: new Map(), anchor: new Map() };
        for (const a of list) {
          pinch.start.set(a.id, domainOf(a));
          pinch.anchor.set(a.id, valueAt(a, mid));
        }
        hideHint();
        return true;
      }
      if (!pinch) return false;
      if (phase === 'end') {
        pinch = null;
        // The gesture is over: the full layout replaces the GPU-transformed preview.
        chart.settleZoom();
        return true;
      }
      // Fingers apart zooms in, together zooms out; the value first under the midpoint stays under it.
      const plot = chart.layoutContext.plot;
      const f = Math.min(1, Math.max(0, (mid - plot.x) / (plot.width || 1)));
      for (const a of list) {
        const d = pinch.start.get(a.id);
        const v = pinch.anchor.get(a.id);
        if (!d || v === undefined) continue;
        const span = ((d[1] - d[0]) * pinch.d0) / dist;
        const n0 = v - f * span;
        apply(a, clamp(a, n0, n0 + span));
      }
      chart.suppressClick?.();
      return true;
    },
    onPointerCancel() {
      drag = null;
      pinch = null;
    },
    onPointerDown(e, p) {
      if (e.button !== 0 || !axes().length) return false;
      const sr = sliderRect();
      if (sr && p.y >= sr.y - 4 && p.y <= sr.y + sr.height + 4 && p.x >= sr.x - 6 && p.x <= sr.x + sr.width + 6) {
        const a = axes()[0];
        const [w0, w1] = windowPx(a, sr);
        const handle = Math.abs(p.x - w0) < 8 ? 'left' : Math.abs(p.x - w1) < 8 ? 'right' : 'window';
        if (handle === 'window' && (p.x < w0 || p.x > w1)) {
          // Click outside the window: center it there.
          const [f0, f1] = fullOf(a);
          const [d0, d1] = domainOf(a);
          const v = f0 + ((p.x - sr.x) / sr.width) * (f1 - f0);
          chart!.setZoom(a.id, clamp(a, v - (d1 - d0) / 2, v + (d1 - d0) / 2), true);
        }
        drag = { kind: 'slider', handle, x: p.x, start: domainOf(a), axis: a.id };
        return true;
      }
      // A marquee that owns plain drags leaves panning to Shift+drag, and vice versa.
      const marqueeOwnsDrag = chart!.plugins.some((x) => x.name === 'marquee' && x.dragModifier !== 'shift');
      if (options.pan === false || (marqueeOwnsDrag ? !e.shiftKey : e.shiftKey)) return false;
      const ctx = chart!.layoutContext!;
      const pl = ctx.plot;
      if (p.x < pl.x || p.x > pl.x + pl.width || p.y < pl.y || p.y > pl.y + pl.height) return false;
      if (!axes().some((a) => chart!.getZoom(a.id))) return false;
      drag = { kind: 'pan', x: p.x, start: new Map(axes().map((a) => [a.id, domainOf(a)])) };
      return true;
    },
    onPointerMove(_e, p: PlotPoint) {
      if (!drag) return false;
      if (drag.kind === 'pan') {
        const w = chart!.layoutContext!.plot.width;
        for (const a of axes()) {
          const d = drag.start.get(a.id);
          if (!d) continue;
          const shift = (-(p.x - drag.x) / w) * (d[1] - d[0]);
          // A pan that moved the window is a drag: the click that ends it is not an item click.
          if (apply(a, clamp(a, d[0] + shift, d[1] + shift))) chart?.suppressClick?.();
        }
        return true;
      }
      const sr = sliderRect();
      const a = axes().find((x) => x.id === (drag as { axis: string }).axis);
      if (!sr || !a) return true;
      const [f0, f1] = fullOf(a);
      const dv = ((p.x - drag.x) / sr.width) * (f1 - f0);
      const [s0, s1] = drag.start;
      chart?.suppressClick?.();
      if (drag.handle === 'window') chart!.setZoom(a.id, clamp(a, s0 + dv, s1 + dv));
      else if (drag.handle === 'left') chart!.setZoom(a.id, clamp(a, Math.min(s0 + dv, s1 - (f1 - f0) / 1000), s1));
      else chart!.setZoom(a.id, clamp(a, s0, Math.max(s1 + dv, s0 + (f1 - f0) / 1000)));
      return true;
    },
    onPointerUp() {
      const was = !!drag;
      drag = null;
      if (was) chart?.settleZoom();
      return was;
    },
    onDoubleClick() {
      if (!axes().some((a) => chart!.getZoom(a.id))) return false;
      for (const a of axes()) chart!.setZoom(a.id, null, true);
      return true;
    },
    onKeyDown(e) {
      if (options.keyboard === false || !axes().length) return false;
      if (e.key === '+' || e.key === '=') zoomBy(0.8);
      else if (e.key === '-' || e.key === '_') zoomBy(1.25);
      else if (e.key === '0') axes().forEach((a) => chart!.setZoom(a.id, null, true));
      else if (e.shiftKey && e.key === 'ArrowLeft') panBy(-0.1);
      else if (e.shiftKey && e.key === 'ArrowRight') panBy(0.1);
      else return false;
      e.preventDefault();
      return true;
    },
    drawOverlay(g) {
      const sr = sliderRect();
      const a = axes()[0];
      if (!sr || !a || !chart) return;
      const theme = chart.chartTheme;
      const dark = theme.scheme === 'dark';
      g.save();
      g.fillStyle = dark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.04)';
      g.beginPath();
      g.roundRect(sr.x, sr.y, sr.width, sr.height, 6);
      g.fill();
      // Preview: every visible series, downsampled to the slider width.
      const [f0, f1] = fullOf(a);
      const ya = chart.layoutContext?.yAxis();
      const yd = ya ? (ya.scale.domain().map(Number) as [number, number]) : [0, 1];
      for (const s of chart.resolvedSeries) {
        if (s.hidden || s.xAxisId !== a.id) continue;
        const pts = s.points.filter((pt) => pt.y !== null);
        if (pts.length < 2) continue;
        const step = Math.max(1, Math.floor(pts.length / sr.width));
        g.strokeStyle = s.colorCss;
        g.globalAlpha = 0.75;
        g.lineWidth = 1;
        g.beginPath();
        for (let i = 0; i < pts.length; i += step) {
          const v = typeof pts[i].x === 'string' ? Date.parse(pts[i].x as string) : Number(pts[i].x);
          const x = sr.x + ((v - f0) / (f1 - f0 || 1)) * sr.width;
          const y = sr.y + sr.height - 3 - (((pts[i].y1 ?? pts[i].y ?? 0) - yd[0]) / (yd[1] - yd[0] || 1)) * (sr.height - 6);
          if (i === 0) g.moveTo(x, y);
          else g.lineTo(x, y);
        }
        g.stroke();
      }
      g.globalAlpha = 1;
      const [w0, w1] = windowPx(a, sr);
      g.fillStyle = dark ? 'rgba(126,162,255,0.16)' : 'rgba(59,111,224,0.14)';
      g.strokeStyle = theme.focusRing;
      g.lineWidth = 1.5;
      g.beginPath();
      g.roundRect(w0, sr.y, Math.max(2, w1 - w0), sr.height, 5);
      g.fill();
      g.stroke();
      g.fillStyle = theme.focusRing;
      for (const x of [w0, w1]) {
        g.beginPath();
        g.roundRect(x - 3, sr.y + sr.height / 2 - 8, 6, 16, 3);
        g.fill();
      }
      g.restore();
    },
    destroy() {
      buttons?.remove();
      buttons = null;
      if (hintTimer) clearTimeout(hintTimer);
      hint?.remove();
      hint = null;
    },
  };
}
