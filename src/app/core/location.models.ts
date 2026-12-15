export interface GeoPoint {
  latitude: number;
  longitude: number;
}

export interface GeoFix extends GeoPoint {
  /** Horizontal accuracy reported by the device, in metres. */
  accuracy: number;
  /** Time reported by the positioning provider, in epoch milliseconds. */
  timestamp: number;
  speed: number | null;
}

export interface GeoZone extends GeoPoint {
  radiusMeters: number;
}

export interface GeoZoneResult {
  distanceMeters: number;
  inside: boolean;
  uncertain: boolean;
}

export type LocationErrorKind = 'permission' | 'disabled' | 'timeout' | 'unavailable' | 'unsupported' | 'unknown';

export interface LocationIssue {
  kind: LocationErrorKind;
  message: string;
}
