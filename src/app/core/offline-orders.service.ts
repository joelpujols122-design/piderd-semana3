import { DestroyRef, Injectable, InjectionToken, NgZone, computed, effect, inject, signal } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { Drivers, Storage } from '@ionic/storage';
import { NetworkService } from './network.service';
import type { OrderReceipt, SavedOrderInput, StoredOrder } from './offline.models';
import { QueueRepository, QueueSynchronizer, type PersistentStorage } from './queue-repository';

export const ORDER_STORAGE = new InjectionToken<PersistentStorage>('PideRD Ionic Storage', {
  providedIn: 'root',
  factory: () => new Storage({ name: 'piderd_semana4', storeName: 'pedidos',
    driverOrder: [Drivers.IndexedDB, Drivers.LocalStorage] }),
});

@Injectable({ providedIn: 'root' })
export class OfflineOrdersService {
  readonly network = inject(NetworkService);
  private readonly storage = inject(ORDER_STORAGE);
  private readonly zone = inject(NgZone);
  private readonly destroyRef = inject(DestroyRef);
  private readonly defaultUrl = Capacitor.isNativePlatform()
    ? 'http://10.0.2.2:4404/api/pedidos' : '/api/pedidos';
  readonly orders = signal<StoredOrder[]>([]);
  readonly pendingCount = computed(() => this.orders().filter(order => order.status === 'pending').length);
  readonly syncing = signal(false);
  readonly lastSync = signal<string | null>(null);
  readonly error = signal<string | null>(null);
  readonly ready = signal(false);
  readonly apiUrl = signal(this.defaultUrl);
  private destroyed = false;
  private initialization?: Promise<void>;
  private readonly queue = new QueueRepository(this.storage, state => {
    this.zone.run(() => {
      this.orders.set([...state.orders].reverse());
      this.apiUrl.set(state.apiUrl || this.defaultUrl);
      this.lastSync.set(state.orders.map(order => order.syncedAt || '').sort().at(-1) || null);
    });
  });
  private readonly synchronizer = new QueueSynchronizer(this.queue,
    () => !this.destroyed && this.ready() && this.network.connected() === true,
    order => this.send(order), {
      busy: value => this.zone.run(() => { this.syncing.set(value); if (value) this.error.set(null); }),
      failed: message => this.zone.run(() => this.error.set(message)),
      received: () => {},
    });

  constructor() {
    effect(() => {
      if (this.ready() && this.network.connected() === true) this.requestSync();
    });
    // También se vuelve a intentar si el servidor arranca después de la app.
    const retry = setInterval(() => {
      if (this.pendingCount() && this.network.connected() === true) this.requestSync();
    }, 15_000);
    this.destroyRef.onDestroy(() => { this.destroyed = true; clearInterval(retry); });
    void this.init().catch(() => {});
  }

  init(): Promise<void> {
    if (!this.initialization) {
      this.initialization = this.initialize();
    }
    return this.initialization;
  }

  private async initialize(): Promise<void> {
    try {
      await this.queue.init();
      if (this.destroyed) return;
      this.zone.run(() => this.ready.set(true));
      void this.network.readyPromise.then(() => {
        if (!this.destroyed && this.network.connected() === true) this.requestSync();
      });
    } catch (error) {
      this.zone.run(() => this.error.set('No se pudo abrir el almacenamiento local. No confirmes el pedido todavía.'));
      throw error;
    }
  }

  async save(input: SavedOrderInput): Promise<StoredOrder> {
    await this.init();
    const id = typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID() : `piderd-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    try {
      // Incluso con red, el pedido se guarda primero en el dispositivo.
      const saved = await this.queue.enqueue(input, id, new Date().toISOString());
      this.error.set(null);
      if (this.network.connected() === true) this.requestSync();
      return saved;
    } catch (error) {
      this.error.set('No se pudo guardar el pedido en este dispositivo. Vuelve a intentarlo.');
      throw error;
    }
  }

  async sync(): Promise<void> {
    await this.init();
    await this.synchronizer.sync();
  }

  private requestSync(): void {
    void this.sync().catch(() => {
      if (!this.destroyed) this.zone.run(() => this.error.set('No se pudo abrir el almacenamiento local. Los pedidos no se enviaron.'));
    });
  }

  async setApiUrl(value: string): Promise<void> {
    const trimmed = value.trim();
    let normalized = trimmed || this.defaultUrl;
    if (normalized !== '/api/pedidos') {
      let parsed: URL;
      try { parsed = new URL(normalized); } catch { throw new Error('Escribe una URL completa, por ejemplo http://192.168.1.10:4404/api/pedidos.'); }
      if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || parsed.search || parsed.hash) {
        throw new Error('Usa una dirección HTTP o HTTPS sin usuario, contraseña ni parámetros.');
      }
      if (parsed.pathname === '/') parsed.pathname = '/api/pedidos';
      normalized = parsed.toString().replace(/\/$/, '');
    }
    await this.init();
    await this.queue.setApiUrl(normalized);
    this.error.set(null);
    if (this.network.connected() === true) this.requestSync();
  }

  private async send(order: StoredOrder): Promise<OrderReceipt> {
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), 10_000);
    try {
      const { status: _status, syncedAt: _syncedAt, serverId: _serverId, ...payload } = order;
      const response = await fetch(this.apiUrl(), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload), signal: timeout.signal,
      });
      if (!response.ok) throw new Error(`Sincronización rechazada: ${response.status}`);
      const receipt = await response.json() as OrderReceipt;
      if (receipt.accepted !== true || receipt.id !== order.id || typeof receipt.serverId !== 'string'
        || typeof receipt.receivedAt !== 'string' || !Number.isFinite(Date.parse(receipt.receivedAt))) {
        throw new Error('El servidor no confirmó el pedido enviado.');
      }
      return receipt;
    } finally {
      clearTimeout(timer);
    }
  }
}
