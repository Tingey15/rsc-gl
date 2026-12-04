import type { ColorScheme } from './colors';
import type { PatternsMode } from '../marks/pattern';

/** Visual constants for non-data chrome (axes, grid, text, tooltips). */
export interface ChartTheme {
  scheme: ColorScheme;
  fontFamily: string;
  fontSize: number;
  titleFontSize: number;
  textColor: string;
  mutedTextColor: string;
  /** Axis lines and the zero line. The defaults keep 3:1 contrast on the theme's background. */
  axisColor: string;
  gridColor: string;
  backgroundColor: string;
  tooltipBackground: string;
  tooltipText: string;
  tooltipBorder: string;
  focusRing: string;
  /**
   * Text of hidden (toggled off) legend entries, which are also struck through. The defaults keep
   * 3:1 contrast on the theme's background. Falls back to `mutedTextColor`.
   */
  disabledTextColor?: string;
  /** Opacity applied to non-highlighted marks while something is highlighted. */
  fadeOpacity: number;
  /**
   * Pattern fills handed out to filled series: 'auto' gives each series (or pie slice) the next pattern along
   * with its color, a list sets the order, 'none' (default) draws plain fills. `ChartOptions.patterns` wins.
   */
  patterns?: PatternsMode;
}

const FONT = 'Inter, system-ui, sans-serif';

export const LIGHT_THEME: ChartTheme = {
  scheme: 'light',
  fontFamily: FONT,
  fontSize: 12,
  titleFontSize: 16,
  textColor: '#2b2b2e',
  mutedTextColor: '#6b6b73',
  axisColor: '#86868f',
  gridColor: 'rgba(0, 0, 0, 0.09)',
  backgroundColor: 'transparent',
  tooltipBackground: 'rgba(255, 255, 255, 0.97)',
  tooltipText: '#1d1d1f',
  tooltipBorder: 'rgba(0, 0, 0, 0.12)',
  focusRing: '#2f6fed',
  disabledTextColor: '#86868f',
  fadeOpacity: 0.2,
};

export const DARK_THEME: ChartTheme = {
  scheme: 'dark',
  fontFamily: FONT,
  fontSize: 12,
  titleFontSize: 16,
  textColor: '#e6e6ea',
  mutedTextColor: '#a0a0aa',
  axisColor: '#7a7a84',
  gridColor: 'rgba(255, 255, 255, 0.1)',
  backgroundColor: 'transparent',
  tooltipBackground: 'rgba(32, 32, 36, 0.97)',
  tooltipText: '#f2f2f5',
  tooltipBorder: 'rgba(255, 255, 255, 0.14)',
  focusRing: '#6d9cff',
  disabledTextColor: '#7a7a84',
  fadeOpacity: 0.2,
};

/** A color scheme, or 'auto' to follow the operating system's light / dark setting (`prefers-color-scheme`). */
export type ColorSchemeOption = ColorScheme | 'auto';

/** The chart's `theme` option: overrides of the built-in theme, or a color scheme ('auto' follows the system). */
export type ThemeOption = Partial<ChartTheme> | ColorSchemeOption;

const DARK_QUERY = '(prefers-color-scheme: dark)';

type MediaWindow = { matchMedia?: (query: string) => MediaQueryList };
const defaultWindow = (): MediaWindow | undefined => (typeof window !== 'undefined' ? (window as MediaWindow) : undefined);

/** The system color scheme: 'dark' when `prefers-color-scheme: dark` matches; 'light' otherwise and without a window (server rendering, workers). */
export function systemColorScheme(win: MediaWindow | undefined = defaultWindow()): ColorScheme {
  try {
    return win?.matchMedia?.(DARK_QUERY).matches ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

/**
 * The scheme a chart asks for: a `theme` given as a scheme name wins, then `colorScheme`, then 'light'.
 * May be 'auto'; see `resolveColorScheme`.
 */
export function requestedColorScheme(colorScheme: ColorSchemeOption | undefined, theme?: ThemeOption): ColorSchemeOption {
  return typeof theme === 'string' ? theme : (colorScheme ?? 'light');
}

/** A concrete scheme: 'auto' becomes the system's (light on the server). */
export function resolveColorScheme(scheme: ColorSchemeOption | undefined, theme?: ThemeOption, win?: MediaWindow): ColorScheme {
  const s = requestedColorScheme(scheme, theme);
  return s === 'auto' ? systemColorScheme(win ?? defaultWindow()) : s;
}

/**
 * Calls `onChange` with the new scheme whenever the system switches between light and dark.
 * Returns a function that stops listening (a no-op without `matchMedia`).
 */
export function watchColorScheme(onChange: (scheme: ColorScheme) => void, win: MediaWindow | undefined = defaultWindow()): () => void {
  let mq: MediaQueryList | undefined;
  try {
    mq = win?.matchMedia?.(DARK_QUERY);
  } catch {
    mq = undefined;
  }
  if (!mq) return () => {};
  const q = mq;
  const handler = (e: { matches: boolean }) => onChange(e.matches ? 'dark' : 'light');
  if (typeof q.addEventListener === 'function') q.addEventListener('change', handler);
  else q.addListener?.(handler);
  return () => {
    if (typeof q.removeEventListener === 'function') q.removeEventListener('change', handler);
    else q.removeListener?.(handler);
  };
}

/**
 * The theme for a scheme with overrides. `scheme` may be 'auto' (the system's scheme; light on the server), and
 * `overrides` may itself be a scheme name, which then picks the scheme.
 */
export function getTheme(scheme: ColorSchemeOption, overrides?: ThemeOption): ChartTheme {
  const base = resolveColorScheme(scheme, overrides) === 'dark' ? DARK_THEME : LIGHT_THEME;
  return typeof overrides === 'object' && overrides ? { ...base, ...overrides } : { ...base };
}

/** Named stroke dash patterns (px). */
export const LINE_TYPES: Record<string, number[]> = {
  solid: [],
  dashed: [7, 4],
  dotted: [2, 3],
  dotDash: [2, 3, 7, 4],
  shortDash: [3, 4],
  longDash: [11, 4],
  twoDash: [5, 2, 11, 2],
};

export type LineType = keyof typeof LINE_TYPES | number[];

export const resolveLineType = (t: LineType | undefined): number[] => (Array.isArray(t) ? t : LINE_TYPES[t ?? 'solid'] ?? []);

/** Named stroke widths (px). */
export const LINE_WIDTHS: Record<string, number> = { XS: 1, S: 1.5, M: 2, L: 3, XL: 4 };
export type LineWidth = keyof typeof LINE_WIDTHS | number;
export const resolveLineWidth = (w: LineWidth | undefined, fallback = 2): number =>
  typeof w === 'number' ? w : w ? LINE_WIDTHS[w] ?? fallback : fallback;

/** Named symbol sizes (px diameter). */
export const SYMBOL_SIZES: Record<string, number> = { XS: 6, S: 8, M: 10, L: 12, XL: 16 };
export type SymbolSize = keyof typeof SYMBOL_SIZES | number;
export const resolveSymbolSize = (s: SymbolSize | undefined, fallback = 10): number =>
  typeof s === 'number' ? s : s ? SYMBOL_SIZES[s] ?? fallback : fallback;

/** Responsive size tier from the chart's shorter side. */
export function sizeTier(width: number): 'S' | 'M' | 'L' {
  return width < 400 ? 'S' : width < 800 ? 'M' : 'L';
}
