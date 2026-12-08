const CACHE = "forms-v2";
const SHELL = ["./", "index.html", "manifest.webmanifest", "icon-192.png"];
self.addEventListener("install", e => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL))); });
self.addEventListener("activate", e => e.waitUntil(
  // 只清本站自己的舊快取（名稱以 forms- 開頭）；同一個網域下還有其他網站（例如文件掃描），不能動到它們的
  caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith("forms-") && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
// 先抓網路上最新的（每次都向伺服器確認有沒有新版，不用瀏覽器暫存的舊版）；沒網路時才用手機裡存的舊資料
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(new Request(e.request, { cache: "no-cache" })).then(r => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request)));
});
