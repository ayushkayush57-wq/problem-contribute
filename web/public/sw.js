/* Fincaploan service worker.
 * Scope is deliberately small and privacy-preserving:
 *  - caches ONLY the offline fallback page and static brand icons (never API responses, never account pages),
 *  - serves the offline page when a page navigation fails because the network is down,
 *  - shows generic push notifications (pushes carry no payload; nothing personal or financial transits the push service).
 * If this file never loads (unsupported browser, blocked), the site works exactly the same.
 */
const CACHE = 'fincaploan-shell-v1';
const SHELL = ['/offline.html', '/brand/icon-192.png', '/brand/icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || req.mode !== 'navigate') return; // only page navigations; everything else goes straight to the network
  event.respondWith(
    fetch(req).catch(() => caches.match('/offline.html').then((r) => r || new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain' } }))),
  );
});

self.addEventListener('push', (event) => {
  event.waitUntil(
    self.registration.showNotification('Fincaploan', {
      body: 'You have a new update. Open Fincaploan to read it.',
      icon: '/brand/icon-192.png',
      badge: '/brand/icon-192.png',
      tag: 'fincaploan-update',
      data: { url: '/account/notifications' },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || '/account/notifications';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) if ('focus' in c) { c.navigate(target); return c.focus(); }
      return self.clients.openWindow(target);
    }),
  );
});
