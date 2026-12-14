const PORTUGAL_MAINLAND_POLYGON = [
  [-8.88, 41.88], [-8.20, 42.15], [-7.40, 41.85], [-6.75, 41.95], [-6.19, 41.58],
  [-6.45, 41.03], [-6.85, 40.90], [-6.83, 40.25], [-7.02, 39.65], [-7.25, 39.02],
  [-7.05, 38.85], [-7.35, 38.15], [-7.52, 37.20], [-7.40, 37.17], [-7.95, 36.96],
  [-8.98, 37.02], [-8.85, 37.80], [-9.48, 38.70], [-9.42, 39.35], [-8.88, 40.20],
  [-8.75, 41.15], [-8.88, 41.88],
];

function isInsidePortugalMainland(lat, lng) {
  let inside = false;
  for (let i = 0, j = PORTUGAL_MAINLAND_POLYGON.length - 1; i < PORTUGAL_MAINLAND_POLYGON.length; j = i++) {
    const xi = PORTUGAL_MAINLAND_POLYGON[i][0];
    const yi = PORTUGAL_MAINLAND_POLYGON[i][1];
    const xj = PORTUGAL_MAINLAND_POLYGON[j][0];
    const yj = PORTUGAL_MAINLAND_POLYGON[j][1];
    const intersect =
      (yi > lat) !== (yj > lat) &&
      lng < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function detectTimezoneOffsetMinutes(lat, lng) {
  const numLat = Number(lat);
  const numLng = Number(lng);
  if (isNaN(numLat) || isNaN(numLng) || (numLat === 0 && numLng === 0)) return 0;
  if (numLng < -24.0 && numLng > -32.0 && numLat > 36.5 && numLat < 40.0) return -60;
  if (
    isInsidePortugalMainland(numLat, numLng) ||
    (numLng < -15.5 && numLng > -18.0 && numLat > 32.0 && numLat < 33.5)
  ) {
    return 0;
  }
  return 60;
}

export function resolveWaypointTimezoneOffset(wp, fallbackOffset = 0) {
  if (!wp) return fallbackOffset;
  if (wp.tz_mode === 'manual' && typeof wp.manual_tz_offset_minutes === 'number') {
    return wp.manual_tz_offset_minutes;
  }
  if (wp.latitude !== undefined && wp.longitude !== undefined && wp.latitude !== null && wp.longitude !== null) {
    return detectTimezoneOffsetMinutes(wp.latitude, wp.longitude);
  }
  return fallbackOffset;
}

export function formatMinutesToHoursAndMinutes(totalMinutes) {
  const mins = Number(totalMinutes) || 0;
  if (mins <= 0) return '0h 00m';
  const hours = Math.floor(mins / 60);
  const minutes = Math.round(mins % 60);
  if (hours === 0) return `${minutes}m`;
  return `${hours}h ${minutes.toString().padStart(2, '0')}m`;
}
