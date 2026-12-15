import '@angular/compiler';
import { Injector, runInInjectionContext } from '@angular/core';
import type { PluginListenerHandle } from '@capacitor/core';
import type { PermissionStatus, Position, WatchPositionCallback } from '@capacitor/geolocation';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOCATION_RUNTIME, LocationService, type LocationRuntime } from './location.service';

// Only the test adapter emits synthetic coordinates; the application adapter uses Geolocation.
function position(latitude = 0, timestamp = Date.now()): Position {
  return { timestamp, coords: {
    latitude, longitude: 0, accuracy: 5, speed: 0, altitude: null, altitudeAccuracy: null, heading: null,
  } } as Position;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

function setup(native = true) {
  let appState: (active: boolean) => void = () => {};
  const callbacks: WatchPositionCallback[] = [];
  const remove = vi.fn(async () => {});
  const runtime = {
    native, supported: vi.fn(() => true),
    geolocation: {
      checkPermissions: vi.fn(async (): Promise<PermissionStatus> => ({ location: 'granted', coarseLocation: 'granted' })),
      requestPermissions: vi.fn(async (): Promise<PermissionStatus> => ({ location: 'granted', coarseLocation: 'granted' })),
      getCurrentPosition: vi.fn(async () => position()),
      watchPosition: vi.fn(async (_options, callback: WatchPositionCallback) => {
        callbacks.push(callback);
        return `watch-${callbacks.length}`;
      }),
      clearWatch: vi.fn(async (_options: { id: string }) => {}),
    },
    onAppStateChange: vi.fn(async (callback: (active: boolean) => void): Promise<PluginListenerHandle> => {
      appState = callback;
      return { remove };
    }),
  } satisfies LocationRuntime;
  const injector = Injector.create({ providers: [{ provide: LOCATION_RUNTIME, useValue: runtime }] });
  const service = runInInjectionContext(injector, () => new LocationService());
  services.push(service);
  return { service, runtime, callbacks, remove, appState: (active: boolean) => appState(active) };
}

const services: LocationService[] = [];
afterEach(async () => {
  services.splice(0).forEach(service => service.ngOnDestroy());
  await Promise.resolve();
  vi.restoreAllMocks();
});

describe('LocationService: permisos y lectura puntual', () => {
  it('empieza sin coordenadas y sólo publica una lectura del proveedor', async () => {
    const { service, runtime } = setup();
    expect(service.fix()).toBeNull();
    expect(service.zoneResult()).toBeNull();
    await service.locate();
    expect(runtime.geolocation.getCurrentPosition).toHaveBeenCalledWith({ enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 });
    expect(service.fix()?.latitude).toBe(0);
    expect(service.fix()?.accuracy).toBe(5);
    expect(service.updates()).toBe(1);
    expect(service.busy()).toBe(false);
  });

  it('solicita coarse y fine nativos y acepta la opción aproximada de Android', async () => {
    const { service, runtime } = setup();
    runtime.geolocation.checkPermissions.mockResolvedValue({ location: 'prompt', coarseLocation: 'prompt' });
    runtime.geolocation.requestPermissions.mockResolvedValue({ location: 'denied', coarseLocation: 'granted' });
    await service.locate();
    expect(runtime.geolocation.requestPermissions).toHaveBeenCalledWith({ permissions: ['location', 'coarseLocation'] });
    expect(service.permission()).toBe('approximate');
    expect(runtime.geolocation.getCurrentPosition).toHaveBeenCalledWith(expect.objectContaining({ enableHighAccuracy: false }));
    expect(service.error()).toBeNull();
  });

  it('muestra denegación sin iniciar GPS cuando no hay ningún permiso nativo', async () => {
    const { service, runtime } = setup();
    runtime.geolocation.checkPermissions.mockResolvedValue({ location: 'prompt', coarseLocation: 'prompt' });
    runtime.geolocation.requestPermissions.mockResolvedValue({ location: 'denied', coarseLocation: 'denied' });
    await service.locate();
    expect(service.error()?.kind).toBe('permission');
    expect(service.permission()).toBe('denied');
    expect(runtime.geolocation.getCurrentPosition).not.toHaveBeenCalled();
  });

  it('deja que el navegador pida permiso desde getCurrentPosition', async () => {
    const { service, runtime } = setup(false);
    runtime.geolocation.checkPermissions.mockResolvedValue({ location: 'prompt', coarseLocation: 'prompt' });
    await service.locate();
    expect(runtime.geolocation.requestPermissions).not.toHaveBeenCalled();
    expect(service.permission()).toBe('granted');
  });

  it('obtiene permiso en la web aunque el navegador no ofrezca Permissions API', async () => {
    const { service, runtime } = setup(false);
    runtime.geolocation.checkPermissions.mockRejectedValue({ code: 'UNAVAILABLE', message: 'Permissions API not available in this browser' });
    await service.locate();
    expect(service.fix()?.latitude).toBe(0);
    expect(service.error()).toBeNull();
    expect(runtime.geolocation.requestPermissions).not.toHaveBeenCalled();
  });

  it('informa GPS apagado, timeout y falta de fix sin inventar coordenadas', async () => {
    const { service, runtime } = setup();
    runtime.geolocation.checkPermissions.mockRejectedValueOnce({ code: 'OS-PLUG-GLOC-0007' });
    await service.locate();
    expect(service.error()?.kind).toBe('disabled');
    runtime.geolocation.getCurrentPosition.mockRejectedValueOnce({ code: 'OS-PLUG-GLOC-0010' });
    await service.locate();
    expect(service.error()?.kind).toBe('timeout');
    runtime.geolocation.getCurrentPosition.mockResolvedValueOnce({ ...position(), timestamp: 0 });
    await service.locate();
    expect(service.error()?.kind).toBe('unavailable');
    expect(service.fix()).toBeNull();
    expect(service.history()).toEqual([]);
  });

  it('declara un entorno sin geolocalización como no compatible', async () => {
    const { service, runtime } = setup(false);
    runtime.supported.mockReturnValue(false);
    await service.locate();
    expect(service.error()?.kind).toBe('unsupported');
    expect(runtime.geolocation.checkPermissions).not.toHaveBeenCalled();
  });

  it('ignora resultado y error de una lectura cancelada, incluso tras comenzar otra', async () => {
    const { service, runtime } = setup();
    const old = deferred<Position>();
    runtime.geolocation.getCurrentPosition.mockReturnValueOnce(old.promise);
    const locating = service.locate();
    await vi.waitFor(() => expect(runtime.geolocation.getCurrentPosition).toHaveBeenCalledOnce());
    await service.suspend();
    expect(service.busy()).toBe(false);
    await service.locate();
    old.resolve(position(1));
    await locating;
    expect(service.fix()?.latitude).toBe(0);
    expect(service.updates()).toBe(1);
    expect(service.error()).toBeNull();
  });

  it('un error tardío cancelado no reemplaza una lectura posterior válida', async () => {
    const { service, runtime } = setup();
    const old = deferred<Position>();
    runtime.geolocation.getCurrentPosition.mockReturnValueOnce(old.promise);
    const locating = service.locate();
    await vi.waitFor(() => expect(runtime.geolocation.getCurrentPosition).toHaveBeenCalledOnce());
    await service.locate();
    old.reject({ code: 'OS-PLUG-GLOC-0003' });
    await locating;
    expect(service.error()).toBeNull();
    expect(service.permission()).toBe('granted');
    expect(service.fix()?.latitude).toBe(0);
  });
});

describe('LocationService: rastreo nativo y ciclo de vida', () => {
  it('recibe callbacks reales, limita memoria a 20 y rechaza orden temporal antiguo', async () => {
    const { service, runtime, callbacks } = setup();
    await service.startTracking();
    expect(runtime.geolocation.watchPosition).toHaveBeenCalledWith(expect.objectContaining({ interval: 5000, minimumUpdateInterval: 5000, maximumAge: 0 }), expect.any(Function));
    expect(service.watching()).toBe(true);
    expect(service.updates()).toBe(0);
    const now = Date.now();
    for (let index = 0; index < 25; index++) callbacks[0](position(index / 100, now - 1000 + index));
    callbacks[0](position(2, now - 2000));
    expect(service.updates()).toBe(25);
    expect(service.history()).toHaveLength(20);
    expect(service.history()[0].latitude).toBe(0.05);
    expect(service.fix()?.latitude).toBe(0.24);
    await service.stopTracking();
    callbacks[0](position(3));
    expect(service.updates()).toBe(25);
    expect(runtime.geolocation.clearWatch).toHaveBeenCalledWith({ id: 'watch-1' });
  });

  it('limpia un watch cuyo ID llega después de pulsar detener', async () => {
    const { service, runtime, callbacks } = setup();
    const registration = deferred<string>();
    runtime.geolocation.watchPosition.mockImplementationOnce((_options, callback) => {
      callbacks.push(callback);
      return registration.promise;
    });
    const starting = service.startTracking();
    await vi.waitFor(() => expect(callbacks).toHaveLength(1));
    await service.stopTracking();
    callbacks[0](position(1));
    registration.resolve('late-id');
    await starting;
    expect(runtime.geolocation.clearWatch).toHaveBeenCalledWith({ id: 'late-id' });
    expect(service.fix()).toBeNull();
    expect(service.busy()).toBe(false);
    expect(service.watching()).toBe(false);
  });

  it('limpia sólo el ID viejo si un nuevo rastreo empezó antes de terminar el anterior', async () => {
    const { service, runtime, callbacks } = setup();
    const registration = deferred<string>();
    runtime.geolocation.watchPosition.mockImplementationOnce((_options, callback) => {
      callbacks.push(callback);
      return registration.promise;
    });
    const starting = service.startTracking();
    await vi.waitFor(() => expect(callbacks).toHaveLength(1));
    await service.startTracking();
    callbacks[1](position());
    callbacks[0](position(1));
    registration.resolve('old-id');
    await starting;
    expect(runtime.geolocation.clearWatch).toHaveBeenCalledExactlyOnceWith({ id: 'old-id' });
    expect(service.fix()?.latitude).toBe(0);
    expect(service.watching()).toBe(true);
    expect(service.updates()).toBe(1);
  });

  it('no inicia el watch si se sale mientras el permiso sigue pendiente', async () => {
    const { service, runtime } = setup();
    const permission = deferred<PermissionStatus>();
    runtime.geolocation.checkPermissions.mockReturnValueOnce(permission.promise);
    const starting = service.startTracking();
    await vi.waitFor(() => expect(runtime.geolocation.checkPermissions).toHaveBeenCalledOnce());
    await service.suspend();
    permission.resolve({ location: 'prompt', coarseLocation: 'prompt' });
    await starting;
    expect(runtime.geolocation.requestPermissions).not.toHaveBeenCalled();
    expect(runtime.geolocation.watchPosition).not.toHaveBeenCalled();
  });

  it('deja el error de señal web visible y acepta la siguiente lectura sin reiniciar un reloj', async () => {
    const { service, callbacks } = setup(false);
    await service.startTracking();
    callbacks[0](null, { code: 'OS-PLUG-GLOC-0010' });
    expect(service.error()?.kind).toBe('timeout');
    expect(service.watching()).toBe(true);
    callbacks[0](null);
    expect(service.error()?.kind).toBe('unavailable');
    callbacks[0](position());
    expect(service.error()).toBeNull();
    expect(service.updates()).toBe(1);
  });

  it('libera el watcher nativo ante un primer timeout para permitir reintento explícito', async () => {
    const { service, runtime, callbacks } = setup();
    await service.startTracking();
    callbacks[0](null, { code: 'OS-PLUG-GLOC-0010' });
    expect(service.error()?.kind).toBe('timeout');
    expect(service.watching()).toBe(false);
    await vi.waitFor(() => expect(runtime.geolocation.clearWatch).toHaveBeenCalledWith({ id: 'watch-1' }));
    await service.startTracking();
    callbacks[1](position());
    expect(service.error()).toBeNull();
    expect(service.watching()).toBe(true);
    expect(service.updates()).toBe(1);
  });

  it('detiene y descarta callbacks al revocar permiso durante el rastreo', async () => {
    const { service, runtime, callbacks } = setup();
    await service.startTracking();
    callbacks[0](null, { code: 'OS-PLUG-GLOC-0003' });
    callbacks[0](position(1));
    expect(service.watching()).toBe(false);
    expect(service.fix()).toBeNull();
    expect(service.error()?.kind).toBe('permission');
    await vi.waitFor(() => expect(runtime.geolocation.clearWatch).toHaveBeenCalledWith({ id: 'watch-1' }));
  });

  it('suspende al pasar al fondo y exige acción explícita para iniciar al regresar', async () => {
    const { service, runtime, callbacks, appState } = setup();
    await service.startTracking();
    callbacks[0](position());
    appState(false);
    callbacks[0](position(1));
    await service.startTracking();
    expect(service.watching()).toBe(false);
    expect(service.updates()).toBe(1);
    appState(true);
    expect(runtime.geolocation.watchPosition).toHaveBeenCalledOnce();
    await service.startTracking();
    expect(runtime.geolocation.watchPosition).toHaveBeenCalledTimes(2);
  });

  it('elimina el listener que termina de registrarse después de destruir el servicio', async () => {
    const { service, runtime } = setup();
    const handle = deferred<PluginListenerHandle>();
    const remove = vi.fn(async () => {});
    runtime.onAppStateChange.mockReturnValueOnce(handle.promise);
    const injector = Injector.create({ providers: [{ provide: LOCATION_RUNTIME, useValue: runtime }] });
    const pending = runInInjectionContext(injector, () => new LocationService());
    pending.ngOnDestroy();
    handle.resolve({ remove });
    await vi.waitFor(() => expect(remove).toHaveBeenCalledOnce());
    service.ngOnDestroy();
  });

  it('reintenta la limpieza si clearWatch falla y nunca recibe callbacks de esa generación', async () => {
    const { service, runtime, callbacks } = setup();
    await service.startTracking();
    runtime.geolocation.clearWatch.mockRejectedValueOnce(new Error('native cleanup failure'));
    await service.stopTracking();
    callbacks[0](position(1));
    expect(service.fix()).toBeNull();
    expect(service.error()?.kind).toBe('unknown');
    await service.stopTracking();
    expect(runtime.geolocation.clearWatch).toHaveBeenCalledTimes(2);
  });
});

describe('LocationService: centro manual y radio de la zona', () => {
  it('permite un centro manual sin fingir que el dispositivo está ahí', async () => {
    const { service } = setup();
    service.setZoneCenter({ latitude: 0, longitude: 0 }, 100);
    expect(service.fix()).toBeNull();
    expect(service.zoneResult()).toBeNull();
    await service.locate();
    expect(service.zoneResult()).toMatchObject({ inside: true, uncertain: false, distanceMeters: 0 });
    service.setRadius(5000);
    expect(service.zone()?.radiusMeters).toBe(2000);
    service.setRadius(NaN);
    expect(service.zone()?.radiusMeters).toBe(2000);
    service.clearZone();
    expect(service.zoneResult()).toBeNull();
  });

  it('ancla aquí sólo cuando hay fix y mantiene el ancla al recibir movimiento', async () => {
    const { service, callbacks } = setup();
    service.setZoneHere();
    expect(service.zone()).toBeNull();
    expect(service.error()?.kind).toBe('unavailable');
    await service.startTracking();
    callbacks[0](position());
    service.setZoneHere();
    callbacks[0](position(1));
    expect(service.zone()).toEqual({ latitude: 0, longitude: 0, radiusMeters: 100 });
    expect(service.zoneResult()?.inside).toBe(false);
  });

  it('conserva la última lectura pero no la usa como aquí si ya perdió vigencia', async () => {
    const { service } = setup();
    await service.locate();
    const fix = service.fix()!;
    vi.spyOn(Date, 'now').mockReturnValue(fix.timestamp + 60_001);
    service.setZoneHere();
    expect(service.fix()).toBe(fix);
    expect(service.zone()).toBeNull();
    expect(service.error()?.kind).toBe('unavailable');
  });
});
