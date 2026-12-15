import { describe, expect, it } from 'vitest';
import type { GeoFix, GeoPoint } from './location.models';
import { clampZoneRadius, evaluateGeoZone, haversineDistanceMeters, locationIssue, MAX_FIX_AGE_MS, parseGeoFix } from './location-utils';

// Synthetic coordinates for calculations only; these are not device readings.
const origin: GeoPoint = { latitude: 0, longitude: 0 };
const now = Date.UTC(2026, 11, 14, 12);
const position = (overrides = {}) => ({ timestamp: now, coords: { ...origin, accuracy: 5, speed: null }, ...overrides });
const fix: GeoFix = { ...origin, accuracy: 5, timestamp: now, speed: null };

describe('ubicación: validación de lecturas reales', () => {
  it('acepta el ecuador, el meridiano cero y velocidad cero sin crear un fix por defecto', () => {
    expect(parseGeoFix(position(), now)).toEqual(fix);
    expect(parseGeoFix(position({ coords: { latitude: 0, longitude: 20, accuracy: 0, speed: 0 } }), now)?.speed).toBe(0);
    expect(parseGeoFix(null, now)).toBeNull();
  });

  it.each([
    { latitude: 91, longitude: 0, accuracy: 1 },
    { latitude: 0, longitude: -181, accuracy: 1 },
    { latitude: NaN, longitude: 0, accuracy: 1 },
    { latitude: 0, longitude: Infinity, accuracy: 1 },
    { latitude: 0, longitude: 0, accuracy: -1 },
    { latitude: 0, longitude: 0, accuracy: NaN },
    { latitude: '0', longitude: 0, accuracy: 1 },
  ])('rechaza coordenadas o precisión inválidas: %o', coords => {
    expect(parseGeoFix(position({ coords }), now)).toBeNull();
  });

  it('exige timestamp finito reciente del proveedor y normaliza velocidad desconocida', () => {
    for (const timestamp of [undefined, 0, NaN, now - MAX_FIX_AGE_MS - 1, now + 10_001]) {
      expect(parseGeoFix(position({ timestamp }), now)).toBeNull();
    }
    expect(parseGeoFix(position({ coords: { ...origin, accuracy: 1500, speed: -1 } }), now)?.speed).toBeNull();
    expect(parseGeoFix(position({ timestamp: now - MAX_FIX_AGE_MS }), now)).not.toBeNull();
  });
});

describe('Haversine y geocerca en memoria', () => {
  it('calcula distancia cero y un grado del ecuador en metros', () => {
    expect(haversineDistanceMeters(origin, origin)).toBe(0);
    expect(haversineDistanceMeters(origin, { latitude: 0, longitude: 1 })).toBeCloseTo(111_194.9266, 3);
  });

  it('cruza el antimeridiano por el arco corto y mantiene finitos los antípodas', () => {
    const east = { latitude: 0, longitude: 179.9 };
    const west = { latitude: 0, longitude: -179.9 };
    expect(haversineDistanceMeters(east, west)).toBeCloseTo(22_238.9853, 3);
    expect(haversineDistanceMeters(east, west)).toBeCloseTo(haversineDistanceMeters(west, east), 8);
    expect(haversineDistanceMeters(origin, { latitude: 0, longitude: 180 })).toBeCloseTo(Math.PI * 6_371_000, 5);
  });

  it('incluye el límite nominal y advierte incertidumbre sólo si la precisión alcanza el borde', () => {
    const center = { latitude: 0, longitude: 0.001 };
    const boundary = haversineDistanceMeters(fix, center);
    expect(evaluateGeoZone(fix, { ...center, radiusMeters: boundary })).toMatchObject({ inside: true, uncertain: true });
    expect(evaluateGeoZone(fix, { ...center, radiusMeters: boundary - 1 })).toMatchObject({ inside: false, uncertain: true });
    expect(evaluateGeoZone(fix, { ...origin, radiusMeters: 100 })).toMatchObject({ inside: true, uncertain: false });
    expect(evaluateGeoZone(fix, { ...center, radiusMeters: 50 })).toMatchObject({ inside: false, uncertain: false });
    expect(evaluateGeoZone({ ...fix, accuracy: 0 }, { ...center, radiusMeters: boundary }).uncertain).toBe(false);
  });

  it('limita el radio a 10..2000 metros y descarta números inválidos', () => {
    expect(clampZoneRadius(0)).toBe(10);
    expect(clampZoneRadius(2500)).toBe(2000);
    expect(clampZoneRadius(120)).toBe(120);
    expect(clampZoneRadius(NaN)).toBeNull();
  });
});

describe('errores de geolocalización Capacitor 8 y navegador', () => {
  it('distingue rechazar encender GPS de denegar permiso de ubicación', () => {
    expect(locationIssue({ code: 'OS-PLUG-GLOC-0009', message: 'Request to enable location was denied.' }).kind).toBe('disabled');
    expect(locationIssue({ code: 'OS-PLUG-GLOC-0003', message: 'Location permission request was denied.' }).kind).toBe('permission');
  });

  it.each([
    [1, 'permission'], ['OS-PLUG-GLOC-0003', 'permission'], ['OS-PLUG-GLOC-0008', 'permission'],
    [2, 'unavailable'], ['OS-PLUG-GLOC-0002', 'unavailable'], ['OS-PLUG-GLOC-0016', 'unavailable'],
    [3, 'timeout'], ['OS-PLUG-GLOC-0010', 'timeout'],
    ['OS-PLUG-GLOC-0007', 'disabled'], ['OS-PLUG-GLOC-0009', 'disabled'], ['OS-PLUG-GLOC-0017', 'disabled'],
    ['UNIMPLEMENTED', 'unsupported'], ['unexpected', 'unknown'],
  ])('traduce %s como %s sin filtrar el mensaje nativo', (code, kind) => {
    const issue = locationIssue({ code, message: 'native-private-detail' });
    expect(issue.kind).toBe(kind);
    expect(issue.message).not.toContain('native-private-detail');
  });
});
