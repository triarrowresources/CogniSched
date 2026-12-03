// CogniSched service worker: makes the app installable and quick to open.
// Account data (/api/*) is never cached, so a shared phone never shows someone else's tasks.
const VERSION = 'cognisched-v3.0.0';
const SHELL = ['/', '/index.html', '/manifest.webmanifest', '/icons/icon-192.png', '/icons/icon-512.png', '/brand-mark.svg', '/assets/study-library.webp'];
const LONG_LIVED = [/^\/assets\//, /^\/icons\//, /^\/mediapipe\//, /^\/models\//];
const CDN = ['https://cdn.jsdelivr.net', 'https://storage.googleapis.com'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(VERSION).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(key => key !== VERSION).map(key => caches.delete(key))))
    .then(() => self.clients.claim()));
});

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) (await caches.open(VERSION)).put(request, response.clone());
  return response;
}

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin === self.location.origin && url.pathname.startsWith('/api/')) return;     // always live
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.match('/index.html')));
    return;
  }
  if ((url.origin === self.location.origin && LONG_LIVED.some(pattern => pattern.test(url.pathname)))
    || CDN.some(origin => request.url.startsWith(origin))) {
    event.respondWith(cacheFirst(request));
  }
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clients => {
    const open = clients.find(client => client.url.startsWith(self.location.origin));
    if (open) return open.focus();
    return self.clients.openWindow('/#/focus');
  }));
});
