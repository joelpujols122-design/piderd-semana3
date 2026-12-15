import { Injector, NgZone } from '@angular/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccelListenerEvent } from '@capacitor/motion';
import type { PluginListenerHandle } from '@capacitor/core';
import { MotionService } from './motion.service';

const plugins = vi.hoisted(() => ({ motionAdd: vi.fn(), appAdd: vi.fn() }));
vi.mock('@capacitor/motion', () => ({ Motion: { addListener: plugins.motionAdd } }));
vi.mock('@capacitor/app', () => ({ App: { addListener: plugins.appAdd } }));

function event(x = 0, y = 0, z = 9.81): AccelListenerEvent {
  return {
    acceleration: { x: 99, y: 99, z: 99 }, accelerationIncludingGravity: { x, y, z },
    rotationRate: { alpha: 0, beta: 0, gamma: 0 }, interval: 20,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

describe('ciclo de vida del acelerómetro', () => {
  let sensor: MotionService;
  let sample: (event: AccelListenerEvent) => void;
  let appState: (state: { isActive: boolean }) => void;
  let removeMotion: ReturnType<typeof vi.fn<() => Promise<void>>>;
  let removeApp: ReturnType<typeof vi.fn<() => Promise<void>>>;
  let destroy: () => void;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(100_000);
    vi.stubGlobal('window', {});
    vi.stubGlobal('DeviceMotionEvent', class {});
    vi.stubGlobal('document', { hidden: false, addEventListener: vi.fn(), removeEventListener: vi.fn() });
    removeMotion = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
    removeApp = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
    plugins.motionAdd.mockReset().mockImplementation((_name: string, callback: typeof sample) => {
      sample = callback;
      return Promise.resolve({ remove: removeMotion });
    });
    plugins.appAdd.mockReset().mockImplementation((_name: string, callback: typeof appState) => {
      appState = callback;
      return Promise.resolve({ remove: removeApp });
    });
    const injector = Injector.create({ providers: [
      { provide: NgZone, useValue: { run: <T>(fn: () => T): T => fn(), runOutsideAngular: <T>(fn: () => T): T => fn() } },
      { provide: MotionService, useFactory: () => new MotionService() },
    ] });
    sensor = injector.get(MotionService);
    destroy = () => injector.destroy();
  });

  afterEach(async () => {
    await sensor.stop();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('espera una muestra válida y usa la aceleración con gravedad del plugin oficial', async () => {
    await sensor.start();
    expect(plugins.motionAdd).toHaveBeenCalledWith('accel', expect.any(Function));
    expect(sensor.active()).toBe(true);
    expect(sensor.reading()).toBeNull();
    expect(sensor.samples()).toBe(0);
    sample({ ...event(), accelerationIncludingGravity: { x: null, y: null, z: null } } as unknown as AccelListenerEvent);
    expect(sensor.reading()).toBeNull();
    sample(event(-3, 0, 4));
    expect(sensor.reading()).toEqual({ x: -3, y: 0, z: 4, magnitude: 5, timestamp: 100_000 });
    expect(sensor.samples()).toBe(1);
    sample(event()); // Segunda muestra real, dentro de la ventana de 200 ms.
    await sensor.stop();
    expect(sensor.samples()).toBe(2);
    expect(removeMotion).toHaveBeenCalledOnce();
    expect(removeApp).toHaveBeenCalledOnce();
    sample(event(9, 9, 9));
    expect(sensor.reading()?.x).toBe(-3);
    expect(sensor.samples()).toBe(2);
  });

  it('no simula datos cuando el hardware no entrega muestras y libera ambas suscripciones a los 10 s', async () => {
    await sensor.start();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sensor.active()).toBe(false);
    expect(sensor.reading()).toBeNull();
    expect(sensor.samples()).toBe(0);
    expect(sensor.error()).toContain('10 segundos');
    expect(removeMotion).toHaveBeenCalledOnce();
    expect(removeApp).toHaveBeenCalledOnce();
  });

  it('retira un listener resuelto después de abandonar la pantalla y descarta sus eventos', async () => {
    const pending = deferred<PluginListenerHandle>();
    plugins.motionAdd.mockImplementationOnce((_name: string, callback: typeof sample) => {
      sample = callback;
      return pending.promise;
    });
    const starting = sensor.start();
    await Promise.resolve();
    await sensor.suspend();
    pending.resolve({ remove: removeMotion });
    await starting;
    sample(event());
    expect(sensor.active()).toBe(false);
    expect(sensor.busy()).toBe(false);
    expect(sensor.reading()).toBeNull();
    expect(removeMotion).toHaveBeenCalledOnce();
    expect(removeApp).toHaveBeenCalledOnce();
  });

  it('pausa al entrar en segundo plano y exige una nueva acción para volver a medir', async () => {
    await sensor.start();
    sample(event());
    appState({ isActive: false });
    await Promise.resolve();
    expect(sensor.active()).toBe(false);
    expect(sensor.status()).toContain('pausado');
    appState({ isActive: true });
    expect(sensor.active()).toBe(false);
    expect(plugins.motionAdd).toHaveBeenCalledOnce();
  });

  it('solicita permiso iOS antes del primer await y no registra sensores tras la denegación', async () => {
    const request = vi.fn().mockResolvedValue('denied');
    vi.stubGlobal('DeviceMotionEvent', class { static requestPermission = request; });
    const starting = sensor.start();
    expect(request).toHaveBeenCalledOnce();
    await starting;
    expect(plugins.motionAdd).not.toHaveBeenCalled();
    expect(sensor.active()).toBe(false);
    expect(sensor.busy()).toBe(false);
    expect(sensor.error()).toContain('No se concedió');
  });

  it('libera los listeners propios al destruir el servicio', async () => {
    await sensor.start();
    destroy();
    await Promise.resolve();
    expect(removeMotion).toHaveBeenCalledOnce();
    expect(removeApp).toHaveBeenCalledOnce();
    await sensor.start();
    expect(plugins.motionAdd).toHaveBeenCalledOnce();
  });
});
