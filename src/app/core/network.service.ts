import { DestroyRef, Injectable, NgZone, computed, inject, signal } from '@angular/core';
import type { PluginListenerHandle } from '@capacitor/core';
import { Network, type ConnectionStatus, type ConnectionType } from '@capacitor/network';

@Injectable({ providedIn: 'root' })
export class NetworkService {
  private readonly zone = inject(NgZone);
  private readonly destroyRef = inject(DestroyRef);
  private listener?: PluginListenerHandle;
  private destroyed = false;
  private revision = 0;
  readonly connected = signal<boolean | null>(null);
  readonly connectionType = signal<ConnectionType>('unknown');
  readonly error = signal<string | null>(null);
  readonly statusLabel = computed(() => this.connected() === null
    ? 'Revisando conexión' : this.connected() ? 'En línea' : 'Sin conexión');
  readonly readyPromise = this.start();

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.destroyed = true;
      // Solo se elimina este listener; otros servicios pueden usar Network.
      void this.listener?.remove().catch(() => {});
    });
  }

  private update(status: ConnectionStatus): void {
    if (this.destroyed) return;
    this.zone.run(() => {
      this.connected.set(status.connected);
      this.connectionType.set(status.connectionType);
      this.error.set(null);
    });
  }

  private async start(): Promise<void> {
    try {
      const listener = await Network.addListener('networkStatusChange', status => {
        this.revision += 1;
        this.update(status);
      });
      if (this.destroyed) {
        await listener.remove();
        return;
      }
      this.listener = listener;
      const revision = this.revision;
      const initial = await Network.getStatus();
      // Una lectura inicial tardía no debe reemplazar un cambio más reciente.
      if (revision === this.revision) this.update(initial);
    } catch {
      if (!this.destroyed) this.zone.run(() => this.error.set('No se pudo comprobar el estado de la red.'));
    }
  }
}
