/*
 * Lightweight COOP/COEP helper for static hosting (e.g., GitHub Pages).
 * Enables crossOriginIsolated / SharedArrayBuffer for multi-threaded WASM
 * while using `credentialless` so cross-origin model weights still load.
 */
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.cache === 'only-if-cached' && req.mode !== 'same-origin') {
    return;
  }

  // Only rewrite same-origin responses so third-party CDN/Hugging Face fetches stay untouched
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) {
    return;
  }

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.status === 0 || res.type === 'opaque') return res;
        const headers = new Headers(res.headers);
        headers.set('Cross-Origin-Embedder-Policy', 'credentialless');
        headers.set('Cross-Origin-Opener-Policy', 'same-origin');
        headers.set('Cross-Origin-Resource-Policy', 'cross-origin');
        return new Response(res.body, {
          status: res.status,
          statusText: res.statusText,
          headers,
        });
      })
      .catch((err) => {
        throw err;
      }),
  );
});
