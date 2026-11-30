// Service worker for the offline copy: serves saved files first, online and offline.
// Requests marked X-Offline-Network (downloads and update checks) go to the network.
importScripts('offline-range.js');

// The same names as in offline.js. Each copy is kept apart by this folder's URL.
const ROOT = self.registration.scope;
const META = `offline ${ROOT}`;                    // holds the snapshot: which copy is current
const SNAPSHOT = new URL('offline-snapshot', ROOT).href;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (!['GET', 'HEAD'].includes(request.method) || request.headers.has('X-Offline-Network')) return;
  event.respondWith(fromCopy(request));
});

async function fromCopy(request) {
  const snapshot = await (await (await caches.open(META)).match(SNAPSHOT))?.json();
  const saved = snapshot && await (await caches.open(snapshot.cache)).match(request, { ignoreSearch: true });
  return saved ? self.OfflineRange(request, saved) : fetch(request);
}
