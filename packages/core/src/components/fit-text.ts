/**
 * `text` cut with an ellipsis to fit `max` px in the context's current font, or '' when not even one character
 * fits. Canvas `fillText`'s own `maxWidth` squeezes the glyphs instead, and the SVG renderer ignores it.
 */
export function fitText(g: { measureText(text: string): { width: number } }, text: string, max: number): string {
  if (max <= 0) return '';
  if (g.measureText(text).width <= max) return text;
  // Whole characters, so an emoji or other astral character is never split in half.
  const chars = Array.from(text);
  let lo = 0;
  let hi = chars.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (g.measureText(`${chars.slice(0, mid).join('')}…`).width <= max) lo = mid;
    else hi = mid - 1;
  }
  return lo ? `${chars.slice(0, lo).join('').trimEnd()}…` : '';
}
