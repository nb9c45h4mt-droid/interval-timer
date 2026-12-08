const PREFIX = `interval-timer:${self.registration.scope}:`;
const CACHE = `${PREFIX}v1`;
const FILES = [
  './', './index.html', './style.css', './app.js', './timing.js', './sound.js', './player.js',
  './manifest.webmanifest', './icon-180.png', './icon-192.png', './icon-512.png',
];
const ASSETS = new Set(FILES.map(file => new URL(file, self.registration.scope).href));
const ENTRY = new URL('./index.html', self.registration.scope).href;
const ROOT = new URL(self.registration.scope);

self.addEventListener('install', event => {
  const requests = [...ASSETS].map(url => new Request(url, { cache: 'reload' }));
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(requests)));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(PREFIX) && key !== CACHE).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', event => {
  if (event.data === 'activate-update') event.waitUntil(self.skipWaiting());
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== ROOT.origin) return;
  url.search = '';
  const entryPage = event.request.mode === 'navigate' && (url.href === ROOT.href || url.href === ENTRY);
  if (!entryPage && !ASSETS.has(url.href)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(entryPage ? ENTRY : url.href);
    return cached || fetch(event.request);
  })());
});
