// Henix service worker.
//
// Offline use is limited on purpose. Kept on the phone:
//  * the app's static files (content-hashed, so they never go stale) and the offline page;
//  * a copy of two staff screens: the counter (/counter: product list and prices, shown with a
//    "prices and stock from <time>" warning when offline) and the saved-on-this-phone list
//    (/offline). The copy is refreshed every time the screen opens online and is deleted when
//    someone reaches the login page (log out, session ended).
// Every other screen needs the internet. Never cached: customer pages and links (/c, /o, /q, /v,
// /trip, /shop), /api (sales and payments are sent by the page itself, see lib/offline-queue.ts),
// and anything not listed above. Sales entered offline live in IndexedDB, not here.
const CACHE = "henix-v3";
const PAGES = "henix-pages-v1";
const OFFLINE = "/offline.html";
const KEEP_PAGES = ["/counter", "/offline"];
const NEVER = /^\/(c|o|q|v|trip|api|shop|login|auth|invite|supplier)(\/|$)/;

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll([OFFLINE, "/logo.svg", "/icon.svg", "/icons/icon-192.png"])).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== PAGES).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener("message", (e) => {
  if (e.data === "forget-pages") e.waitUntil(caches.delete(PAGES));
});

// Keep the static files a cached screen needs, so it also opens when the phone saw it only once.
async function keepAssets(html) {
  const urls = [...new Set((html.match(/\/_next\/static\/[^"'\s)\\]+/g) || []))].slice(0, 200);
  const c = await caches.open(CACHE);
  await Promise.all(urls.map(async (u) => { if (!(await c.match(u))) { try { await c.add(u); } catch { /* best effort */ } } }));
}

// Network first. On a very slow connection (no answer in 8 s) the saved copy is shown meanwhile;
// the page itself warns that its prices and stock are from an older time.
async function pageNetworkFirst(req, path, store) {
  const saved = await caches.match(path, { cacheName: PAGES });
  const net = fetch(req).then(async (res) => {
    const type = res.headers.get("content-type") || "";
    // only a real copy of the screen: not a redirect to the login page, not an error, not ?done=…
    if (store && res.ok && !res.redirected && type.includes("text/html") && new URL(res.url).pathname === path) {
      const copy = res.clone();
      const c = await caches.open(PAGES);
      await c.put(path, copy.clone());
      copy.text().then(keepAssets).catch(() => {});
    }
    return res;
  });
  if (!saved) return net.catch(() => caches.match(OFFLINE));
  const slow = new Promise((r) => setTimeout(() => r(saved), 8000));
  return Promise.race([net.catch(() => saved), slow]);
}

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (NEVER.test(url.pathname)) {
    if (req.mode === "navigate") e.respondWith(fetch(req).catch(() => caches.match(OFFLINE)));
    return;
  }
  if (req.mode === "navigate") {
    if (KEEP_PAGES.includes(url.pathname)) { e.respondWith(pageNetworkFirst(req, url.pathname, url.search === "")); return; }
    e.respondWith(fetch(req).catch(() => caches.match(OFFLINE)));
    return;
  }
  if (url.pathname.startsWith("/_next/static/")) {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return res;
    })));
  }
});
