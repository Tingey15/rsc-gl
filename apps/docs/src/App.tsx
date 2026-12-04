import { Component, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChartsEngineProvider, setReducedMotionPolicy, systemPrefersReducedMotion } from '@rsc-gl/react';
import { RenderEngine } from '@rsc-gl/core';
import { BACKEND_LABELS, isD3, SITE_BACKENDS, SiteContext, type SiteBackend, type SiteSettings } from './components/docs';
import { ROUTES, type RouteDef } from './routes';
import { stripBase, withBase } from './base';

function usePath() {
  const [path, setPath] = useState(() => stripBase(location.pathname));
  useEffect(() => {
    const on = () => setPath(stripBase(location.pathname));
    window.addEventListener('popstate', on);
    return () => window.removeEventListener('popstate', on);
  }, []);
  return path;
}

export function navigate(to: string) {
  history.pushState(null, '', withBase(to));
  window.dispatchEvent(new PopStateEvent('popstate'));
  window.scrollTo({ top: 0 });
}

/** Intercept same-origin link clicks for client-side navigation. */
function useLinkInterception() {
  useEffect(() => {
    const on = (e: MouseEvent) => {
      const a = (e.target as HTMLElement).closest('a');
      if (!a || e.metaKey || e.ctrlKey || e.shiftKey || a.target === '_blank') return;
      const href = a.getAttribute('href');
      if (!href || !href.startsWith('/') || href.startsWith('//')) return;
      e.preventDefault();
      navigate(stripBase(href));
    };
    document.addEventListener('click', on);
    return () => document.removeEventListener('click', on);
  }, []);
}

/** A page whose code failed to load (offline, or an old chunk after a redeploy): offer a reload instead of a blank app. */
class PageBoundary extends Component<{ title: string; children: ReactNode }, { error: Error | null }> {
  override state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="page-loading" role="alert">
        <p>Couldn't load {this.props.title}. Check your connection, then reload the page.</p>
        <button className="btn" data-primary onClick={() => location.reload()}>
          Reload page
        </button>
      </div>
    );
  }
}

/** `pageKey` changes whenever the page content remounts (route, backend, motion setting). */
function Toc({ pageKey }: { pageKey: string }) {
  const [items, setItems] = useState<{ id: string; text: string; level: number }[]>([]);
  const [active, setActive] = useState('');
  const jumped = useRef('');
  useEffect(() => {
    const scan = () => {
      const hs = [...document.querySelectorAll<HTMLElement>('.content [data-toc]')];
      setItems(hs.map((h) => ({ id: h.id, text: h.firstChild?.textContent ?? '', level: h.dataset.level === '3' ? 3 : 2 })));
      // A deep link (#section) can only scroll once the page's code has loaded and rendered it.
      const id = decodeURIComponent(location.hash.slice(1));
      const target = id && jumped.current !== `${pageKey}#${id}` ? document.getElementById(id) : null;
      if (target) {
        jumped.current = `${pageKey}#${id}`;
        target.scrollIntoView();
      }
    };
    const t = setTimeout(scan, 50);
    // Pages load on demand: scan again when the page replaces the loading placeholder.
    const content = document.querySelector('.content');
    const mo = new MutationObserver(scan);
    if (content) mo.observe(content, { childList: true });
    return () => {
      clearTimeout(t);
      mo.disconnect();
    };
  }, [pageKey]);
  useEffect(() => {
    const on = () => {
      let cur = '';
      for (const it of items) {
        const el = document.getElementById(it.id);
        if (el && el.getBoundingClientRect().top < 120) cur = it.id;
      }
      setActive(cur);
    };
    window.addEventListener('scroll', on, { passive: true });
    on();
    return () => window.removeEventListener('scroll', on);
  }, [items]);
  if (!items.length) return <aside className="toc" />;
  return (
    <aside className="toc">
      <div className="toc-title">Contents</div>
      {items.map((it) => (
        <a key={it.id} href={`#${it.id}`} data-active={active === it.id} style={{ paddingLeft: it.level === 3 ? 22 : 10 }}>
          {it.text}
        </a>
      ))}
    </aside>
  );
}

function Fps() {
  const [fps, setFps] = useState(0);
  useEffect(() => {
    let raf = 0;
    let frames = 0;
    let last = performance.now();
    const tick = (now: number) => {
      frames++;
      if (now - last > 500) {
        setFps(Math.round((frames * 1000) / (now - last)));
        frames = 0;
        last = now;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  return (
    <span className="pill fps-pill" title="Page frame rate">
      {fps} fps
    </span>
  );
}

export function App() {
  const path = usePath();
  useLinkInterception();
  const [scheme, setScheme] = useState<'light' | 'dark'>(() => (localStorageGet('scheme') as 'light' | 'dark') ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  // `?backend=webgl2` (or any site backend) overrides the saved choice for this visit without saving it; browser tests use it.
  const [urlBackend] = useState<SiteBackend | null>(() => {
    const q = new URLSearchParams(location.search).get('backend');
    return q && Object.hasOwn(BACKEND_LABELS, q) ? (q as SiteBackend) : null;
  });
  const [backend, setBackend] = useState<SiteBackend>(() => {
    if (urlBackend) return urlBackend;
    const saved = localStorageGet('backend');
    return saved && Object.hasOwn(BACKEND_LABELS, saved) ? (saved as SiteBackend) : 'auto';
  });
  const [activeBackend, setActiveBackend] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  // Phone layout: the sidebar is a drawer opened from the menu button.
  const [menuOpen, setMenuOpen] = useState(false);
  // The sticky header (status banner + top bar) wraps on narrow screens; publish its height for the layout.
  const headerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const set = () => document.documentElement.style.setProperty('--header-h', `${el.offsetHeight}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => setMenuOpen(false), [path]);
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMenuOpen(false);
    window.addEventListener('keydown', onKey);
    // Keep the page behind the drawer from scrolling.
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [menuOpen]);
  // Charts honour the OS reduced-motion setting; the docs let readers override it.
  const reducedMotion = useMemo(() => systemPrefersReducedMotion(), []);
  const [forceMotion, setForceMotion] = useState(() => localStorageGet('motion') === 'force');
  setReducedMotionPolicy(forceMotion ? 'ignore' : 'respect');
  useEffect(() => localStorageSet('motion', forceMotion ? 'force' : 'system'), [forceMotion]);

  useEffect(() => {
    document.documentElement.dataset.theme = scheme;
    localStorageSet('scheme', scheme);
  }, [scheme]);
  useEffect(() => {
    if (backend !== urlBackend) localStorageSet('backend', backend);
  }, [backend, urlBackend]);

  const route = ROUTES.find((r) => r.path === path) ?? ROUTES.find((r) => r.path === '/')!;
  const site: SiteSettings = useMemo(
    () => ({ scheme, backend, setScheme, setBackend, activeBackend, reportBackend: setActiveBackend, gpuOnly: route.gpuOnly, support: route.support }),
    [scheme, backend, activeBackend, route],
  );

  const Comp = route.component;
  const pageKey = `${route.path}|${backend}|${forceMotion}`;
  const groups = useMemo(() => {
    const g = new Map<string, RouteDef[]>();
    for (const r of ROUTES) {
      if (query && !r.title.toLowerCase().includes(query.toLowerCase())) continue;
      if (!g.has(r.group)) g.set(r.group, []);
      g.get(r.group)!.push(r);
    }
    return g;
  }, [query]);

  // The pill shows what the site's engine resolved to for the current choice (the same engine every chart below uses;
  // engines from earlier choices and the D3 page's pinned charts have their own and are ignored).
  useEffect(() => {
    const engine = RenderEngine.get({ backends: SITE_BACKENDS, prefer: backend === 'auto' ? undefined : backend });
    setActiveBackend(engine.backend);
    const t = setInterval(() => setActiveBackend(engine.backend), 500);
    return () => clearInterval(t);
  }, [backend]);

  return (
    <SiteContext.Provider value={site}>
      <ChartsEngineProvider backends={SITE_BACKENDS} prefer={backend === 'auto' ? undefined : backend}>
        <div className="site-header" ref={headerRef}>
          <div className="status-banner" role="note" aria-label="Project status">
            <span>
              <strong>This project is no longer actively maintained.</strong> The code and documentation remain available for
              reference, but no further updates are planned.
            </span>
          </div>
          <header className="topbar">
            <button
              className="icon-btn menu-btn"
              onClick={() => setMenuOpen((o) => !o)}
              aria-expanded={menuOpen}
              aria-controls="docs-nav"
              aria-label={menuOpen ? 'Close navigation' : 'Open navigation'}
            >
              <span className="menu-icon" data-open={menuOpen} aria-hidden>
                <span />
                <span />
                <span />
              </span>
            </button>
            <a className="brand" href={withBase('/')}>
              <span className="brand-logo" aria-hidden />
              RSC-GL Charts
            </a>
            <span className="version">v0.1 · preview</span>
            <span className="topbar-spacer" />
            <input className="search" placeholder="Search docs…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search documentation" />
            <span className="pill" data-ok={!!activeBackend} title="Renderer in use">
              {activeBackend ? (BACKEND_LABELS[activeBackend as SiteBackend] ?? activeBackend.toUpperCase()) : isD3(backend) ? 'D3…' : 'GPU…'}
            </span>
            {reducedMotion && (
              <button
                className="pill"
                data-ok={forceMotion}
                onClick={() => setForceMotion((f) => !f)}
                title="Your operating system asks apps to reduce motion, so charts skip their animations. Click to animate anyway."
              >
                {forceMotion ? 'Animations: on' : 'Reduced motion: animate anyway?'}
              </button>
            )}
            <Fps />
            <BackendSwitch backend={backend} setBackend={setBackend} className="seg topbar-seg" />
            <BackendSelect backend={backend} setBackend={setBackend} className="backend-select topbar-select" />
            <button className="icon-btn" onClick={() => setScheme(scheme === 'dark' ? 'light' : 'dark')} aria-label="Toggle dark mode">
              {scheme === 'dark' ? '☀' : '☾'}
            </button>
          </header>
        </div>
        <div className="shell">
          {menuOpen && <div className="nav-backdrop" onClick={() => setMenuOpen(false)} aria-hidden />}
          <nav className="sidebar" id="docs-nav" data-open={menuOpen} aria-label="Documentation">
            {/* On phones the topbar has no room for these, so the drawer carries them. */}
            <div className="drawer-tools">
              <input className="search" placeholder="Search docs…" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search documentation" />
              <BackendSelect backend={backend} setBackend={setBackend} className="backend-select" />
            </div>
            {[...groups].map(([group, routes]) => (
              <div className="nav-group" key={group}>
                <div className="nav-title">{group}</div>
                {routes.map((r) => (
                  <a
                    key={r.path}
                    className="nav-link"
                    href={withBase(r.path)}
                    aria-current={r.path === route.path ? 'page' : undefined}
                    onPointerEnter={() => r.component.preload()}
                    onFocus={() => r.component.preload()}
                  >
                    {r.title}
                    {r.badge && (
                      <span className="badge" data-kind={r.badge.toLowerCase()}>
                        {r.badge}
                      </span>
                    )}
                  </a>
                ))}
              </div>
            ))}
          </nav>
          <main className="content" key={pageKey}>
            <PageBoundary title={route.title}>
              <Suspense
                fallback={
                  <div className="page-loading" role="status">
                    Loading {route.title}…
                  </div>
                }
              >
                <Comp />
              </Suspense>
            </PageBoundary>
          </main>
          <Toc pageKey={pageKey} />
        </div>
      </ChartsEngineProvider>
    </SiteContext.Provider>
  );
}


const BACKEND_TITLES: Record<SiteBackend, string> = {
  auto: 'Best available GPU backend',
  webgpu: 'WebGPU',
  webgl2: 'WebGL2',
  'd3-svg': 'D3, drawing SVG elements (no GPU)',
  'd3-canvas': 'D3, painting a 2D canvas (no GPU)',
};

const GPU_CHOICES: SiteBackend[] = ['auto', 'webgpu', 'webgl2'];
const D3_CHOICES: SiteBackend[] = ['d3-svg', 'd3-canvas'];

/** Wide screens: one button per renderer, GPU choices and D3 choices in two groups. */
function BackendSwitch({ backend, setBackend, className }: { backend: SiteBackend; setBackend: (b: SiteBackend) => void; className: string }) {
  const button = (b: SiteBackend) => (
    <button key={b} aria-pressed={backend === b} onClick={() => setBackend(b)} title={BACKEND_TITLES[b]}>
      {BACKEND_LABELS[b]}
    </button>
  );
  return (
    <div className={className} role="group" aria-label="Renderer">
      {GPU_CHOICES.map(button)}
      <span className="seg-divider" aria-hidden />
      {D3_CHOICES.map(button)}
    </div>
  );
}

/** Narrower screens and the phone drawer: the same choice as a compact select. */
function BackendSelect({ backend, setBackend, className }: { backend: SiteBackend; setBackend: (b: SiteBackend) => void; className: string }) {
  return (
    <label className={className}>
      <span>Renderer</span>
      <select value={backend} onChange={(e) => setBackend(e.target.value as SiteBackend)}>
        <optgroup label="GPU">
          {GPU_CHOICES.map((b) => (
            <option key={b} value={b}>
              {BACKEND_LABELS[b]}
            </option>
          ))}
        </optgroup>
        <optgroup label="D3 (no GPU)">
          {D3_CHOICES.map((b) => (
            <option key={b} value={b}>
              {BACKEND_LABELS[b]}
            </option>
          ))}
        </optgroup>
      </select>
    </label>
  );
}

function localStorageGet(k: string): string | null {
  try {
    return localStorage.getItem(`rscgl-docs-${k}`);
  } catch {
    return null;
  }
}

function localStorageSet(k: string, v: string) {
  try {
    localStorage.setItem(`rscgl-docs-${k}`, v);
  } catch {
    /* storage unavailable */
  }
}
