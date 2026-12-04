/**
 * Base styles for HTML chart chrome. Injected once per document or shadow root (see `injectStyles`).
 * Layout uses logical properties (start / end) so the chrome mirrors in right-to-left containers; the
 * plot's canvases stay left-to-right, since axes follow the data, not the reading direction.
 */
export const BASE_CSS = `
.rgl-root{position:relative;box-sizing:border-box;width:100%;height:100%;display:grid;font-family:var(--rgl-font);font-size:var(--rgl-font-size);color:var(--rgl-text);outline:none;min-width:0;min-height:0}
.rgl-root *{box-sizing:border-box}
.rgl-root:focus-visible{outline:2px solid transparent;outline-offset:2px;box-shadow:0 0 0 2px var(--rgl-focus)}
.rgl-title{grid-area:title;padding:2px 8px 6px;line-height:1.25}
.rgl-title-main{font-size:var(--rgl-title-size);font-weight:700}
.rgl-title-sub{color:var(--rgl-muted);margin-top:2px}
.rgl-plot{grid-area:plot;position:relative;min-width:0;min-height:0;overflow:hidden}
.rgl-plot canvas{position:absolute;left:0;top:0;width:100%;height:100%;display:block;direction:ltr}
.rgl-overlay{pointer-events:none}
.rgl-plot svg.rgl-d3-svg{position:absolute;left:0;top:0;width:100%;height:100%;display:block;overflow:hidden;direction:ltr}
.rgl-unsupported{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;padding:16px;text-align:center;font:14px/1.4 var(--rgl-font,system-ui,sans-serif);color:var(--rgl-muted,inherit);background:var(--rgl-unsupported-bg,transparent);border:1px dashed currentColor;border-radius:8px;z-index:6}
.rgl-unsupported strong{color:var(--rgl-text,inherit);font-weight:600}
.rgl-legend{grid-area:legend;display:flex;flex-wrap:wrap;gap:4px 14px;padding:6px 8px;align-content:flex-start;user-select:none}
.rgl-legend[data-vertical]{flex-direction:column;flex-wrap:nowrap;overflow:auto;max-height:100%}
.rgl-legend-title{font-weight:600;align-self:center;margin-inline-end:4px}
.rgl-legend[data-vertical] .rgl-legend-title{margin:0 0 2px}
.rgl-legend-item{display:inline-flex;align-items:center;gap:6px;cursor:default;padding:2px 4px;border-radius:4px;border:0;background:none;font:inherit;color:inherit;text-align:start;transition:opacity .15s}
.rgl-legend-item[data-toggleable]{cursor:pointer}
.rgl-legend-item[data-toggleable]:hover{background:var(--rgl-hover)}
.rgl-legend-item[data-hidden]{color:var(--rgl-disabled,var(--rgl-muted))}
.rgl-legend-item[data-hidden] .rgl-swatch{opacity:.38}
.rgl-legend-item[data-hidden] .rgl-legend-label{text-decoration:line-through}
.rgl-legend-item[data-faded]{opacity:.45}
.rgl-swatch{flex:none;display:inline-block}
.rgl-tooltip{position:absolute;left:0;top:0;pointer-events:none;z-index:5;min-width:120px;max-width:320px;padding:8px 10px;border-radius:8px;background:var(--rgl-tooltip-bg);color:var(--rgl-tooltip-text);border:1px solid var(--rgl-tooltip-border);box-shadow:0 6px 24px rgba(0,0,0,.14);font-size:12px;line-height:1.4;opacity:0;transform:translate3d(-9999px,0,0);transition:opacity .12s ease}
.rgl-tooltip[data-open]{opacity:1}
.rgl-tooltip-header{font-weight:600;margin-bottom:4px}
.rgl-tooltip-row{display:flex;align-items:center;gap:8px;white-space:nowrap}
.rgl-tooltip-row[data-active]{font-weight:600}
.rgl-tooltip-swatch{width:10px;height:10px;border-radius:3px;flex:none}
.rgl-tooltip-label{flex:1;overflow:hidden;text-overflow:ellipsis;color:var(--rgl-muted)}
.rgl-tooltip-value{font-variant-numeric:tabular-nums;font-weight:600}
.rgl-state{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:10px;color:var(--rgl-muted);z-index:4;pointer-events:none}
.rgl-spinner{width:28px;height:28px;border-radius:50%;border:3px solid var(--rgl-hover);border-top-color:var(--rgl-focus);animation:rgl-spin .8s linear infinite}
@keyframes rgl-spin{to{transform:rotate(360deg)}}
.rgl-sr{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
.rgl-focus{position:absolute;pointer-events:none;border:2px solid var(--rgl-focus);border-radius:6px;display:none;z-index:3}
.rgl-controls{position:absolute;inset-block-start:4px;inset-inline-end:4px;max-width:calc(100% - 8px);display:flex;flex-wrap:wrap;justify-content:flex-end;align-items:center;gap:4px;z-index:7;pointer-events:none}
.rgl-controls>*{pointer-events:auto}
.rgl-controls:empty{display:none}
.rgl-controls>.rgl-table-button{position:static;order:3}
.rgl-panel{position:absolute;inset:0;z-index:6;overflow:auto;padding:10px 12px;background:var(--rgl-tooltip-bg);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);color:var(--rgl-tooltip-text);border:1px solid var(--rgl-tooltip-border);border-radius:8px;font-size:12px;line-height:1.4}
.rgl-panel[hidden]{display:none}
.rgl-panel:focus-visible{outline:2px solid var(--rgl-focus);outline-offset:-2px}
.rgl-panel-title{font-weight:700;margin-bottom:6px}
.rgl-panel dl{display:grid;grid-template-columns:auto 1fr;gap:3px 12px;margin:0}
.rgl-panel dt{font-weight:600;white-space:nowrap}
.rgl-panel dd{margin:0}
.rgl-table table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}
.rgl-table caption{text-align:start;font-weight:700;padding:0 0 6px}
.rgl-table th,.rgl-table td{text-align:start;padding:3px 8px;border-bottom:1px solid var(--rgl-tooltip-border);white-space:nowrap}
.rgl-table thead th{position:sticky;top:-10px;background:var(--rgl-tooltip-bg)}
.rgl-table td{text-align:end}
.rgl-table-button{position:absolute;top:4px;inset-inline-end:4px;z-index:7;font:inherit;font-size:11px;padding:2px 8px;border-radius:6px;border:1px solid var(--rgl-tooltip-border);background:var(--rgl-tooltip-bg);color:var(--rgl-tooltip-text);cursor:pointer}
.rgl-table-button:focus-visible{outline:2px solid var(--rgl-focus);outline-offset:1px}
.rgl-table-button[hidden]{display:none}
.rgl-grad-v{display:inline-flex;flex-direction:column;align-items:center;gap:3px;font-size:11px}
.rgl-grad-end{font-size:11px;opacity:.75}
.rgl-grad-bar{width:120px;height:10px;border-radius:5px}
.rgl-grad-v .rgl-grad-bar{width:10px;height:110px}
.rgl-limit{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;display:inline-block;vertical-align:bottom}
.rgl-tb-text{font:600 11px var(--rgl-font);padding:0 6px}
.rgl3d-tip-head{font-weight:600;margin-bottom:4px;display:flex;align-items:center;gap:6px}
.rgl3d-tip-swatch{width:10px;height:10px;border-radius:3px}
.rgl3d-tip-row{display:flex;gap:14px;justify-content:space-between}
.rgl3d-tip-row>span{opacity:.7}
@media (prefers-reduced-motion: reduce){
.rgl-spinner{animation:none}
.rgl-tooltip,.rgl-legend-item{transition:none}
}
@media (forced-colors: active){
.rgl-root:focus-visible{outline:2px solid Highlight;outline-offset:2px;box-shadow:none}
.rgl-swatch,.rgl-tooltip-swatch{forced-color-adjust:none;outline:1px solid CanvasText}
.rgl-tooltip,.rgl-panel{border:1px solid CanvasText}
.rgl-focus{border-color:Highlight}
.rgl-legend-item[data-hidden]{color:GrayText}
}
`;

/** Style sheets already applied, per document or shadow root, by style id. */
const applied = new WeakMap<Document | ShadowRoot, Set<string>>();
/** Constructed sheets per document (a sheet can only be adopted by the document that made it, and its shadow roots). */
const sheets = new WeakMap<Document, Map<string, CSSStyleSheet>>();

const isDocument = (n: unknown): n is Document => !!n && (n as Node).nodeType === 9;
const isShadowRoot = (n: unknown): n is ShadowRoot => !!n && (n as Node).nodeType === 11 && 'host' in (n as object);

/**
 * The document or shadow root whose styles apply to `node`. A node not yet in a document (or shadow tree)
 * answers its owner document.
 */
export function styleRootOf(node: Node | Document): Document | ShadowRoot {
  if (isDocument(node)) return node;
  const root = node.getRootNode?.();
  if (isDocument(root) || isShadowRoot(root)) return root;
  return node.ownerDocument!;
}

/**
 * Adds `css` to the document or shadow root that holds `node`, once per root and `id`. Uses a constructed,
 * adopted style sheet where the browser supports it; otherwise a `<style>` element in that root (in the
 * document's head, or at the start of the shadow root), carrying `nonce` for a Content Security Policy.
 */
export function injectCss(node: Node | Document, id: string, css: string, nonce?: string): void {
  const root = styleRootOf(node);
  let ids = applied.get(root);
  if (!ids) applied.set(root, (ids = new Set()));
  if (ids.has(id)) return;
  ids.add(id);
  const doc = isDocument(root) ? root : root.ownerDocument;
  const win = doc.defaultView as (Window & { CSSStyleSheet?: typeof CSSStyleSheet }) | null;
  const Sheet = win?.CSSStyleSheet;
  const adoptable = 'adoptedStyleSheets' in root && Array.isArray((root as Document).adoptedStyleSheets) && !!Sheet && 'replaceSync' in Sheet.prototype;
  if (adoptable) {
    try {
      let byId = sheets.get(doc);
      if (!byId) sheets.set(doc, (byId = new Map()));
      let sheet = byId.get(id);
      if (!sheet) {
        sheet = new Sheet!();
        sheet.replaceSync(css);
        byId.set(id, sheet);
      }
      (root as Document).adoptedStyleSheets = [...(root as Document).adoptedStyleSheets, sheet];
      return;
    } catch {
      /* fall back to a <style> element */
    }
  }
  const style = doc.createElement('style');
  style.setAttribute('data-rsc-gl', id);
  if (nonce) style.setAttribute('nonce', nonce);
  style.textContent = css;
  if (isDocument(root)) (root.head ?? root.documentElement).appendChild(style);
  else root.insertBefore(style, root.firstChild);
}

/**
 * Adds the chart's base styles to the document or shadow root that holds `target` (once per root).
 * Charts call it themselves; call it for a container in a shadow root or another document before
 * showing chart markup there. `nonce` is set on the `<style>` element when one is needed (CSP).
 */
/**
 * Applies the dynamic styles markup carries as data attributes (`data-rgl-bg` → background, `data-rgl-maxw` → max-width in px)
 * through the CSSOM, so generated HTML needs no inline `style="…"` and a strict Content Security Policy needs no
 * `style-src-attr 'unsafe-inline'`.
 */
export function applyDataStyles(root: ParentNode): void {
  for (const el of root.querySelectorAll<HTMLElement>('[data-rgl-bg],[data-rgl-maxw]')) {
    const bg = el.getAttribute('data-rgl-bg');
    const maxw = el.getAttribute('data-rgl-maxw');
    if (bg !== null) el.style.background = bg;
    if (maxw !== null) el.style.maxWidth = `${maxw}px`;
    el.removeAttribute('data-rgl-bg');
    el.removeAttribute('data-rgl-maxw');
  }
}

export function injectStyles(target?: Node | Document, nonce?: string): void {
  const t = target ?? (typeof document !== 'undefined' ? document : undefined);
  if (t) injectCss(t, 'base', BASE_CSS, nonce);
}
