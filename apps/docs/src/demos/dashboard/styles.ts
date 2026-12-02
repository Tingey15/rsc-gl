/** Scoped styles for the dashboard demo (kept with the demo so the page is self-contained). */
export const DASHBOARD_CSS = `
.dash { container-type: inline-size; background: var(--bg-soft); border: 1px solid var(--border); border-radius: var(--radius); padding: 16px; }
.dash-head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 10px; }
.content .dash-title, .dash-title { font-size: 20px; line-height: 1.3; margin: 0; letter-spacing: -0.01em; border: 0; padding: 0; }
.dash-meta { margin: 2px 0 0; color: var(--muted); font-size: 13px; }
.dash-tools { position: relative; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.dash-live { display: inline-flex; align-items: center; gap: 6px; border: 1px solid var(--border); background: var(--bg-elev); color: var(--text); padding: 5px 10px; border-radius: 8px; font: inherit; font-size: 13px; font-weight: 600; cursor: pointer; }
.dash-live[aria-pressed='true'] { color: var(--ok-text, #137046); border-color: color-mix(in srgb, #1f9d62 45%, transparent); }
.dash-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--muted); }
.dash-live[aria-pressed='true'] .dash-dot { background: #1f9d62; animation: dash-pulse 1.2s ease-in-out infinite; }
@keyframes dash-pulse { 50% { opacity: 0.35; } }
@media (prefers-reduced-motion: reduce) { .dash-live[aria-pressed='true'] .dash-dot { animation: none; } }
.dash-regions { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 14px; }
.dash-chip { display: inline-flex; align-items: center; gap: 6px; border: 1px solid var(--border); background: var(--bg-elev); color: var(--muted); padding: 3px 10px; border-radius: 999px; font: inherit; font-size: 13px; cursor: pointer; }
.dash-chip[aria-pressed='true'] { color: var(--text); border-color: color-mix(in srgb, var(--accent) 45%, var(--border)); background: var(--accent-soft); }
.dash-chip[aria-pressed='false'] .dash-swatch { opacity: 0.3; }
.dash-swatch { width: 10px; height: 10px; border-radius: 3px; }
/* Menu and status anchor to the toolbar's right edge, which stays on screen when the toolbar wraps on phones. */
.dash-export { position: static; }
.dash-menu { position: absolute; right: 0; top: calc(100% + 6px); z-index: 30; min-width: 210px; background: var(--bg-elev); border: 1px solid var(--border); border-radius: 10px; box-shadow: 0 10px 30px rgba(0, 0, 0, 0.18); padding: 4px; }
.dash-menu button { display: flex; width: 100%; justify-content: space-between; align-items: baseline; gap: 12px; border: 0; background: transparent; color: var(--text); font: inherit; font-size: 14px; padding: 7px 10px; border-radius: 6px; cursor: pointer; text-align: left; }
.dash-menu button:hover, .dash-menu button:focus-visible { background: var(--accent-soft); outline: none; }
.dash-menu small { color: var(--muted); font-size: 12px; }
.dash-status { position: absolute; right: 0; top: calc(100% + 6px); z-index: 25; width: min(340px, 100%); min-width: 240px; background: var(--bg-elev); border: 1px solid var(--border); border-radius: 10px; padding: 8px 10px; font-size: 12px; color: var(--muted); box-shadow: 0 6px 20px rgba(0, 0, 0, 0.12); }
.dash-progress { height: 4px; border-radius: 2px; background: var(--border); overflow: hidden; margin-bottom: 6px; }
.dash-progress > div { height: 100%; background: var(--accent); transition: width 0.15s; }
.dash-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 12px; margin-bottom: 12px; }
.dash-kpi, .dash-card { background: var(--bg-elev); border: 1px solid var(--border); border-radius: 10px; min-width: 0; }
.dash-kpi { padding: 12px 12px 6px; }
.dash-kpi-label { font-size: 12px; font-weight: 600; color: var(--muted); }
.dash-kpi-value { font-size: 24px; font-weight: 750; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; line-height: 1.3; }
.dash-kpi-delta { font-size: 12px; font-weight: 600; color: var(--bad-text, #b3303f); font-variant-numeric: tabular-nums; }
.dash-kpi-delta[data-up='true'] { color: var(--ok-text, #137046); }
.dash-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(280px, 100%), 1fr)); gap: 12px; }
.dash-card { padding: 12px 12px 8px; }
.dash-card[data-span='2'] { grid-column: span 2; }
@container (max-width: 620px) { .dash-card[data-span='2'] { grid-column: auto; } }
.dash-card header { margin-bottom: 6px; }
.content .dash-card h3, .dash-card h3 { font-size: 14px; line-height: 1.35; margin: 0; }
.dash-card header p { margin: 0; font-size: 12px; color: var(--muted); }
@media (max-width: 480px) { .dash { padding: 10px; } .dash-tools { width: 100%; } }
`;
