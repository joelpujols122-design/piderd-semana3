import type { GeoFix, GeoPoint, GeoZone, GeoZoneResult, LocationIssue } from './location.models';

export const MIN_ZONE_RADIUS_METERS = 10;
export const MAX_ZONE_RADIUS_METERS = 2000;
export const MAX_FIX_AGE_MS = 60_000;
const EARTH_RADIUS_METERS = 6_371_000;

const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' ? value as Record<string, unknown> : null;

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

export function isGeoPoint(value: unknown): value is GeoPoint {
  const point = record(value);
  return point !== null && finite(point['latitude']) && finite(point['longitude']) &&
    Math.abs(point['latitude']) <= 90 && Math.abs(point['longitude']) <= 180;
}

/** Accept only actual, recent provider readings; zero is a valid coordinate. */
export function parseGeoFix(value: unknown, now = Date.now()): GeoFix | null {
  const position = record(value);
  const coords = record(position?.['coords']);
  const timestamp = position?.['timestamp'];
  if (!coords || !isGeoPoint(coords) || !finite(coords['accuracy']) || coords['accuracy'] < 0 ||
    !finite(timestamp) || timestamp <= 0 || timestamp < now - MAX_FIX_AGE_MS || timestamp > now + 10_000) return null;
  const speed = coords['speed'];
  return {
    latitude: coords.latitude, longitude: coords.longitude, accuracy: coords['accuracy'], timestamp,
    speed: finite(speed) && speed >= 0 ? speed : null,
  };
}

export function haversineDistanceMeters(from: GeoPoint, to: GeoPoint): number {
  const radians = Math.PI / 180;
  const latitudeDelta = (to.latitude - from.latitude) * radians;
  const longitudeDelta = (to.longitude - from.longitude) * radians;
  const a = Math.sin(latitudeDelta / 2) ** 2 + Math.cos(from.latitude * radians) *
    Math.cos(to.latitude * radians) * Math.sin(longitudeDelta / 2) ** 2;
  // Rounding can otherwise put antipodal points just outside the domain of asin.
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.sqrt(Math.min(1, Math.max(0, a))));
}

export function evaluateGeoZone(fix: GeoFix, zone: GeoZone): GeoZoneResult {
  const distanceMeters = haversineDistanceMeters(fix, zone);
  return {
    distanceMeters,
    inside: distanceMeters <= zone.radiusMeters,
    uncertain: fix.accuracy > 0 && Math.abs(distanceMeters - zone.radiusMeters) <= fix.accuracy,
  };
}

export function clampZoneRadius(value: number): number | null {
  return finite(value) ? Math.min(MAX_ZONE_RADIUS_METERS, Math.max(MIN_ZONE_RADIUS_METERS, value)) : null;
}

/** Do not expose native messages, which may contain provider or device details. */
export function locationIssue(error: unknown): LocationIssue {
  const details = record(error);
  const code = details?.['code'];
  const message = typeof details?.['message'] === 'string' ? details['message'].toLowerCase() : '';
  if (['OS-PLUG-GLOC-0007', 'OS-PLUG-GLOC-0009', 'OS-PLUG-GLOC-0017'].includes(String(code)) ||
    /location services.*(disabled|not enabled)|location.*turned off|gps.*(disabled|desactivado)/.test(message)) {
    return { kind: 'disabled', message: 'GPS o servicios de ubicación desactivados. Actívalos en los ajustes del dispositivo.' };
  }
  if (code === 1 || code === 'OS-PLUG-GLOC-0003' || code === 'OS-PLUG-GLOC-0008' || /permission|denied|not allowed/.test(message)) {
    return { kind: 'permission', message: 'Permiso de ubicación denegado. Habilítalo en los ajustes de la aplicación e inténtalo otra vez.' };
  }
  if (code === 3 || code === 'OS-PLUG-GLOC-0010' || /timeout|timed out/.test(message)) {
    return { kind: 'timeout', message: 'Sin señal a tiempo: el GPS agotó la espera. Busca un lugar abierto e inténtalo otra vez.' };
  }
  if (code === 'UNIMPLEMENTED' || /not implemented|not supported|unavailable in this browser/.test(message)) {
    return { kind: 'unsupported', message: 'La ubicación no está disponible en este dispositivo o navegador. En la web, usa HTTPS o localhost.' };
  }
  if (code === 2 || ['OS-PLUG-GLOC-0002', 'OS-PLUG-GLOC-0014', 'OS-PLUG-GLOC-0015', 'OS-PLUG-GLOC-0016'].includes(String(code)) ||
    /position unavailable|location unavailable/.test(message)) {
    return { kind: 'unavailable', message: 'No hay una posición disponible. Comprueba la señal de ubicación y busca un lugar abierto.' };
  }
  return { kind: 'unknown', message: 'No se pudo obtener la ubicación del dispositivo. Revisa sus ajustes e inténtalo otra vez.' };
}
