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
