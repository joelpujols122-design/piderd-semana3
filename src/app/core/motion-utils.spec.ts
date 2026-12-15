import { describe, expect, it } from 'vitest';
import { gravityReading } from './motion-utils';

describe('lecturas reales del acelerómetro con gravedad', () => {
  it('conserva ejes, signos y hora; calcula la magnitud sin suponer la orientación del teléfono', () => {
    expect(gravityReading({ x: -3, y: 0, z: 4 }, 1234)).toEqual({
      x: -3, y: 0, z: 4, magnitude: 5, timestamp: 1234,
    });
    expect(gravityReading({ x: 0, y: 0, z: 9.81 }, 1234)?.magnitude).toBeCloseTo(9.81);
  });

  it.each([null, undefined, {}, { x: null, y: 0, z: 9.81 },
    { x: 0, y: NaN, z: 0 }, { x: 0, y: 0, z: Infinity }, { x: '0', y: 0, z: 0 }])(
    'rechaza datos ausentes o no numéricos en vez de presentarlos como ceros: %j', value => {
      expect(gravityReading(value, 1234)).toBeNull();
    },
  );

  it('acepta ceros medidos por el hardware, sin crearlos cuando no hay datos', () => {
    expect(gravityReading({ x: 0, y: 0, z: 0 }, 1234)?.magnitude).toBe(0);
    expect(gravityReading({ x: 0, y: 0, z: 0 }, NaN)).toBeNull();
  });
});
