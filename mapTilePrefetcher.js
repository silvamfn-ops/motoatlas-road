const TILES_CACHE_NAME = 'motoatlas-road-tiles-v1';

function lon2tile(lon, zoom) {
  return Math.floor(((lon + 180) / 360) * Math.pow(2, zoom));
}

function lat2tile(lat, zoom) {
  const rad = (lat * Math.PI) / 180;
  return Math.floor(
    ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * Math.pow(2, zoom)
  );
}

/**
 * Generates unique OSM tile URLs along a polyline corridor (zoom 13 & zoom 15)
 * capped safely to avoid overloading public tile servers.
 */
export function buildCorridorTileUrls(polyline = [], maxTiles = 140) {
  if (!Array.isArray(polyline) || polyline.length === 0) return [];

  const urls = [];
  const seen = new Set();
  const subdomains = ['a', 'b', 'c'];

  // Sample points every ~2.5 km along polyline
  const sampled = [];
  let prev = null;
  for (let i = 0; i < polyline.length; i++) {
    const pt = polyline[i];
    if (!Array.isArray(pt) || pt.length < 2) continue;
    if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) > 0.022 || i === polyline.length - 1) {
      sampled.push(pt);
      prev = pt;
    }
  }

  const zooms = [13, 15];
  for (const z of zooms) {
    const radius = z === 13 ? 1 : 0;
    for (const [lat, lon] of sampled) {
      const cx = lon2tile(lon, z);
      const cy = lat2tile(lat, z);
      for (let dx = -radius; dx <= radius; dx++) {
        for (let dy = -radius; dy <= radius; dy++) {
          const x = cx + dx;
          const y = cy + dy;
          const key = `${z}/${x}/${y}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const sub = subdomains[(x + y) % subdomains.length];
          urls.push(`https://${sub}.tile.openstreetmap.org/${z}/${x}/${y}.png`);
          if (urls.length >= maxTiles) return urls;
        }
      }
    }
  }
  return urls;
}

export async function prefetchCorridorTiles(polyline = [], onProgress) {
  if (typeof caches === 'undefined' || !Array.isArray(polyline) || polyline.length === 0) {
    return { total: 0, cached: 0 };
  }

  const urls = buildCorridorTileUrls(polyline, 140);
  if (urls.length === 0) return { total: 0, cached: 0 };

  const cache = await caches.open(TILES_CACHE_NAME);
  let completed = 0;
  let newlyFetched = 0;

  // Fetch in small batches of 4 to stay polite to OSM tile servers
  const batchSize = 4;
  for (let i = 0; i < urls.length; i += batchSize) {
    const batch = urls.slice(i, i + batchSize);
    await Promise.all(
      batch.map(async (url) => {
        try {
          const existing = await cache.match(url);
          if (!existing) {
            const res = await fetch(url, { mode: 'no-cors' });
            if (res) {
              await cache.put(url, res);
              newlyFetched++;
            }
          }
        } catch {
          // Ignore individual tile failures
        } finally {
          completed++;
        }
      })
    );
    if (typeof onProgress === 'function') {
      onProgress(Math.round((completed / urls.length) * 100), completed, urls.length);
    }
  }

  return { total: urls.length, cached: completed, newlyFetched };
}
