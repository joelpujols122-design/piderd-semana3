import type { OfflineState, OrderReceipt, SavedOrderInput, StoredOrder } from './offline.models';

export interface PersistentStorage {
  create(): Promise<unknown>;
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<unknown>;
}

const STORAGE_KEY = 'piderd:offline:v1';
const copy = <T>(value: T): T => structuredClone(value);

function isStoredOrder(value: unknown): value is StoredOrder {
  if (!value || typeof value !== 'object') return false;
  const order = value as Partial<StoredOrder>;
  return typeof order.id === 'string' && typeof order.createdAt === 'string'
    && typeof order.restaurantId === 'string' && typeof order.restaurantName === 'string'
    && Array.isArray(order.lines) && order.lines.length > 0
    && order.lines.every(line => line && Number.isInteger(line.quantity) && line.quantity > 0
      && line.product && typeof line.product.id === 'string' && typeof line.product.name === 'string'
      && Number.isFinite(line.product.price))
    && (order.deliveryMode === 'delivery' || order.deliveryMode === 'pickup')
    && typeof order.address === 'string' && !!order.totals
    && Number.isFinite(order.totals.total)
    && (order.status === 'pending' || order.status === 'synced');
}

export class QueueRepository {
  private state: OfflineState = { version: 1, orders: [] };
  private initialization?: Promise<void>;
  private writeTail: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly storage: PersistentStorage,
    private readonly changed: (state: OfflineState) => void = () => {},
  ) {}

  init(): Promise<void> {
    if (!this.initialization) {
      this.initialization = this.load();
    }
    return this.initialization;
  }

  private async load(): Promise<void> {
    // create() debe terminar antes de leer o escribir en Ionic Storage.
    await this.storage.create();
    const saved = await this.storage.get(STORAGE_KEY);
    if (saved !== null && saved !== undefined) {
      const candidate = saved as Partial<OfflineState>;
      if (candidate.version !== 1 || !Array.isArray(candidate.orders)
        || !candidate.orders.every(isStoredOrder)
        || (candidate.apiUrl !== undefined && typeof candidate.apiUrl !== 'string')) {
        throw new Error('No se pudieron leer los pedidos guardados. Los datos se conservaron.');
      }
      this.state = copy(candidate as OfflineState);
    }
    this.changed(copy(this.state));
  }

  async snapshot(): Promise<OfflineState> {
    await this.init();
    await this.writeTail;
    return copy(this.state);
  }

  private mutate<T>(change: (next: OfflineState) => T): Promise<T> {
    const operation = this.writeTail.then(async () => {
      await this.init();
      const next = copy(this.state);
      const result = change(next);
      // La pantalla solo recibe el cambio después de la escritura duradera.
      await this.storage.set(STORAGE_KEY, next);
      this.state = next;
      this.changed(copy(next));
      return copy(result);
    });
    this.writeTail = operation.catch(() => {});
    return operation;
  }

  enqueue(input: SavedOrderInput, id: string, createdAt: string): Promise<StoredOrder> {
    const value = copy(input);
    return this.mutate(next => {
      if (next.orders.some(order => order.id === id)) {
        throw new Error('El identificador del pedido ya está en uso.');
      }
      const order: StoredOrder = { ...value, id, createdAt, status: 'pending' };
      if (!isStoredOrder(order)) throw new Error('El pedido no contiene datos válidos.');
      next.orders.push(order);
      return order;
    });
  }

  markSynced(id: string, receipt: OrderReceipt): Promise<StoredOrder> {
    return this.mutate(next => {
      const order = next.orders.find(item => item.id === id);
      if (!order || receipt.id !== id) throw new Error('La confirmación no corresponde al pedido.');
      order.status = 'synced';
      order.syncedAt = receipt.receivedAt;
      order.serverId = receipt.serverId;
      // Se conserva el historial para comprobar la sincronización en pantalla.
      return order;
    });
  }

  setApiUrl(value: string): Promise<void> {
    return this.mutate(next => { next.apiUrl = value; });
  }
}

export interface SyncCallbacks {
  busy(value: boolean): void;
  failed(message: string): void;
  received(order: StoredOrder): void;
}

export class QueueSynchronizer {
  private flight?: Promise<void>;
  private requestedAgain = false;
  private blocked = false;

  constructor(
    private readonly queue: QueueRepository,
    private readonly canSend: () => boolean,
    private readonly send: (order: StoredOrder) => Promise<OrderReceipt>,
    private readonly callbacks: SyncCallbacks,
  ) {}

  sync(): Promise<void> {
    if (this.flight) {
      this.requestedAgain = true;
      return this.flight;
    }
    this.flight = this.flush().finally(() => {
      const again = this.requestedAgain && !this.blocked && this.canSend();
      this.requestedAgain = false;
      this.flight = undefined;
      if (again) void this.sync();
    });
    return this.flight;
  }

  private async flush(): Promise<void> {
    this.blocked = false;
    if (!this.canSend()) return;
    this.callbacks.busy(true);
    try {
      while (this.canSend()) {
        // Se consulta de nuevo: puede haberse guardado otro pedido durante el envío.
        const next = (await this.queue.snapshot()).orders.find(order => order.status === 'pending');
        if (!next || !this.canSend()) break;
        const receipt = await this.send(next);
        if (receipt.accepted !== true || receipt.id !== next.id || !receipt.serverId || !receipt.receivedAt) {
          throw new Error('Respuesta de sincronización no válida.');
        }
        const stored = await this.queue.markSynced(next.id, receipt);
        this.callbacks.received(stored);
      }
    } catch {
      this.blocked = true;
      this.callbacks.failed('No se pudo completar la sincronización. Tus pedidos siguen guardados.');
    } finally {
      this.callbacks.busy(false);
    }
  }
}
