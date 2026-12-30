/// <reference lib="webworker" />
import {CacheableResponsePlugin} from 'workbox-cacheable-response';
import {ExpirationPlugin} from 'workbox-expiration';
import {cleanupOutdatedCaches, precacheAndRoute} from 'workbox-precaching';
import {registerRoute} from 'workbox-routing';
import {CacheFirst} from 'workbox-strategies';
import {keepSharedFiles} from './utils/sharedFiles';

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{url: string; revision: string | null}>;
};

const RUNTIME_CACHE = 'lms-runtimes-v1';

self.skipWaiting();
self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = new URL(self.registration.scope).href;
  event.waitUntil(
    self.clients.matchAll({type: 'window', includeUncontrolled: true}).then((clients) => {
      for (const client of clients) {
        if ('focus' in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    }),
  );
});

// Android's share menu sends the files here. The page then picks them up.
self.addEventListener('fetch', (event) => {
  const {request} = event;
  if (request.method !== 'POST' || request.url !== new URL('share', self.registration.scope).href) return;
  event.respondWith(
    keepSharedFiles(request).then((outcome) =>
      Response.redirect(new URL(`?shared=${outcome}`, self.registration.scope).href, 303),
    ),
  );
});

cleanupOutdatedCaches();

function withIsolationHeaders(res: Response): Response {
  if (
    res.status === 0 ||
    res.status === 204 ||
    res.status === 205 ||
    res.status === 304 ||
    res.type === 'opaque'
  ) {
    return res;
  }
  const headers = new Headers(res.headers);
  headers.set('Cross-Origin-Embedder-Policy', 'credentialless');
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Cross-Origin-Resource-Policy', 'cross-origin');
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

// In production top-level contexts (installed PWA / GitHub Pages), register this fetch handler FIRST
// so every same-origin response (precached, runtime-cached, or fresh) carries COOP/COEP headers.
// That unlocks SharedArrayBuffer & multi-threaded WASM both online and offline.
if (import.meta.env.PROD) {
  self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;
    if (req.cache === 'only-if-cached' && req.mode !== 'same-origin') return;
    const url = new URL(req.url);
    if (url.origin !== self.location.origin) return;

    event.respondWith(
      (async () => {
        const isRuntime =
          url.pathname.includes('/ort/') || url.pathname.includes('/ant-web/') || url.pathname.includes('/wllama');
        const cached = await caches.match(req, {ignoreSearch: req.mode === 'navigate'});
        if (cached) {
          return withIsolationHeaders(cached);
        }
        try {
          const res = await fetch(req);
          if (isRuntime && res.ok) {
            const cache = await caches.open(RUNTIME_CACHE);
            cache.put(req, res.clone()).catch(() => {});
          }
          return withIsolationHeaders(res);
        } catch {
          if (req.mode === 'navigate') {
            // It is saved with its version behind a question mark
            const shell = await caches.match('index.html', {ignoreSearch: true});
            if (shell) return withIsolationHeaders(shell);
          }
          throw new Error('Network unavailable and asset not cached.');
        }
      })(),
    );
  });
}

precacheAndRoute(self.__WB_MANIFEST || []);

// Runtime cache for local ONNX/Ant WASM runtimes (dev fallback when PROD listener above isn't active)
if (!import.meta.env.PROD) {
  registerRoute(
    ({url}) =>
      url.origin === self.location.origin &&
      (url.pathname.includes('/ort/') || url.pathname.includes('/ant-web/')),
    new CacheFirst({
      cacheName: RUNTIME_CACHE,
      plugins: [
        new CacheableResponsePlugin({statuses: [0, 200]}),
        new ExpirationPlugin({maxEntries: 60, maxAgeSeconds: 60 * 60 * 24 * 365}),
      ],
    }),
  );
}

// Cache Google Fonts stylesheets and font binaries for offline typography parity
registerRoute(
  ({url}) =>
    url.origin === 'https://fonts.googleapis.com' || url.origin === 'https://fonts.gstatic.com',
  new CacheFirst({
    cacheName: 'lms-fonts-v1',
    plugins: [
      new CacheableResponsePlugin({statuses: [0, 200]}),
      new ExpirationPlugin({maxEntries: 20, maxAgeSeconds: 60 * 60 * 24 * 365}),
    ],
  }),
);
