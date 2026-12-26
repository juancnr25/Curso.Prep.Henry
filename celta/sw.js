const VERSION = 'lector-v17';
const SHELL = ['./', 'index.html', 'manifest.webmanifest', 'importers.js?v=4', 'vendor/pdf.min.mjs', 'vendor/pdf.worker.min.mjs', 'vendor/fflate.mjs', 'vendor/freehand.js?v=1', 'sync.js?v=3', 'tex/grano.png?v=1', 'tex/manchas.png?v=1', 'tex/fibra.png?v=1', 'fonts/schibsted-grotesk-latin-wght-normal.woff2', 'fonts/literata-latin-400-normal.woff2', 'fonts/literata-latin-500-normal.woff2', 'fonts/literata-latin-600-normal.woff2', 'fonts/literata-latin-400-italic.woff2', 'fonts/eb-garamond-latin-400-normal.woff2', 'fonts/eb-garamond-latin-500-normal.woff2', 'fonts/eb-garamond-latin-400-italic.woff2', 'fonts/source-serif-4-latin-400-normal.woff2', 'fonts/source-serif-4-latin-600-normal.woff2', 'fonts/source-serif-4-latin-400-italic.woff2', 'fonts/atkinson-hyperlegible-latin-400-normal.woff2', 'fonts/atkinson-hyperlegible-latin-700-normal.woff2', 'fonts/atkinson-hyperlegible-latin-400-italic.woff2', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL.map(u => new Request(u, {cache:'reload'})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('lector-') && k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Fuentes de Google: guardar al primer uso para leer sin conexión
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    e.respondWith(caches.open(VERSION + '-fonts').then(async c => {
      const hit = await c.match(req);
      const net = fetch(req).then(r => { if (r.ok || r.type === 'opaque') c.put(req, r.clone()); return r; }).catch(() => hit);
      return hit || net;
    }));
    return;
  }
  if (url.origin !== location.origin) return;
  // Página: copia guardada primero, así abre al instante aunque la señal sea mala.
  // Las versiones nuevas llegan con este archivo (VERSION) y se usan en la siguiente apertura.
  if (req.mode === 'navigate') {
    if (!/\/(index\.html)?$/.test(url.pathname)) return;
    e.respondWith(caches.open(VERSION).then(c => c.match('index.html')).then(hit => hit || fetch(req)));
    return;
  }
  e.respondWith(caches.match(req).then(hit => hit || fetch(req)));
});
