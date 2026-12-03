// Speedly — service worker : l'appli s'ouvre même avec un réseau capricieux.
const CACHE = 'speedly-v3.1.0';
const FILES = [
  './', 'index.html', 'ecran.html', 'manette.html', 'manifest.webmanifest',
  'css/common.css', 'css/ecran.css', 'css/manette.css',
  'js/data.js', 'js/profile.js', 'js/net.js', 'js/audio.js', 'js/ecran.js', 'js/manette.js',
  'js/games/index.js', 'js/games/sabre/data.js', 'js/games/sabre/duel.js', 'js/games/sabre/host.js', 'js/games/carrace/track.js', 'js/games/carrace/models.js', 'js/games/carrace/race.js',
  'vendor/three.module.min.js', 'vendor/peerjs.min.js', 'vendor/qrcode.js',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png', 'icons/apple-touch-icon.png',
];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// Réseau d'abord (pour avoir les mises à jour), cache en secours
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(
    fetch(e.request).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }))
  );
});
