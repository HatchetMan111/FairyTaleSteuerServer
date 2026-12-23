/*
 * Service Worker für die Steuererklärung-Oberfläche.
 *
 * Cacht ausschließlich die App-Hülle (HTML, JS/CSS-Assets, Icons/Manifest) – niemals /api/*.
 * Finanzdaten bleiben damit grundsätzlich online; offline erscheint die zuletzt geladene Hülle.
 * Hinweis: Browser aktivieren Service Worker nur in sicheren Kontexten (HTTPS oder localhost).
 */
const CACHE = 'steuer-shell-v1';
const CORE = [
  '/',
  '/manifest.webmanifest',
  '/favicon.svg',
  '/favicon.png',
  '/apple-touch-icon.png',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
];
const OFFLINE_HTML =
  '<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Steuererklärung – offline</title></head><body><main><h1>Offline</h1><p>Die Oberfläche wurde noch nicht zwischengespeichert. Bitte verbinde dich erneut mit dem Server und lade die Seite neu.</p></main></body></html>';

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await Promise.allSettled(
        CORE.map(async (url) => {
          try {
            const res = await fetch(url, { cache: 'reload', credentials: 'same-origin' });
            if (res.ok) await cache.put(url, res);
          } catch {
            /* offline oder nicht erreichbar – Install darf trotzdem abschließen */
          }
        }),
      );
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith('steuer-shell-') && key !== CACHE)
          .map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }
  if (url.origin !== self.location.origin) return;
  // API-Aufrufe und Downloads niemals abfangen oder cachen.
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return;

  if (req.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const res = await fetch(req);
          if (res.ok) {
            const cache = await caches.open(CACHE);
            await cache.put('/', res.clone());
          }
          return res;
        } catch {
          const hit = await caches.match('/');
          return hit || new Response(OFFLINE_HTML, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
        }
      })(),
    );
    return;
  }

  if (url.pathname.startsWith('/assets/') || CORE.includes(url.pathname)) {
    event.respondWith(
      (async () => {
        const cached = await caches.match(req);
        if (cached) return cached;
        try {
          const res = await fetch(req);
          if (res.ok && res.type === 'basic') {
            const cache = await caches.open(CACHE);
            await cache.put(req, res.clone());
          }
          return res;
        } catch {
          return new Response('', { status: 504, statusText: 'Offline' });
        }
      })(),
    );
  }
});
