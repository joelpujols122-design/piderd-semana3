import { parseSharedOrder, type SharedOrder } from './bluetooth-order';
import type { PersistentStorage } from './queue-repository';

export interface ReceivedOrder {
  order: SharedOrder;
  receivedAt: string;
  peerName: string;
}

const KEY = 'piderd:bluetooth:inbox:v1';
const copy = <T>(value: T): T => structuredClone(value);

export class BluetoothInbox {
  private entries: ReceivedOrder[] = [];
  private initialization?: Promise<void>;
  private writeTail: Promise<unknown> = Promise.resolve();

  constructor(private readonly storage: PersistentStorage,
    private readonly changed: (entries: ReceivedOrder[]) => void = () => {}) {}

  init(): Promise<void> {
    return this.initialization ??= this.load();
  }

  private async load(): Promise<void> {
    await this.storage.create();
    const saved = await this.storage.get(KEY);
    if (saved !== null && saved !== undefined) {
      try {
        const value = saved as { version: number; entries: ReceivedOrder[] };
        if (value.version !== 1 || !Array.isArray(value.entries) || value.entries.length > 100) throw new Error();
        const ids = new Set<string>();
        this.entries = value.entries.map(entry => {
          const order = parseSharedOrder(entry.order);
          if (ids.has(order.id) || typeof entry.peerName !== 'string' || entry.peerName.length > 100
            || typeof entry.receivedAt !== 'string' || !Number.isFinite(Date.parse(entry.receivedAt))) throw new Error();
          ids.add(order.id);
          return { order, receivedAt: entry.receivedAt, peerName: entry.peerName };
        });
      } catch {
        throw new Error('No se pudieron leer los pedidos recibidos. Los datos guardados se conservaron.');
      }
    }
    this.changed(copy(this.entries));
  }

  save(order: SharedOrder, peerName: string): Promise<ReceivedOrder> {
    const operation = this.writeTail.then(async () => {
      await this.init();
      const clean = parseSharedOrder(order);
      const existing = this.entries.find(entry => entry.order.id === clean.id);
      if (existing) {
        if (JSON.stringify(existing.order) !== JSON.stringify(clean)) {
          throw new Error('Ya existe un pedido diferente con ese identificador.');
        }
        return copy(existing);
      }
      if (this.entries.length >= 100) throw new Error('Se alcanzó el límite de pedidos recibidos de esta práctica.');
      const entry = { order: clean, peerName: peerName.trim().slice(0, 100) || 'Otro teléfono', receivedAt: new Date().toISOString() };
      const next = [...this.entries, entry];
      await this.storage.set(KEY, { version: 1, entries: next });
      this.entries = next;
      this.changed(copy(next));
      return copy(entry);
    });
    this.writeTail = operation.catch(() => {});
    return operation;
  }
}

export async function storeBluetoothTransfer(inbox: BluetoothInbox,
  event: { id: string; payload: unknown; device: { name: string } },
  confirm: (receipt: { id: string; success: boolean }) => Promise<void>): Promise<ReceivedOrder> {
  let entry: ReceivedOrder;
  try {
    const order = parseSharedOrder(event.payload);
    if (order.id !== event.id) throw new Error('El identificador del pedido recibido no coincide.');
    entry = await inbox.save(order, event.device.name);
  } catch (error) {
    await confirm({ id: event.id, success: false }).catch(() => {});
    throw error;
  }
  await confirm({ id: event.id, success: true });
  return entry;
}
