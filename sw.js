// Service worker: caches the whole app so it opens with no internet. The server fills in BUILD and ASSETS,
// so every code change automatically refreshes the cache. API calls are never cached.
const BUILD = '3e2c9672e0';
const ASSETS = ["/", "/css/app.css", "/icons/app.ico", "/icons/icon-192.png", "/icons/icon-512.png", "/icons/icon-maskable-512.png", "/icons/icon.svg", "/index.html", "/js/app.js", "/js/barcode.js", "/js/db.js", "/js/i18n.js", "/js/icons.js", "/js/receipt.js", "/js/scan.js", "/js/store.js", "/js/strings.js", "/js/sync.js", "/js/theme.js", "/js/util.js", "/js/views/customers.js", "/js/views/home.js", "/js/views/import.js", "/js/views/labels.js", "/js/views/repairs.js", "/js/views/reports.js", "/js/views/returns.js", "/js/views/sell.js", "/js/views/settings.js", "/js/views/shifts.js", "/js/views/stock.js", "/js/views/suppliers.js", "/js/views/warranty.js", "/manifest.webmanifest", "/config.js"];
const CACHE = 'pos-' + BUILD;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('pos-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  e.respondWith((async () => {
    const hit = await caches.match(r.mode === 'navigate' ? '/' : r, { ignoreSearch: true });
    if (hit) return hit;
    try { return await fetch(r); } catch (err) { return (await caches.match('/')) || Response.error(); }
  })());
});
