import { applyDataStyles } from './styles';
import type { TooltipContext, TooltipOptions } from '../types';

const escape = (s: string) => s.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]!);

/** Positioned HTML tooltip. Content is either built in, a DOM render hook, or provided by the host. */
export class TooltipView {
  readonly el: HTMLElement;
  private open = false;
  /** Built-in content last written, and the size measured for it: unchanged content is neither rewritten nor re-measured. */
  private html: string | null = null;
  private size: { w: number; h: number } | null = null;
  /** Last transform written. */
  private placed = '';
  /** Right-to-left container: the default side is the left of the pointer (mirrored). */
  rtl = false;

  constructor() {
    this.el = document.createElement('div');
    this.el.className = 'rgl-tooltip';
    this.el.setAttribute('role', 'tooltip');
    // Hover tooltips repeat what keyboard and screen-reader users hear through the live region; hidden ones stay out of the tree.
    this.el.setAttribute('aria-hidden', 'true');
  }

  show(ctx: TooltipContext, options: TooltipOptions, bounds: { width: number; height: number }, activeSeries?: string): void {
    if (!options.customContent) {
      if (options.render) {
        // A string from the custom renderer is inserted as HTML, unescaped: the host must return trusted
        // markup (escape data and user text) or an element. The built-in content below escapes its text.
        const out = options.render(ctx);
        if (out === null) return this.hide();
        if (typeof out === 'string') this.setHtml(out);
        else {
          this.el.replaceChildren(out);
          this.html = null;
          this.size = null;
        }
      } else {
        const html = defaultContent(ctx, options, activeSeries);
        if (html !== this.html) {
          this.setHtml(html);
          applyDataStyles(this.el);
        }
      }
    } else this.size = null;
    if (!this.open) {
      this.el.toggleAttribute('data-open', true);
      this.el.removeAttribute('aria-hidden');
      this.open = true;
      // Opening can change the measured size (display rules on data-open).
      this.size = null;
    }
    this.position(ctx.x, ctx.y, options, bounds);
  }

  private setHtml(html: string): void {
    if (html === this.html) return;
    this.el.innerHTML = html;
    this.html = html;
    this.size = null;
  }

  /** Forgets the measured size and content (e.g. after a theme or font change). */
  invalidate(): void {
    this.html = null;
    this.size = null;
  }

  position(x: number, y: number, options: TooltipOptions, bounds: { width: number; height: number }): void {
    // Measuring forces a synchronous layout: only after the content changed.
    if (!this.size) this.size = { w: this.el.offsetWidth || 160, h: this.el.offsetHeight || 60 };
    const { w, h } = this.size;
    const gap = 12;
    const placement = options.placement ?? (options.anchor === 'mark' ? 'top' : this.rtl ? 'left' : 'right');
    let left = x;
    let top = y;
    switch (placement) {
      case 'top':
        left = x - w / 2;
        top = y - h - gap;
        break;
      case 'bottom':
        left = x - w / 2;
        top = y + gap;
        break;
      case 'left':
        left = x - w - gap;
        top = y - h / 2;
        break;
      default:
        left = x + gap;
        top = y - h / 2;
    }
    // Flip / clamp inside the chart.
    if (left + w > bounds.width) left = placement === 'right' ? x - w - gap : bounds.width - w - 2;
    if (left < 0) left = placement === 'left' ? x + gap : 2;
    if (top < 0) top = placement === 'top' ? y + gap : 2;
    if (top + h > bounds.height) top = Math.max(2, bounds.height - h - 2);
    const t = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
    if (t !== this.placed) {
      this.el.style.transform = t;
      this.placed = t;
    }
  }

  hide(): void {
    if (!this.open) return;
    this.open = false;
    this.el.removeAttribute('data-open');
    this.el.setAttribute('aria-hidden', 'true');
  }

  get isOpen(): boolean {
    return this.open;
  }
}

function defaultContent(ctx: TooltipContext, options: TooltipOptions, active?: string): string {
  let items = [...ctx.items];
  if (options.sort === 'asc') items.sort((a, b) => (a.value ?? 0) - (b.value ?? 0));
  else if (options.sort === 'desc') items.sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
  items = items.filter((i) => i.formattedValue !== '' || i.value !== null);
  const header = ctx.axisLabel ? `<div class="rgl-tooltip-header">${escape(ctx.axisLabel)}</div>` : '';
  const rows = items
    .map(
      (i) =>
        `<div class="rgl-tooltip-row" ${i.seriesId === active && items.length > 1 ? 'data-active' : ''}><span class="rgl-tooltip-swatch" data-rgl-bg="${escape(i.color)}"></span><span class="rgl-tooltip-label">${escape(i.label ?? i.seriesLabel)}</span><span class="rgl-tooltip-value">${escape(i.formattedValue)}</span></div>`,
    )
    .join('');
  return header + rows;
}
