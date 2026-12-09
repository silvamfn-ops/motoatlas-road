export function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function formatManeuverDistance(meters) {
  if (meters == null || isNaN(meters)) return '--';
  if (meters < 30) return 'Agora';
  if (meters < 1000) {
    const rounded = Math.round(meters / 10) * 10;
    return `${rounded} m`;
  }
  return `${(meters / 1000).toFixed(1)} km`;
}

export function formatRemainingKm(meters) {
  if (meters == null || isNaN(meters)) return '--';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

export function formatEtaTime(remainingSeconds) {
  const now = new Date();
  const arrival = new Date(now.getTime() + Math.max(0, remainingSeconds || 0) * 1000);
  return arrival.toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' });
}

/**
 * Converte uma instrução OSRM numa descrição clara e curta em Português de Portugal.
 */
export function translateOsrmManeuver(step) {
  const m = step?.maneuver || {};
  const type = m.type || 'continue';
  const mod = m.modifier || '';
  const roadName = (step?.name || step?.ref || '').trim();
  const exitNum = m.exit;

  let shortAction = 'Seguir em frente';
  let iconKind = 'straight';

  if (type === 'depart') {
    shortAction = 'Iniciar marcha';
    iconKind = 'straight';
  } else if (type === 'arrive') {
    shortAction = 'Chegada ao destino';
    iconKind = 'arrive';
  } else if (type === 'roundabout' || type === 'rotary' || type === 'roundabout turn') {
    const exitLabel = exitNum ? `${exitNum}.ª saída` : 'saída';
    shortAction = `Rotunda: ${exitLabel}`;
    iconKind = 'roundabout';
  } else if (type === 'exit roundabout' || type === 'exit rotary') {
    shortAction = 'Sair da rotunda';
    iconKind = 'slight-right';
  } else if (type === 'fork') {
    if (mod.includes('left')) {
      shortAction = 'Manter à esquerda';
      iconKind = 'slight-left';
    } else {
      shortAction = 'Manter à direita';
      iconKind = 'slight-right';
    }
  } else if (type === 'off ramp' || type === 'on ramp') {
    if (mod.includes('left')) {
      shortAction = 'Saída à esquerda';
      iconKind = 'slight-left';
    } else {
      shortAction = 'Saída à direita';
      iconKind = 'slight-right';
    }
  } else if (mod === 'uturn') {
    shortAction = 'Inversão de marcha';
    iconKind = 'uturn';
  } else if (mod === 'sharp left') {
    shortAction = 'Curva fechada à esquerda';
    iconKind = 'sharp-left';
  } else if (mod === 'left') {
    shortAction = 'Virar à esquerda';
    iconKind = 'left';
  } else if (mod === 'slight left') {
    shortAction = 'Ligeiramente à esquerda';
    iconKind = 'slight-left';
  } else if (mod === 'sharp right') {
    shortAction = 'Curva fechada à direita';
    iconKind = 'sharp-right';
  } else if (mod === 'right') {
    shortAction = 'Virar à direita';
    iconKind = 'right';
  } else if (mod === 'slight right') {
    shortAction = 'Ligeiramente à direita';
    iconKind = 'slight-right';
  } else {
    shortAction = 'Seguir em frente';
    iconKind = 'straight';
  }

  return {
    shortAction,
    roadName,
    iconKind,
    exitNumber: exitNum || null,
  };
}

/**
 * Calcula a rota Turn-by-Turn completa via OSRM a partir dos waypoints da etapa.
 */
export async function buildTurnByTurnRouteFromWaypoints(waypoints = [], fallbackStage = null) {
  const validWps = (waypoints || []).filter(
    (w) => typeof Number(w.latitude) === 'number' && !isNaN(Number(w.latitude)) &&
           typeof Number(w.longitude) === 'number' && !isNaN(Number(w.longitude))
  );

  if (validWps.length < 2) {
    throw new Error('A etapa precisa de pelo menos 2 pontos com coordenadas GPS.');
  }

  const coordsParam = validWps
    .map((w) => `${Number(w.longitude).toFixed(6)},${Number(w.latitude).toFixed(6)}`)
    .join(';');

  const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${coordsParam}?overview=full&geometries=geojson&steps=true&annotations=false`;
  const res = await fetch(osrmUrl);
  if (!res.ok) {
    throw new Error(`Serviço de rotas OSRM indisponível (${res.status}).`);
  }
  const json = await res.json();
  const route = json?.routes?.[0];
  if (!route) {
    throw new Error('Não foi possível calcular o trajeto Turn-by-Turn para esta etapa.');
  }

  // Extrair lista linear de passos (manobras) com distância acumulada desde o início
  const steps = [];
  let cumulativeDist = 0;
  let cumulativeDur = 0;

  (route.legs || []).forEach((leg, legIndex) => {
    const targetWp = validWps[legIndex + 1] || null;
    (leg.steps || []).forEach((s, stepIndex) => {
      const loc = s?.maneuver?.location || [0, 0];
      const translated = translateOsrmManeuver(s);
      const stepDist = Number(s.distance || 0);
      const stepDur = Number(s.duration || 0);

      // Estima limite de velocidade por defeito do troço (caso Overpass não tenha dado)
      const impliedKmh = stepDur > 2 && stepDist > 40 ? Math.round((stepDist / stepDur) * 3.6) : 50;
      const fallbackLimit =
        impliedKmh >= 95 ? 120 : impliedKmh >= 75 ? 90 : impliedKmh >= 55 ? 70 : 50;

      steps.push({
        id: `leg-${legIndex}-step-${stepIndex}`,
        legIndex,
        targetWaypointId: targetWp?.id || null,
        targetWaypointName: targetWp?.name || '',
        lat: Number(loc[1]),
        lon: Number(loc[0]),
        distance: stepDist,
        duration: stepDur,
        cumulativeDistStart: cumulativeDist,
        cumulativeDistEnd: cumulativeDist + stepDist,
        cumulativeDurStart: cumulativeDur,
        cumulativeDurEnd: cumulativeDur + stepDur,
        fallbackSpeedLimit: fallbackLimit,
        ...translated,
      });

      cumulativeDist += stepDist;
      cumulativeDur += stepDur;
    });
  });

  // Mapear distância acumulada exata de cada waypoint (paragem) ao longo da rota
  let legAccDist = 0;
  let legAccDur = 0;
  const stopsProgress = validWps.map((wp, idx) => {
    if (idx > 0 && route.legs?.[idx - 1]) {
      legAccDist += Number(route.legs[idx - 1].distance || 0);
      legAccDur += Number(route.legs[idx - 1].duration || 0);
    }
    return {
      id: wp.id,
      name: wp.name,
      waypoint_type: wp.waypoint_type,
      is_via_point: Boolean(wp.is_via_point),
      latitude: Number(wp.latitude),
      longitude: Number(wp.longitude),
      cumulativeDistMeters: legAccDist,
      cumulativeDurSeconds: legAccDur,
    };
  });

  // Polyline [lat, lon] para o mini-mapa
  const polyline = (route.geometry?.coordinates || []).map(([lng, lt]) => [lt, lng]);

  return {
    stageId: fallbackStage?.id || '',
    totalDistanceMeters: Number(route.distance || cumulativeDist),
    totalDurationSeconds: Number(route.duration || cumulativeDur),
    steps,
    stopsProgress,
    polyline,
    generatedAt: new Date().toISOString(),
  };
}

// Cache em memória de limites de velocidade obtidos via OpenStreetMap Overpass
const speedLimitCache = new Map();

export async function fetchLocalRoadSpeedLimit(lat, lon) {
  if (typeof lat !== 'number' || typeof lon !== 'number' || isNaN(lat) || isNaN(lon)) {
    return null;
  }
  // Chave arredondada (~200m de precisão) para evitar pedidos repetidos no mesmo troço
  const key = `${lat.toFixed(3)}_${lon.toFixed(3)}`;
  if (speedLimitCache.has(key)) {
    return speedLimitCache.get(key);
  }

  try {
    const query = `[out:json][timeout:4];way(around:45,${lat},${lon})["highway"]["maxspeed"];out tags 1;`;
    const res = await fetch('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `data=${encodeURIComponent(query)}`,
    });
    if (!res.ok) {
      speedLimitCache.set(key, null);
      return null;
    }
    const json = await res.json();
    const rawMax = json?.elements?.[0]?.tags?.maxspeed;
    if (!rawMax) {
      speedLimitCache.set(key, null);
      return null;
    }
    const numeric = parseInt(String(rawMax).replace(/[^\d]/g, ''), 10);
    const validLimit = !isNaN(numeric) && numeric >= 10 && numeric <= 150 ? numeric : null;
    speedLimitCache.set(key, validLimit);
    return validLimit;
  } catch {
    speedLimitCache.set(key, null);
    return null;
  }
}


/**
 * Pesquisa moradas / locais via Nominatim OpenStreetMap (com suporte direto a coordenadas "lat, lon").
 */
export async function searchPlacesNominatim(query, nearCoords = null) {
  const trimmed = String(query || '').trim();
  if (!trimmed) return [];

  // Suporte direto a coordenadas coladas (ex: "37.7245, -8.7821")
  const coordMatch = trimmed.match(/^(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)$/);
  if (coordMatch) {
    const lat = parseFloat(coordMatch[1]);
    const lon = parseFloat(coordMatch[2]);
    if (!isNaN(lat) && !isNaN(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
      return [
        {
          id: `coord-${lat}-${lon}`,
          name: `Coordenadas (${lat.toFixed(5)}, ${lon.toFixed(5)})`,
          subtitle: 'Ponto GPS exato',
          lat,
          lon,
        },
      ];
    }
  }

  const params = new URLSearchParams({
    q: trimmed,
    format: 'jsonv2',
    addressdetails: '1',
    limit: '6',
    'accept-language': 'pt-PT,pt,es,en',
  });

  if (nearCoords && typeof nearCoords.lat === 'number' && typeof nearCoords.lon === 'number') {
    const d = 1.2;
    params.set(
      'viewbox',
      `${(nearCoords.lon - d).toFixed(4)},${(nearCoords.lat + d).toFixed(4)},${(
        nearCoords.lon + d
      ).toFixed(4)},${(nearCoords.lat - d).toFixed(4)}`
    );
  }

  const res = await fetch(`https://nominatim.openstreetmap.org/search?${params.toString()}`);
  if (!res.ok) {
    throw new Error('Não foi possível pesquisar a morada.');
  }
  const data = await res.json();
  return (data || []).map((item) => {
    const parts = String(item.display_name || '').split(',').map((s) => s.trim());
    const primary = parts.slice(0, 2).join(', ') || item.name || trimmed;
    const secondary = parts.slice(2, 5).join(', ');
    return {
      id: String(item.place_id || `${item.lat}-${item.lon}`),
      name: primary,
      subtitle: secondary,
      lat: parseFloat(item.lat),
      lon: parseFloat(item.lon),
    };
  });
}

/**
 * Calcula a distância mínima aproximada (em metros) da posição GPS atual à polyline da rota.
 */
export function minDistanceToPolylineMeters(lat, lon, polyline = []) {
  if (!Array.isArray(polyline) || polyline.length === 0) return 0;
  let minD = Infinity;
  // Amostragem rápida a cada 2 pontos para performance fluida no iPhone 7 Plus
  const stride = polyline.length > 400 ? 2 : 1;
  for (let i = 0; i < polyline.length; i += stride) {
    const pt = polyline[i];
    const d = haversineMeters(lat, lon, pt[0], pt[1]);
    if (d < minD) minD = d;
  }
  return minD;
}


// Cache em memória de radares fixos encontrados ao longo de rotas
const speedCamerasRouteCache = new Map();

/**
 * Consulta radares fixos mapeados no OpenStreetMap ao longo de uma polyline de rota.
 * Falha de forma silenciosa se não houver rede ou se Overpass não responder.
 */
export async function fetchSpeedCamerasAlongRoute(polyline = []) {
  if (!Array.isArray(polyline) || polyline.length < 2) return [];

  // Amostra até ~25 pontos ao longo da rota para montar uma bounding box limpa
  const sampleCount = Math.min(25, polyline.length);
  const step = Math.max(1, Math.floor(polyline.length / sampleCount));
  const sampled = [];
  for (let i = 0; i < polyline.length; i += step) {
    sampled.push(polyline[i]);
  }
  const lastPt = polyline[polyline.length - 1];
  if (sampled[sampled.length - 1] !== lastPt) sampled.push(lastPt);

  let minLat = Infinity, maxLat = -Infinity, minLon = Infinity, maxLon = -Infinity;
  for (const [lat, lon] of sampled) {
    if (typeof lat !== 'number' || typeof lon !== 'number' || isNaN(lat) || isNaN(lon)) continue;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lon < minLon) minLon = lon;
    if (lon > maxLon) maxLon = lon;
  }

  if (!isFinite(minLat) || !isFinite(minLon)) return [];

  // Margem de ~1.5 km em redor do traçado
  const padLat = 0.014;
  const padLon = 0.018;
  const s = (minLat - padLat).toFixed(4);
  const n = (maxLat + padLat).toFixed(4);
  const w = (minLon - padLon).toFixed(4);
  const e = (maxLon + padLon).toFixed(4);

  const cacheKey = `${s}_${w}_${n}_${e}`;
  if (speedCamerasRouteCache.has(cacheKey)) {
    return speedCamerasRouteCache.get(cacheKey);
  }

  try {
    const bbox = `${s},${w},${n},${e}`;
    const query = `[out:json][timeout:6];(node["highway"="speed_camera"](${bbox});node["enforcement"="maxspeed"](${bbox}););out body 120;`;
    const res = await fetch('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `data=${encodeURIComponent(query)}`,
    });
    if (!res.ok) {
      speedCamerasRouteCache.set(cacheKey, []);
      return [];
    }
    const json = await res.json();
    const elements = json?.elements || [];

    const candidates = [];
    for (const el of elements) {
      const lat = typeof el.lat === 'number' ? el.lat : el.center?.lat;
      const lon = typeof el.lon === 'number' ? el.lon : el.center?.lon;
      if (typeof lat !== 'number' || typeof lon !== 'number' || isNaN(lat) || isNaN(lon)) continue;

      // Filtra apenas pontos próximos da rota (até 120m)
      const distToRoute = minDistanceToPolylineMeters(lat, lon, polyline);
      if (distToRoute > 120) continue;

      const rawMax = el.tags?.maxspeed;
      const parsedMax = rawMax ? parseInt(String(rawMax).replace(/[^\d]/g, ''), 10) : null;
      const limitKmh = parsedMax && !isNaN(parsedMax) && parsedMax >= 10 && parsedMax <= 150 ? parsedMax : null;

      candidates.push({
        id: String(el.id || `${lat.toFixed(5)}_${lon.toFixed(5)}`),
        lat,
        lon,
        limitKmh,
      });
    }

    // Deduplica radares muito próximos (< 80m)
    const uniqueCams = [];
    for (const cam of candidates) {
      const duplicate = uniqueCams.some(
        (u) => haversineMeters(u.lat, u.lon, cam.lat, cam.lon) < 80
      );
      if (!duplicate) uniqueCams.push(cam);
    }

    speedCamerasRouteCache.set(cacheKey, uniqueCams);
    return uniqueCams;
  } catch {
    speedCamerasRouteCache.set(cacheKey, []);
    return [];
  }
}
