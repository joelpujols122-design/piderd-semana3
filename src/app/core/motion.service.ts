import { DestroyRef, Injectable, NgZone, inject, signal } from '@angular/core';
import { App } from '@capacitor/app';
import type { PluginListenerHandle } from '@capacitor/core';
import { Motion } from '@capacitor/motion';
import { gravityReading, type MotionReading } from './motion-utils';

export type { MotionReading } from './motion-utils';

type MotionPermissionConstructor = typeof DeviceMotionEvent & {
  requestPermission?: () => Promise<'granted' | 'denied'>;
};

@Injectable({ providedIn: 'root' })
export class MotionService {
  private readonly zone = inject(NgZone);
  private readonly activeState = signal(false);
  private readonly busyState = signal(false);
  private readonly readingState = signal<MotionReading | null>(null);
  private readonly errorState = signal<string | null>(null);
  private readonly samplesState = signal(0);
  private readonly statusState = signal('Sensor detenido');
  readonly active = this.activeState.asReadonly();
  readonly busy = this.busyState.asReadonly();
  readonly reading = this.readingState.asReadonly();
  readonly error = this.errorState.asReadonly();
  readonly samples = this.samplesState.asReadonly();
  readonly status = this.statusState.asReadonly();
  private generation = 0;
  private destroyed = false;
  private motionHandle?: PluginListenerHandle;
  private appHandle?: PluginListenerHandle;
  private silenceTimer?: ReturnType<typeof setTimeout>;
  private sampleCount = 0;
  private lastPublished = -Infinity;
  private readonly onVisibilityChange = (): void => {
    if (document.hidden) void this.suspend();
  };

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      void this.endSession('Sensor detenido');
    });
  }

  /** Llamar directamente desde un gesto del usuario: iOS exige ese contexto. */
  async start(): Promise<void> {
    if (this.destroyed || this.active() || this.busy()) return;
    const generation = ++this.generation;
    this.busyState.set(true);
    this.errorState.set(null);
    this.readingState.set(null);
    this.samplesState.set(0);
    this.sampleCount = 0;
    this.lastPublished = -Infinity;
    this.statusState.set('Preparando acelerómetro…');
    try {
      if (typeof window === 'undefined' || typeof DeviceMotionEvent === 'undefined') {
        throw new Error('Este navegador o dispositivo no ofrece acceso al acelerómetro. Prueba la app en un teléfono con sensor de movimiento.');
      }
      const motionEvent = DeviceMotionEvent as MotionPermissionConstructor;
      // Ningún await precede a esta solicitud: conserva el gesto del botón en iOS.
      if (typeof motionEvent.requestPermission === 'function') {
        const permission = await motionEvent.requestPermission();
        if (!this.isCurrent(generation)) return;
        if (permission !== 'granted') {
          throw new Error('No se concedió acceso al movimiento. Permite los sensores en los ajustes del navegador y vuelve a activar el acelerómetro.');
        }
      }
      if (!this.isCurrent(generation)) return;
      if (typeof document !== 'undefined' && document.hidden) {
        await this.suspend();
        return;
      }
      const appHandle = await App.addListener('appStateChange', ({ isActive }) => {
        if (!isActive && this.isCurrent(generation)) void this.suspend();
      });
      if (!this.isCurrent(generation)) { await appHandle.remove(); return; }
      this.appHandle = appHandle;
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', this.onVisibilityChange);
      }
      const motionHandle = await this.zone.runOutsideAngular(() => Motion.addListener('accel', event => {
        if (!this.isCurrent(generation)) return;
        // Capacitor separa acceleration (sin gravedad) de accelerationIncludingGravity.
        const reading = gravityReading(event.accelerationIncludingGravity, Date.now());
        if (!reading) return;
        this.sampleCount++;
        this.armSilenceTimer(generation);
        if (reading.timestamp - this.lastPublished < 200) return;
        this.lastPublished = reading.timestamp;
        this.zone.run(() => {
          this.readingState.set(reading);
          this.samplesState.set(this.sampleCount);
          this.statusState.set('Recibiendo aceleración con gravedad');
          this.errorState.set(null);
        });
      }));
      if (!this.isCurrent(generation)) { await motionHandle.remove(); return; }
      this.motionHandle = motionHandle;
      // La app pudo ocultarse mientras el plugin devolvía su suscripción.
      if (typeof document !== 'undefined' && document.hidden) {
        await this.suspend();
        return;
      }
      this.activeState.set(true);
      this.statusState.set(this.reading() ? 'Recibiendo aceleración con gravedad' : 'Esperando la primera lectura real…');
      this.armSilenceTimer(generation);
    } catch (error) {
      if (!this.isCurrent(generation)) return;
      await this.endSession('No se pudo activar el sensor');
      // Una nueva activación nunca recibe el resultado tardío de la anterior.
      if (this.generation === generation + 1 && !this.destroyed) {
        this.errorState.set(error instanceof Error ? error.message : 'No se pudo acceder al sensor de movimiento. Revisa los permisos y vuelve a intentarlo.');
      }
    } finally {
      if (this.isCurrent(generation)) this.busyState.set(false);
    }
  }

  stop(): Promise<void> { return this.endSession('Sensor detenido'); }

  suspend(): Promise<void> {
    return this.endSession('Sensor pausado al salir. Actívalo de nuevo para continuar.');
  }

  private isCurrent(generation: number): boolean {
    return !this.destroyed && generation === this.generation;
  }

  private armSilenceTimer(generation: number): void {
    if (this.silenceTimer !== undefined) clearTimeout(this.silenceTimer);
    this.silenceTimer = setTimeout(() => {
      if (!this.isCurrent(generation)) return;
      this.zone.run(() => {
        void this.endSession('Sensor sin lecturas');
        this.errorState.set('No se recibieron lecturas durante 10 segundos. Comprueba que el teléfono tenga acelerómetro y que el navegador permita los sensores de movimiento.');
      });
    }, 10_000);
  }

  private async endSession(status: string): Promise<void> {
    const generation = ++this.generation;
    if (this.silenceTimer !== undefined) clearTimeout(this.silenceTimer);
    this.silenceTimer = undefined;
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
    }
    const handles = [this.motionHandle, this.appHandle];
    this.motionHandle = undefined;
    this.appHandle = undefined;
    this.zone.run(() => {
      this.activeState.set(false);
      this.busyState.set(false);
      this.samplesState.set(this.sampleCount);
      this.statusState.set(status);
    });
    const removed = await Promise.allSettled(handles.map(handle => handle?.remove()));
    if (this.generation === generation && removed.some(result => result.status === 'rejected')) {
      this.zone.run(() => this.errorState.set('No se pudo cerrar una suscripción del sensor. Sal de la pantalla e inténtalo de nuevo.'));
    }
  }
}
