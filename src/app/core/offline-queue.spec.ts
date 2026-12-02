import { describe, expect, it } from 'vitest';
import { PRODUCTS } from './catalog';
import type { OrderReceipt, SavedOrderInput, StoredOrder } from './offline.models';
import { QueueRepository, QueueSynchronizer, type PersistentStorage } from './queue-repository';

const input: SavedOrderInput = {
  restaurantId: 'r1', restaurantName: 'La Cocina Criolla',
  lines: [{ product: PRODUCTS[0], quantity: 1 }], deliveryMode: 'pickup', address: '',
  totals: { subtotal: 300, delivery: 0, total: 300 },
};
const date = '2026-12-01T20:00:00.000Z';
const receipt = (id: string): OrderReceipt => ({ accepted: true, id, serverId: `servidor-${id}`, receivedAt: date });
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
};

class MemoryStorage implements PersistentStorage {
  values = new Map<string, unknown>();
  opened = false;
  createCount = 0;
  failWrite = false;
  async create(): Promise<void> { this.createCount += 1; this.opened = true; }
  async get(key: string): Promise<unknown> {
    if (!this.opened) throw new Error('Storage todavía no está listo.');
    return structuredClone(this.values.get(key) ?? null);
  }
  async set(key: string, value: unknown): Promise<void> {
    if (!this.opened || this.failWrite) throw new Error('No se pudo escribir.');
    this.values.set(key, structuredClone(value));
  }
}

function synchronizer(queue: QueueRepository, send: (order: StoredOrder) => Promise<OrderReceipt>, connected = () => true) {
  const errors: string[] = [];
  const received: string[] = [];
  const sync = new QueueSynchronizer(queue, connected, send, {
    busy: () => {}, failed: message => errors.push(message), received: order => received.push(order.id),
  });
  return { sync, errors, received };
}

describe('pedidos locales y sincronización', () => {
  it('espera create() y conserva un pedido al abrir otra instancia sin conexión', async () => {
    const storage = new MemoryStorage();
    const opened = deferred<void>();
    storage.create = async () => { storage.createCount += 1; await opened.promise; storage.opened = true; };
    const queue = new QueueRepository(storage);
    const saving = queue.enqueue(input, 'pedido-local-1', date);
    await Promise.resolve();
    expect(storage.values.size).toBe(0);
    opened.resolve();
    await saving;
    storage.create = async () => { storage.createCount += 1; storage.opened = true; };
    const reopened = new QueueRepository(storage);
    const restored = await reopened.snapshot();
    expect(restored.orders).toHaveLength(1);
    expect(restored.orders[0].status).toBe('pending');
    expect(restored.orders[0].lines[0].product.name).toBe('Pollo guisado');
  });

  it('no marca guardado ni cambia la memoria si falla la escritura local', async () => {
    const storage = new MemoryStorage();
    const queue = new QueueRepository(storage);
    await queue.init();
    storage.failWrite = true;
    await expect(queue.enqueue(input, 'pedido-disco-1', date)).rejects.toThrow();
    expect((await queue.snapshot()).orders).toHaveLength(0);
    storage.failWrite = false;
    await queue.enqueue(input, 'pedido-disco-2', date);
    expect((await queue.snapshot()).orders[0].id).toBe('pedido-disco-2');
  });

  it('guarda varias acciones simultáneas sin sobrescribir pedidos', async () => {
    const queue = new QueueRepository(new MemoryStorage());
    await Promise.all(Array.from({ length: 8 }, (_, i) => queue.enqueue(input, `pedido-paralelo-${i}`, date)));
    expect((await queue.snapshot()).orders.map(order => order.id)).toEqual(
      Array.from({ length: 8 }, (_, i) => `pedido-paralelo-${i}`));
  });

  it('no envía sin red y conserva toda la cola si falla HTTP', async () => {
    const queue = new QueueRepository(new MemoryStorage());
    await queue.enqueue(input, 'pedido-falla-1', date);
    await queue.enqueue(input, 'pedido-falla-2', date);
    let connected = false;
    let attempts = 0;
    const { sync, errors } = synchronizer(queue, async () => { attempts += 1; throw new Error('HTTP 503'); }, () => connected);
    await sync.sync();
    expect(attempts).toBe(0);
    connected = true;
    await sync.sync();
    expect(attempts).toBe(1);
    expect(errors).toHaveLength(1);
    expect((await queue.snapshot()).orders.every(order => order.status === 'pending')).toBe(true);
  });

  it('marca solo las confirmaciones recibidas y conserva el resto ante un fallo parcial', async () => {
    const queue = new QueueRepository(new MemoryStorage());
    await queue.enqueue(input, 'pedido-parcial-1', date);
    await queue.enqueue(input, 'pedido-parcial-2', date);
    const { sync } = synchronizer(queue, async order => {
      if (order.id === 'pedido-parcial-2') throw new Error('Se perdió la conexión.');
      return receipt(order.id);
    });
    await sync.sync();
    expect((await queue.snapshot()).orders.map(order => order.status)).toEqual(['synced', 'pending']);
  });

  it('una sola sincronización procesa también un pedido añadido durante el envío', async () => {
    const queue = new QueueRepository(new MemoryStorage());
    await queue.enqueue(input, 'pedido-durante-1', date);
    const started = deferred<void>();
    const release = deferred<void>();
    const sent: string[] = [];
    const { sync } = synchronizer(queue, async order => {
      sent.push(order.id);
      if (order.id === 'pedido-durante-1') { started.resolve(); await release.promise; }
      return receipt(order.id);
    });
    const first = sync.sync();
    await started.promise;
    const duplicate = sync.sync();
    expect(duplicate).toBe(first);
    await queue.enqueue(input, 'pedido-durante-2', date);
    release.resolve();
    await first;
    expect(sent).toEqual(['pedido-durante-1', 'pedido-durante-2']);
    expect((await queue.snapshot()).orders.every(order => order.status === 'synced')).toBe(true);
  });

  it('una confirmación de otro ID no retira el pedido pendiente', async () => {
    const queue = new QueueRepository(new MemoryStorage());
    await queue.enqueue(input, 'pedido-recibo-1', date);
    const { sync } = synchronizer(queue, async () => receipt('otro-pedido'));
    await sync.sync();
    expect((await queue.snapshot()).orders[0].status).toBe('pending');
  });

  it('si falla guardar la confirmación, el pedido conserva su ID para el próximo reintento', async () => {
    const storage = new MemoryStorage();
    const queue = new QueueRepository(storage);
    await queue.enqueue(input, 'pedido-ack-1', date);
    let serverAccepted = 0;
    const { sync } = synchronizer(queue, async order => {
      serverAccepted += 1;
      storage.failWrite = true;
      return receipt(order.id);
    });
    await sync.sync();
    expect(serverAccepted).toBe(1);
    expect((await queue.snapshot()).orders[0]).toMatchObject({ id: 'pedido-ack-1', status: 'pending' });
    storage.failWrite = false;
    const restarted = new QueueRepository(storage);
    expect((await restarted.snapshot()).orders[0].id).toBe('pedido-ack-1');
  });

  it('no sustituye datos corruptos por una cola vacía', async () => {
    const storage = new MemoryStorage();
    storage.values.set('piderd:offline:v1', { version: 1, orders: [{ id: 'incompleto' }] });
    const queue = new QueueRepository(storage);
    await expect(queue.init()).rejects.toThrow('Los datos se conservaron');
    expect(storage.values.get('piderd:offline:v1')).toEqual({ version: 1, orders: [{ id: 'incompleto' }] });
  });
});
