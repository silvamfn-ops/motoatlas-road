const CACHE_NAME = 'motoatlas-road-shell-v2.1.0';
const TILES_CACHE_NAME = 'motoatlas-road-tiles-v2';
const APP_SHELL = [
  './',
  './index.html',
  './manifest.json',
  './icon.svg',
  './icon-squircle-512.png',
  './apple-touch-icon.png',
  './icon-192.png',
  './icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== CACHE_NAME && k !== TILES_CACHE_NAME)
          .map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  // Cache-first for OpenFreeMap glyphs/vector tiles & OpenTopoMap Carta Militar raster tiles
  if (
    url.hostname.endsWith('tile.openstreetmap.org') ||
    url.hostname.endsWith('tile.opentopomap.org') ||
    url.hostname.includes('openfreemap.org')
  ) {
    event.respondWith(
      caches.open(TILES_CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;
        try {
          const netRes = await fetch(request);
          if (netRes && (netRes.status === 200 || netRes.type === 'opaque')) {
            cache.put(request, netRes.clone()).catch(() => {});
          }
          return netRes;
        } catch {
          return cached || Response.error();
        }
      })
    );
    return;
  }

  if (
    url.hostname.includes('supabase.co') ||
    url.hostname.includes('project-osrm.org') ||
    url.hostname.includes('overpass-api.de') ||
    url.hostname.includes('open-meteo.com') ||
    url.hostname.includes('googleapis.com')
  ) {
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      const networkFetch = fetch(request)
        .then((response) => {
          if (response && response.status === 200 && url.origin === self.location.origin) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
          }
          return response;
        })
        .catch(() => cached);

      return cached || networkFetch;
    })
  );
});
