/**
 * Text width estimates for layout without a canvas (server-side rendering).
 * Per-character widths (in ems) approximate common UI sans-serif fonts, so a
 * server-rendered chart lays out within a few pixels of the browser.
 */
const NARROW = new Set("il.,'|!:;`ijl");
const SEMI = new Set('frtI()[]{}" -/\\');
const WIDE = new Set('mwMW@%');

function charEm(ch: string): number {
  if (ch === ' ') return 0.28;
  if (NARROW.has(ch)) return 0.27;
  if (SEMI.has(ch)) return 0.36;
  if (WIDE.has(ch)) return 0.86;
  if (ch >= '0' && ch <= '9') return 0.57;
  if (ch >= 'A' && ch <= 'Z') return 0.66;
  if (ch >= 'a' && ch <= 'z') return 0.53;
  // CJK and other full-width characters.
  const code = ch.codePointAt(0) ?? 0;
  if (code >= 0x2e80) return 1;
  return 0.6;
}

/** Estimated advance width of `text` at `fontSize` px (bold text is about 6% wider). */
export function estimateTextWidth(text: string, fontSize: number, bold = false): number {
  let em = 0;
  for (const ch of text) em += charEm(ch);
  return em * fontSize * (bold ? 1.06 : 1);
}
