const CACHE_NAME = "prime-mobile-app-v1";
const CORE_ASSETS = [
  "/app",
  "/css/enterprise.css",
  "/js/core-sdk.js",
  "/js/mobile-app.js"
];

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS).catch(() => {}))
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET" || req.url.includes("/api/") || req.url.includes("/ws/")) {
    return;
  }
  event.respondWith(
    fetch(req).catch(() => caches.match(req))
  );
});
