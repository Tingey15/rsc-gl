import { DEFAULT_MESSAGES } from '../i18n/messages';

/** Pointer, wheel and display helpers shared by the 2D chart and its plugins. */

/** How the wheel may zoom: 'always', only with focus or Ctrl / ⌘ ('focus'), or never ('off'). */
export type WheelMode = 'always' | 'focus' | 'off';

/** The wheel option of the zoom plugin as a mode: `true` and undefined mean 'focus', `false` 'off'. */
export function wheelMode(option: boolean | 'always' | 'focus' | undefined): WheelMode {
  if (option === false) return 'off';
  if (option === 'always') return 'always';
  return 'focus';
}

/**
 * What a wheel event over a zoomable chart does: 'zoom', 'hint' (pass through to the page and show the
 * "hold Ctrl to zoom" hint) or 'pass' (pass through quietly). In 'focus' mode a plain wheel zooms only
 * while the chart has focus (it was clicked or tabbed to); Ctrl or ⌘ (and trackpad pinch, which arrives
 * as Ctrl + wheel) always zooms.
 */
export function wheelDecision(mode: WheelMode, state: { focused: boolean; ctrlKey: boolean; metaKey: boolean }): 'zoom' | 'hint' | 'pass' {
  if (mode === 'off') return 'pass';
  if (mode === 'always' || state.ctrlKey || state.metaKey || state.focused) return 'zoom';
  return 'hint';
}

/** Wheel delta in pixels (line and page modes scaled to roughly what a pixel-mode wheel reports). */
export function wheelPixels(e: { deltaY: number; deltaMode?: number }): number {
  return e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1);
}

/** Pointer movement (px) after which a press is a drag, not a click. */
export const CLICK_SLOP = 4;

/**
 * Tells clicks from drags: a `click` that ends a press which moved more than `CLICK_SLOP` px, a drag a
 * plugin consumed (pan, marquee) or a multi-touch gesture is skipped, so item and axis click handlers
 * do not fire at the end of a drag.
 */
export class ClickGuard {
  private x0 = 0;
  private y0 = 0;
  private moved = 0;
  private suppress = false;

  /** A press starts (client coordinates). */
  down(x: number, y: number): void {
    this.x0 = x;
    this.y0 = y;
    this.moved = 0;
    this.suppress = false;
  }

  /** The pressed pointer moved. */
  move(x: number, y: number): void {
    this.moved = Math.max(this.moved, Math.hypot(x - this.x0, y - this.y0));
  }

  /** A plugin consumed a drag, or a gesture (pinch, cancelled pointer) happened: skip the next click. */
  consume(): void {
    this.suppress = true;
  }

  /** The press ended. */
  up(): void {
    if (this.moved > CLICK_SLOP) this.suppress = true;
  }

  /** Called from the click handler: true when this click ends a drag and must be ignored. */
  takeClick(): boolean {
    const s = this.suppress;
    this.suppress = false;
    return s;
  }
}

/**
 * Calls `onChange` whenever the device pixel ratio of `win` changes (the window moved to another screen,
 * browser zoom). The media query is re-armed for the new ratio after each change. Returns a function that
 * stops listening.
 */
export function watchPixelRatio(win: (Window & typeof globalThis) | null | undefined, onChange: (dpr: number) => void): () => void {
  if (!win || typeof win.matchMedia !== 'function') return () => {};
  let mq: MediaQueryList | null = null;
  let stopped = false;
  const handler = () => {
    if (stopped) return;
    arm();
    onChange(win.devicePixelRatio || 1);
  };
  const disarm = () => {
    if (!mq) return;
    if (typeof mq.removeEventListener === 'function') mq.removeEventListener('change', handler);
    else mq.removeListener?.(handler);
    mq = null;
  };
  const arm = () => {
    disarm();
    try {
      mq = win.matchMedia(`(resolution: ${win.devicePixelRatio || 1}dppx)`);
    } catch {
      mq = null;
      return;
    }
    if (typeof mq.addEventListener === 'function') mq.addEventListener('change', handler);
    else mq.addListener?.(handler);
  };
  arm();
  return () => {
    stopped = true;
    disarm();
  };
}

/** True on Apple platforms, where ⌘ is the zoom modifier shown in hints. */
export function isApplePlatform(nav: Navigator | undefined = typeof navigator !== 'undefined' ? navigator : undefined): boolean {
  if (!nav) return false;
  const p = (nav as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ?? nav.platform ?? '';
  return /mac|iphone|ipad|ipod/i.test(p);
}

/** Text of the hint shown when a plain wheel scrolls past an unfocused zoomable chart (`hint` localizes it). */
export function wheelHintText(apple = isApplePlatform(), hint: (key: string) => string = DEFAULT_MESSAGES.wheelHint): string {
  return hint(apple ? '⌘' : 'Ctrl');
}
