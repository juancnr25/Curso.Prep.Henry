// Lienzo · service worker (sin conexión). Sube VERSION en cada despliegue.
const VERSION = 'lienzo-v4';
const SHELL = ['./', 'index.html', 'manifest.webmanifest', 'css/lienzo.css', 'fonts/archivo.woff2',
  ...['app', 'core', 'home', 'editor', 'firmas', 'anim', 'brush', 'gestures', 'shapes', 'retouch', 'looks', 'colorpanel', 'instruments', 'timelapse', 'imgproc'].map((f) => `src/${f}.js`),
  'vendor/perfect-freehand.mjs', 'vendor/gifenc.esm.js', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('lienzo-') && k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// Cada versión se sirve completa desde su propio caché: nunca mezcla el HTML de una con el código de otra.
// La versión nueva se descarga en segundo plano y entra al tocar «Actualizar» o al volver a abrir la app.
self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(caches.open(VERSION).then(async (c) => (await c.match(req.mode === 'navigate' ? 'index.html' : req, { ignoreSearch: true })) || fetch(req)));
});
