import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { stripBase } from './base';
// Self-hosted UI font (no external font service).
import '@fontsource-variable/inter';
import './styles.css';

// After a redeploy, an open tab may ask for page chunks that no longer exist: reload once to
// pick up the new build (the flag stops a reload loop when the network itself is down).
window.addEventListener('vite:preloadError', (e) => {
  try {
    if (sessionStorage.getItem('chunk-reload')) return;
    sessionStorage.setItem('chunk-reload', '1');
  } catch {
    return;
  }
  e.preventDefault();
  location.reload();
});
window.addEventListener('load', () => setTimeout(() => sessionStorage.removeItem('chunk-reload'), 10_000));

// StrictMode mounts everything twice in development, which would distort the
// benchmark's timings; the benchmark page opts out when loaded directly.
const strict = !stripBase(window.location.pathname).startsWith('/benchmark');
createRoot(document.getElementById('root')!).render(
  strict ? (
    <StrictMode>
      <App />
    </StrictMode>
  ) : (
    <App />
  ),
);
