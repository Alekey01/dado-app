// La app funciona sin internet: se guarda completa al instalarla.
// Cambia VERSION al modificar cualquier archivo de app/.
const VERSION = 'dado-v10';
const ARCHIVOS = [
  './',
  'index.html',
  'estilo.css',
  'smp.js',
  'app.js',
  'manifest.webmanifest',
  'icono.svg',
  'icono-192.png',
  'icono-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(ARCHIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Primero la red (así llegan los cambios); sin red, lo guardado.
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  // El firmware y su versión, siempre de la red: no se guardan.
  if (new URL(e.request.url).pathname.includes('/firmware/')) return;
  e.respondWith(
    fetch(e.request)
      .then((r) => {
        if (r.ok && new URL(e.request.url).origin === location.origin) {
          const copia = r.clone();
          caches.open(VERSION).then((c) => c.put(e.request, copia));
        }
        return r;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true })),
  );
});
