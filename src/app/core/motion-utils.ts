export interface MotionReading {
  x: number;
  y: number;
  z: number;
  magnitude: number;
  /** Hora de recepción de esta muestra real, en milisegundos Unix. */
  timestamp: number;
}

/** Los navegadores pueden entregar ejes nulos aunque la API exista. */
export function gravityReading(value: unknown, timestamp: number): MotionReading | null {
  if (!value || typeof value !== 'object' || !Number.isFinite(timestamp)) return null;
  const axes = value as Record<string, unknown>;
  const x = axes['x'];
  const y = axes['y'];
  const z = axes['z'];
  if (typeof x !== 'number' || typeof y !== 'number' || typeof z !== 'number'
    || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
  const magnitude = Math.hypot(x, y, z);
  if (!Number.isFinite(magnitude)) return null;
  return { x, y, z, magnitude, timestamp };
}
