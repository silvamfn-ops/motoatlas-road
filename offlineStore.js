const TRIPS_LIST_KEY = 'ma_road_trips_list_v1';
const TRIP_BUNDLE_PREFIX = 'ma_road_bundle_v1_';
const STAGE_ROUTE_PREFIX = 'ma_road_osrm_steps_v1_';

export function saveCachedTripsList(trips) {
  try {
    localStorage.setItem(TRIPS_LIST_KEY, JSON.stringify(trips || []));
  } catch (e) {
    console.warn('Falha ao guardar lista de viagens offline:', e);
  }
}

export function loadCachedTripsList() {
  try {
    const raw = localStorage.getItem(TRIPS_LIST_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function saveTripBundleOffline(tripId, bundle) {
  if (!tripId || !bundle) return;
  try {
    localStorage.setItem(
      `${TRIP_BUNDLE_PREFIX}${tripId}`,
      JSON.stringify({ ...bundle, syncedAt: new Date().toISOString() })
    );
  } catch (e) {
    console.warn('Quota atingida ao guardar viagem offline:', e);
  }
}

export function loadTripBundleOffline(tripId) {
  if (!tripId) return null;
  try {
    const raw = localStorage.getItem(`${TRIP_BUNDLE_PREFIX}${tripId}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveStageNavRoute(stageId, routeData) {
  if (!stageId || !routeData) return;
  try {
    localStorage.setItem(`${STAGE_ROUTE_PREFIX}${stageId}`, JSON.stringify(routeData));
  } catch (e) {
    console.warn('Quota atingida ao guardar rota turn-by-turn:', e);
  }
}

export function loadStageNavRoute(stageId) {
  if (!stageId) return null;
  try {
    const raw = localStorage.getItem(`${STAGE_ROUTE_PREFIX}${stageId}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}


const FREE_RIDE_RECENTS_KEY = 'ma_road_free_ride_recents_v1';

export function loadFreeRideRecents() {
  try {
    const raw = localStorage.getItem(FREE_RIDE_RECENTS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function saveFreeRideRecent(item) {
  if (!item || typeof item.lat !== 'number' || typeof item.lon !== 'number') return;
  try {
    const existing = loadFreeRideRecents();
    const filtered = existing.filter(
      (x) => !(Math.abs(x.lat - item.lat) < 0.0005 && Math.abs(x.lon - item.lon) < 0.0005)
    );
    const updated = [{ ...item, savedAt: new Date().toISOString() }, ...filtered].slice(0, 6);
    localStorage.setItem(FREE_RIDE_RECENTS_KEY, JSON.stringify(updated));
  } catch (e) {
    console.warn('Erro ao guardar destino recente:', e);
  }
}

const PARKED_MOTO_PREFIX = 'ma_tour_parked_moto_v1_';

export function saveSharedParkedMotoPin(tripId, pinObj) {
  if (!tripId) return;
  try {
    if (!pinObj) {
      localStorage.removeItem(`${PARKED_MOTO_PREFIX}${tripId}`);
    } else {
      localStorage.setItem(`${PARKED_MOTO_PREFIX}${tripId}`, JSON.stringify(pinObj));
    }
  } catch (e) {
    console.warn('Erro ao guardar pino da mota estacionada:', e);
  }
}

export function loadSharedParkedMotoPin(tripId) {
  if (!tripId) return null;
  try {
    const raw = localStorage.getItem(`${PARKED_MOTO_PREFIX}${tripId}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}
