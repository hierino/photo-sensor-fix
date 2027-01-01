/* Makes the page work offline: newest version when online, last seen version when not, or when the signal is too weak to answer soon. */
const CACHE = 'dust', PATIENCE = 3000, FILES = ['./', 'index.html', 'jpeg.js', 'patterns.js', 'dust.js', 'learn.js', 'changes.js', 'worker.js', 'zip.js', 'manifest.webmanifest', 'icon-180.png', 'icon-512.png'];
addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => skipWaiting())));
addEventListener('activate', e => e.waitUntil(clients.claim()));
addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(registration.scope)) return;
  const saved = () => caches.match(e.request, { ignoreSearch: true });
  const fresh = fetch(e.request, { cache: 'no-cache' }).then(async r => {
    if (r.ok) { const copy = r.clone(); await caches.open(CACHE).then(c => c.put(e.request, copy)).catch(() => {}); }
    return r;
  });
  e.waitUntil(fresh.catch(() => {}));                        // a slow answer still updates the saved copy for next time
  const late = new Promise(r => setTimeout(r, PATIENCE)).then(saved).then(r => r || fresh);
  e.respondWith(Promise.race([fresh, late]).catch(async () => (await saved()) || Response.error()));
});
