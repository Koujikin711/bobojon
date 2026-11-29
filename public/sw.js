const CACHE = "bobojon-v10";
const ASSETS = ["/manifest.webmanifest", "/icon-192.png", "/icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(ASSETS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET") return;
  if (url.origin !== self.location.origin) return;
  if (
    url.pathname.startsWith("/snapshot") ||
    url.pathname.startsWith("/sync") ||
    url.pathname.startsWith("/health") ||
    url.pathname.startsWith("/discovery") ||
    url.pathname.startsWith("/server-redirect") ||
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/downloads") ||
    url.pathname.endsWith(".zip") ||
    url.pathname.endsWith(".cmd") ||
    url.pathname.endsWith(".apk") ||
    url.pathname.endsWith(".exe") ||
    url.pathname.startsWith("/nb") ||
    url.pathname.startsWith("/pos") ||
    url.pathname.startsWith("/app") ||
    url.pathname.startsWith("/laptop") ||
    url.pathname.startsWith("/windows") ||
    url.pathname.startsWith("/monoblock") ||
    url.pathname.startsWith("/pos-download") ||
    url.pathname.startsWith("/terminal") ||
    url.pathname.startsWith("/android") ||
    url.pathname.startsWith("/apk") ||
    url.pathname === "/install" ||
    url.pathname === "/go"
  ) {
    return;
  }
  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (res.ok && res.type === "basic" && !res.redirected) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(event.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(event.request)),
  );
});
