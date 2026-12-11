import { describe, expect, it, vi } from 'vitest';
import { BluetoothInbox, storeBluetoothTransfer, type ReceivedOrder } from './bluetooth-inbox';
import { createSharedOrder, parseSharedOrder, type SharedOrder } from './bluetooth-order';
import { PRODUCTS, RESTAURANTS } from './catalog';
import type { PersistentStorage } from './queue-repository';

class MemoryStorage implements PersistentStorage {
  saved: unknown = null;
  writes = 0;
  failNext = false;
  beforeWrite?: () => Promise<void>;
  async create(): Promise<void> {}
  async get(): Promise<unknown> { return structuredClone(this.saved); }
  async set(_key: string, value: unknown): Promise<void> {
    this.writes++;
    await this.beforeWrite?.();
    if (this.failNext) { this.failNext = false; throw new Error('Almacenamiento no disponible'); }
    this.saved = structuredClone(value);
  }
}

function order(id = 'pedido-1', quantity = 1): SharedOrder {
  return createSharedOrder(RESTAURANTS[0], [{ product: PRODUCTS[0], quantity }],
    'delivery', id, '2026-12-10T12:00:00.000Z');
}
function transfer(payload = order()) {
  return { id: payload.id, payload, device: { name: 'Restaurante' } };
}
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

describe('resumen Bluetooth', () => {
  it('conserva productos y total del pedido, sin incluir dirección ni datos ajenos al resumen', () => {
    const original = order();
    const clean = parseSharedOrder({ ...original, address: 'Dirección que no debe compartirse', password: 'extra' });
    expect(clean).toEqual(original);
    expect(clean.totals).toEqual({ subtotal: 300, delivery: 80, total: 380 });
    expect(clean).not.toHaveProperty('address');
    expect(clean).not.toHaveProperty('password');
  });

  it('crea un resumen para recoger sin cobrar delivery', () => {
    const pickup = createSharedOrder(RESTAURANTS[0], [{ product: PRODUCTS[0], quantity: 2 }],
      'pickup', 'recoger-1', '2026-12-10T12:00:00.000Z');
    expect(pickup.totals).toEqual({ subtotal: 600, delivery: 0, total: 600 });
  });

  const invalidCases: [string, (value: SharedOrder) => unknown][] = [
    ['total alterado', value => ({ ...value, totals: { ...value.totals, total: 1 } })],
    ['subtotal alterado', value => ({ ...value, totals: { ...value.totals, subtotal: 1 } })],
    ['delivery alterado', value => ({ ...value, totals: { ...value.totals, delivery: 0 } })],
    ['cantidad fraccionaria', value => ({ ...value, items: [{ ...value.items[0], quantity: 1.5 }] })],
    ['cantidad cero', value => ({ ...value, items: [{ ...value.items[0], quantity: 0 }] })],
    ['cantidad fuera del límite', value => ({ ...value, items: [{ ...value.items[0], quantity: 21 }] })],
    ['precio negativo', value => ({ ...value, items: [{ ...value.items[0], unitPrice: -1 }] })],
    ['precio con precisión no admitida', value => ({ ...value, items: [{ ...value.items[0], unitPrice: 300.001 }] })],
    ['precio no finito', value => ({ ...value, items: [{ ...value.items[0], unitPrice: Infinity }] })],
    ['producto duplicado', value => ({ ...value, items: [value.items[0], value.items[0]] })],
    ['pedido vacío', value => ({ ...value, items: [] })],
    ['versión incompatible', value => ({ ...value, version: 2 })],
    ['moneda incompatible', value => ({ ...value, currency: 'USD' })],
    ['fecha ilegible', value => ({ ...value, createdAt: 'sin fecha' })],
    ['carácter de control', value => ({ ...value, restaurant: { ...value.restaurant, name: 'Local\nOtro' } })],
    ['mensaje excesivo', value => ({ ...value, extra: 'x'.repeat(12001) })],
  ];
  it.each(invalidCases)('rechaza %s antes de guardarlo', (_name, change) => {
    expect(() => parseSharedOrder(change(order()))).toThrow();
  });
});

describe('recepción y confirmación Bluetooth', () => {
  it('espera el guardado duradero antes de confirmar y recupera el pedido al volver a abrir', async () => {
    const storage = new MemoryStorage();
    const entered = deferred();
    const release = deferred();
    storage.beforeWrite = async () => { entered.resolve(); await release.promise; };
    const inbox = new BluetoothInbox(storage);
    const confirm = vi.fn(async () => {});
    const receiving = storeBluetoothTransfer(inbox, transfer(), confirm);
    await entered.promise;
    expect(confirm).not.toHaveBeenCalled();
    expect(storage.saved).toBeNull();
    release.resolve();
    const received = await receiving;
    expect(confirm).toHaveBeenCalledWith({ id: 'pedido-1', success: true });
    const restored: ReceivedOrder[][] = [];
    await new BluetoothInbox(storage, entries => restored.push(entries)).init();
    expect(restored.at(-1)).toEqual([received]);
  });

  it('rechaza un fallo de almacenamiento sin publicar el pedido y permite volver a intentarlo', async () => {
    const storage = new MemoryStorage();
    storage.failNext = true;
    const changes: ReceivedOrder[][] = [];
    const inbox = new BluetoothInbox(storage, entries => changes.push(entries));
    const confirm = vi.fn(async () => {});
    await expect(storeBluetoothTransfer(inbox, transfer(), confirm)).rejects.toThrow('Almacenamiento');
    expect(confirm).toHaveBeenLastCalledWith({ id: 'pedido-1', success: false });
    expect(storage.saved).toBeNull();
    expect(changes.flat()).toEqual([]);
    await storeBluetoothTransfer(inbox, transfer(), confirm);
    expect(confirm).toHaveBeenLastCalledWith({ id: 'pedido-1', success: true });
    expect(changes.at(-1)).toHaveLength(1);
  });

  it('no duplica un pedido al reenviarlo después de perder la confirmación', async () => {
    const storage = new MemoryStorage();
    const inbox = new BluetoothInbox(storage);
    await expect(storeBluetoothTransfer(inbox, transfer(), async () => {
      throw new Error('Se perdió la respuesta');
    })).rejects.toThrow('Se perdió');
    const savedOnce = structuredClone(storage.saved);
    const confirm = vi.fn(async () => {});
    await storeBluetoothTransfer(inbox, transfer(), confirm);
    expect(storage.writes).toBe(1);
    expect(storage.saved).toEqual(savedOnce);
    expect(confirm).toHaveBeenCalledWith({ id: 'pedido-1', success: true });
  });

  it('rechaza un mismo identificador con contenido distinto sin reemplazar el original', async () => {
    const storage = new MemoryStorage();
    const inbox = new BluetoothInbox(storage);
    await storeBluetoothTransfer(inbox, transfer(), async () => {});
    const original = structuredClone(storage.saved);
    const confirm = vi.fn(async () => {});
    await expect(storeBluetoothTransfer(inbox, transfer(order('pedido-1', 2)), confirm))
      .rejects.toThrow('identificador');
    expect(confirm).toHaveBeenCalledWith({ id: 'pedido-1', success: false });
    expect(storage.saved).toEqual(original);
    expect(storage.writes).toBe(1);
  });

  it('serializa llegadas simultáneas y deduplica incluso si ambas llegan antes del guardado', async () => {
    const storage = new MemoryStorage();
    const inbox = new BluetoothInbox(storage);
    const confirm = vi.fn(async () => {});
    const entries = await Promise.all([
      storeBluetoothTransfer(inbox, transfer(), confirm),
      storeBluetoothTransfer(inbox, transfer(), confirm),
      storeBluetoothTransfer(inbox, transfer(order('pedido-2')), confirm),
    ]);
    expect(entries[0]).toEqual(entries[1]);
    expect(storage.writes).toBe(2);
    expect((storage.saved as { entries: ReceivedOrder[] }).entries).toHaveLength(2);
    expect(confirm).toHaveBeenCalledTimes(3);
  });

  it('rechaza un identificador de transporte diferente al del resumen', async () => {
    const storage = new MemoryStorage();
    const confirm = vi.fn(async () => {});
    await expect(storeBluetoothTransfer(new BluetoothInbox(storage), { ...transfer(), id: 'otro' }, confirm))
      .rejects.toThrow('no coincide');
    expect(confirm).toHaveBeenCalledWith({ id: 'otro', success: false });
    expect(storage.writes).toBe(0);
  });

  it('conserva un historial ilegible sin sobrescribirlo ni confirmar una recepción', async () => {
    const storage = new MemoryStorage();
    storage.saved = { version: 1, entries: [{ order: { id: 'roto' } }] };
    const original = structuredClone(storage.saved);
    const confirm = vi.fn(async () => {});
    await expect(storeBluetoothTransfer(new BluetoothInbox(storage), transfer(), confirm))
      .rejects.toThrow('se conservaron');
    expect(confirm).toHaveBeenCalledWith({ id: 'pedido-1', success: false });
    expect(storage.saved).toEqual(original);
    expect(storage.writes).toBe(0);
  });
});
