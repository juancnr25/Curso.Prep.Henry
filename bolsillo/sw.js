// Bolsillo · service worker. Sube VERSION (igual que APP_VERSION en nucleo.js) en cada despliegue.
const VERSION = '2.6.0', CACHE = 'bolsillo-v' + VERSION;
const SHELL = ['./', 'app.css', 'nucleo.js', 'xlsx.js', 'app.js', 'manifest.webmanifest', 'vendor/supabase.js',
  'icons/icon-96.png', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
  'fonts/ibm-plex-sans-latin-400-normal.woff2', 'fonts/ibm-plex-sans-latin-500-normal.woff2', 'fonts/ibm-plex-sans-latin-600-normal.woff2',
  'fonts/ibm-plex-sans-latin-700-normal.woff2', 'fonts/jetbrains-mono-latin-500-normal.woff2', 'fonts/jetbrains-mono-latin-700-normal.woff2'];
// "reload" salta la caché HTTP de GitHub Pages: así la versión nueva no guarda archivos viejos
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('bolsillo-v') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('message', (e) => { if (e.data === 'SKIP') self.skipWaiting(); else if (e.data === 'version' && e.ports[0]) e.ports[0].postMessage(VERSION); });
self.addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url);
  // Vouchers compartidos desde Yape, Plin o la galería (Android: Compartir → Bolsillo). Pueden ser varios.
  if (req.method === 'POST' && url.pathname.endsWith('/share-target')) {
    e.respondWith((async () => {
      try {
        const fs = (await req.formData()).getAll('voucher'), c = await caches.open('bolsillo-share');
        await Promise.all(fs.map((f, i) => c.put(`./shared-${Date.now()}-${i}`, new Response(f, { headers: { 'content-type': f.type || 'image/jpeg' } }))));
      } catch (err) { /* se abre la app igual */ }
      return Response.redirect('./?go=shared', 303);
    })());
    return;
  }
  if (req.method !== 'GET' || url.origin !== location.origin || url.searchParams.has('t')) return;
  // Todo sale de la copia de esta versión: abre al instante aunque el wifi esté colgado, y nunca mezcla archivos de dos versiones
  const clave = req.mode === 'navigate' ? './' : req;
  e.respondWith(caches.open(CACHE).then((c) => c.match(clave, { ignoreSearch: true })).then((hit) => hit || fetch(req)));
});

// Avisos push (iPhone y Android con la PWA instalada)
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { title: 'Bolsillo', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Bolsillo', { body: d.body || '', tag: d.tag || undefined, icon: 'icons/icon-192.png', badge: 'icons/icon-96.png', data: { url: d.url || './' } }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || './', self.registration.scope).href;
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then((cs) => {
    for (const c of cs) { if (c.url.startsWith(self.registration.scope)) { c.navigate(url); return c.focus(); } }
    return clients.openWindow(url);
  }));
});
