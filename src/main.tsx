import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import {ErrorBoundary} from './components/ErrorBoundary.tsx';
import './index.css';

// Register our unified offline PWA + COOP/COEP service worker.
// In top-level production contexts (e.g., installed PWA / GitHub Pages), reload once after activation
// so crossOriginIsolated activates for multi-threaded WASM while keeping preview iframes safe.
if (
  typeof window !== 'undefined' &&
  'serviceWorker' in navigator &&
  window.self === window.top
) {
  const reloadFlag = 'lms_coi_reloaded_v2';
  registerSW({
    immediate: true,
    onRegisteredSW(_swUrl, reg) {
      if (!import.meta.env.PROD || window.crossOriginIsolated || !reg) return;
      if (reg.active && !navigator.serviceWorker.controller && !sessionStorage.getItem(reloadFlag)) {
        sessionStorage.setItem(reloadFlag, '1');
        window.location.reload();
      }
      reg.addEventListener('updatefound', () => {
        const worker = reg.installing;
        worker?.addEventListener('statechange', () => {
          if (
            worker.state === 'activated' &&
            !window.crossOriginIsolated &&
            !sessionStorage.getItem(reloadFlag)
          ) {
            sessionStorage.setItem(reloadFlag, '1');
            window.location.reload();
          }
        });
      });
    },
  });
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary scope="Speechdesk">
    <App />
  </ErrorBoundary>,
);
