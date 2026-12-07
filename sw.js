// Route Runner service worker: keeps the app usable offline and reuses map tiles you have already viewed.
// Map tiles follow the OpenStreetMap tile policy: no prefetching; a tile is reused while fresh
// (server max-age, or 7 days if none), refreshed when online, and an old copy is used only when offline.
const APP = 'rr-app-v3', TILES = 'rr-tiles-v1', LIBS = 'rr-libs-v1', MAX_TILES = 4000;
const SHELL = ['./', './index.html', './manifest.webmanifest', './trips.json', './icon-192.png', './icon-512.png',
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(APP).then(c => Promise.all(SHELL.map(u => c.add(u).catch(() => {})))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('rr-app-') && k !== APP).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

function freshFor(res) {
  const cc = res.headers.get('cache-control') || '';
  if (/no-cache|no-store/.test(cc)) return 0;
  const m = cc.match(/max-age=(\d+)/);
  return m ? +m[1] * 1000 : 7 * 864e5;
}
async function tile(req) {
  const cache = await caches.open(TILES);
  const hit = await cache.match(req);
  if (hit) {
    const at = +hit.headers.get('x-rr-at') || 0, ttl = +hit.headers.get('x-rr-ttl') || 0;
    if (Date.now() - at < ttl) return hit;
  }
  try {
    const res = await fetch(req);
    if (res.ok) {
      const body = await res.clone().blob(), h = new Headers(res.headers);
      h.set('x-rr-at', String(Date.now())); h.set('x-rr-ttl', String(freshFor(res)));
      await cache.put(req, new Response(body, { status: 200, headers: h }));
      trim(cache);
    }
    return res;
  } catch (err) {
    if (hit) return hit;
    throw err;
  }
}
let trimming = false;
async function trim(cache) {
  if (trimming) return; trimming = true;
  try { const ks = await cache.keys(); for (let i = 0; i < ks.length - MAX_TILES; i++) await cache.delete(ks[i]); }
  finally { trimming = false; }
}
self.addEventListener('fetch', e => {
  const req = e.request; if (req.method !== 'GET') return;
  const u = new URL(req.url);
  if (u.hostname === 'tile.openstreetmap.org') return e.respondWith(tile(req));
  if (u.hostname === 'routing.openstreetmap.de') return; // routes always come live from the server
  if (u.hostname === 'cdnjs.cloudflare.com' || u.hostname.endsWith('fonts.googleapis.com') || u.hostname === 'fonts.gstatic.com') {
    return e.respondWith(caches.open(LIBS).then(async c => (await c.match(req)) || (await caches.match(req)) ||
      fetch(req).then(r => { if (r.ok || r.type === 'opaque') c.put(req, r.clone()); return r; })));
  }
  if (u.origin === location.origin) {
    // the app itself: newest version when online, saved copy when offline
    return e.respondWith(fetch(req).then(r => { if (r.ok) { const cp = r.clone(); caches.open(APP).then(c => c.put(req, cp)); } return r; })
      .catch(() => caches.match(req, { ignoreSearch: true }).then(r => r || caches.match('./index.html'))));
  }
});
