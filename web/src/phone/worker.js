// The service worker. It runs beside the page, also while the game is closed.
// The build adds two constants above, see plugin.ts:
//   VERSION  a different one for every build
//   FILES    the scripts and styles of this build
//
// The page itself always comes from the server, so nobody ever plays an old
// version. Only files with a hash in their name are answered from the store,
// because they never change. Everything else is none of its business: the API,
// live data and the map go straight to the server.

const prefix = 'truck-dispatch-';
const store = prefix + VERSION;
const offline = '/offline.html';
const icon = '/icons/icon-192.png';
const badge = '/icons/badge-96.png';

self.addEventListener('install', (event) => {
  self.skipWaiting(); // it answers with nothing old, so there is no reason to wait
  event.waitUntil(caches.open(store).then((cache) => cache.addAll([offline, icon, badge, ...FILES])));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    // A page that is still open may need files of the version before, which the server no longer has.
    const old = (await caches.keys()).filter((name) => name.startsWith(prefix) && name !== store);
    await Promise.all(old.slice(0, -1).map((name) => caches.delete(name)));
    await self.registration.navigationPreload?.enable();
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (request.mode === 'navigate' && !/^\/(api|tiles|healthz)(\/|$)/.test(url.pathname)) event.respondWith(page(event));
  else if (url.pathname.startsWith('/assets/')) event.respondWith(file(request));
});

/** The page from the server, or a friendly one if there is no connection or the game is just being updated. */
async function page(event) {
  try {
    const answer = (await event.preloadResponse) ?? (await fetch(event.request));
    if (![502, 503, 504].includes(answer.status)) return answer;
  } catch { /* no connection */ }
  return (await caches.match(offline)) ?? Response.error();
}

async function file(request) {
  const known = await caches.match(request, { ignoreVary: true });
  if (known) return known;
  const answer = await fetch(request);
  if (answer.status === 200) {
    const copy = answer.clone();
    caches.open(store).then((cache) => cache.put(request, copy)).catch(() => {}); // a full disk must not stop the game
  }
  return answer;
}
