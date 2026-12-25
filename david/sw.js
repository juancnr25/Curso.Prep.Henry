/* David · service worker (offline-first). Sube VERSION en cada despliegue. */
const VERSION = 'david-v3.4.0';
const SHELL = ['./', './index.html', './manifest.webmanifest', './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png', './icons/logo.svg', './vendor/katex/katex.min.js', './vendor/katex/katex.min.css'];
const API = /(generativelanguage\.googleapis\.com|api\.groq\.com)/;
const CDN = /(fonts\.googleapis\.com|fonts\.gstatic\.com)/;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

// Solo borra cachés antiguos de David: el resto de apps del repo comparten este origen.
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const old = (await caches.keys()).filter((k) => k.startsWith('david-') && k !== VERSION), now = await caches.open(VERSION);
    for (const k of old) {
      // Conserva las librerías pesadas ya descargadas (lector de PDF, diagramas) para que sigan sin conexión.
      const c = await caches.open(k);
      for (const r of await c.keys()) if (r.url.includes('/vendor/') && !(await now.match(r))) { const res = await c.match(r); if (res) await now.put(r, res); }
      await caches.delete(k);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (API.test(url.host)) return;
  if (CDN.test(url.host)) {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok || res.type === 'opaque') { const cp = res.clone(); caches.open(VERSION).then((c) => c.put(req, cp)); }
      return res;
    })));
    return;
  }
  if (url.origin !== self.location.origin) return;
  if (url.pathname.endsWith('/version.json')) return; // siempre fresco desde la red
  // Red primero para la página (actualizaciones al instante), caché si no hay conexión.
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then((res) => {
      const cp = res.clone(); caches.open(VERSION).then((c) => c.put('./index.html', cp)); return res;
    }).catch(() => caches.match('./index.html')));
    return;
  }
  e.respondWith(caches.match(req).then((hit) => {
    const net = fetch(req).then((res) => { if (res.ok) { const cp = res.clone(); caches.open(VERSION).then((c) => c.put(req, cp)); } return res; }).catch(() => hit);
    return hit || net;
  }));
});
