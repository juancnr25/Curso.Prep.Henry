// Sube la versión en cada despliegue para forzar la actualización del caché
const CACHE = 'reloj-flip-v5';
// Rutas relativas: funciona igual en Netlify (raíz) y en GitHub Pages (subcarpeta)
const ASSETS = [
  './', 'index.html', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png'
];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  // Solo borra cachés propios: el dominio github.io lo comparten otras apps
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('reloj-flip-') && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return;
  if (e.request.mode === 'navigate'){
    // Red primero para recibir actualizaciones; sin conexión usa la copia guardada
    e.respondWith(
      fetch(e.request).then(r => { const copia = r.clone(); caches.open(CACHE).then(c => c.put('index.html', copia)); return r; })
        .catch(() => caches.match('index.html'))
    );
    return;
  }
  e.respondWith(caches.match(e.request, { ignoreSearch:true }).then(r => r || fetch(e.request)));
});
// Al tocar el aviso de alarma, trae la ventana del reloj al frente
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type:'window', includeUncontrolled:true }).then(list => {
      const c = list.find(w => w.url.startsWith(self.registration.scope));
      return c ? c.focus() : self.clients.openWindow(self.registration.scope);
    })
  );
});
