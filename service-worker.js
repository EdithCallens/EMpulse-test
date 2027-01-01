const CACHE_NAME = "empulse-v7-cache-4";

// Installeer en activeer direct zonder oude Firebase/data-calls te blokkeren
self.addEventListener("install", (event) => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// Network-first: haalt altijd de nieuwste versie op, valt terug op cache bij slecht bereik
self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  // Alleen eigen bestanden van de app cachen, geen Firebase-, Google- of CDN-verkeer.
  if (new URL(event.request.url).origin !== self.location.origin) return;
  event.respondWith(
    fetch(event.request, { cache: "no-cache" })
      .then((response) => {
        if (response.ok) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});
