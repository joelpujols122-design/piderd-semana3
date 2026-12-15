import type { CartLine, DeliveryMode, Restaurant } from './catalog';
import { DELIVERY_FEE, MAX_QUANTITY, orderTotals } from './order-utils';

export interface SharedOrder {
  version: 1;
  id: string;
  createdAt: string;
  restaurant: { id: string; name: string };
  items: { id: string; name: string; quantity: number; unitPrice: number }[];
  deliveryMode: DeliveryMode;
  totals: { subtotal: number; delivery: number; total: number };
  currency: 'DOP';
}

const invalid = () => new Error('El resumen recibido no es un pedido válido de PideRD.');
const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalid();
  return value as Record<string, unknown>;
};
function text(value: unknown, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || /[\u0000-\u001f]/u.test(value)) throw invalid();
  return value.trim();
}
function amount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100000
    || Math.abs(value * 100 - Math.round(value * 100)) > 0.00001) throw invalid();
  return value;
}

export function parseSharedOrder(input: unknown): SharedOrder {
  if (new TextEncoder().encode(JSON.stringify(input) ?? '').length > 12000) throw invalid();
  const value = object(input);
  const restaurant = object(value['restaurant']);
  const totals = object(value['totals']);
  const createdAt = text(value['createdAt'], 30);
  if (value['version'] !== 1 || value['currency'] !== 'DOP' || !Number.isFinite(Date.parse(createdAt))
    || (value['deliveryMode'] !== 'pickup' && value['deliveryMode'] !== 'delivery')
    || !Array.isArray(value['items']) || value['items'].length < 1 || value['items'].length > 20) throw invalid();
  const ids = new Set<string>();
  const items = value['items'].map((entry: unknown) => {
    const item = object(entry);
    const id = text(item['id'], 60);
    const quantity = item['quantity'];
    if (ids.has(id) || typeof quantity !== 'number' || !Number.isInteger(quantity)
      || quantity < 1 || quantity > MAX_QUANTITY) throw invalid();
    ids.add(id);
    return { id, name: text(item['name'], 100), quantity, unitPrice: amount(item['unitPrice']) };
  });
  const subtotalCents = items.reduce((sum, item) => sum + Math.round(item.unitPrice * 100) * item.quantity, 0);
  const delivery = value['deliveryMode'] === 'delivery' && subtotalCents > 0 ? DELIVERY_FEE : 0;
  if (Math.round(amount(totals['subtotal']) * 100) !== subtotalCents
    || amount(totals['delivery']) !== delivery
    || Math.round(amount(totals['total']) * 100) !== subtotalCents + delivery * 100) throw invalid();
  return {
    version: 1, id: text(value['id'], 100), createdAt,
    restaurant: { id: text(restaurant['id'], 60), name: text(restaurant['name'], 100) }, items,
    deliveryMode: value['deliveryMode'],
    totals: { subtotal: subtotalCents / 100, delivery, total: subtotalCents / 100 + delivery }, currency: 'DOP',
  };
}

export function createSharedOrder(restaurant: Restaurant, lines: readonly CartLine[], mode: DeliveryMode,
  id: string = crypto.randomUUID(), createdAt = new Date().toISOString()): SharedOrder {
  return parseSharedOrder({ version: 1, id, createdAt,
    restaurant: { id: restaurant.id, name: restaurant.name },
    items: lines.map(line => ({ id: line.product.id, name: line.product.name,
      quantity: line.quantity, unitPrice: line.product.price })),
    deliveryMode: mode, totals: orderTotals(lines, mode), currency: 'DOP',
  });
}
