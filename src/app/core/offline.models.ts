import type { CartLine, DeliveryMode } from './catalog';

export interface SavedOrderInput {
  restaurantId: string;
  restaurantName: string;
  lines: CartLine[];
  deliveryMode: DeliveryMode;
  address: string;
  totals: { subtotal: number; delivery: number; total: number };
}

export interface StoredOrder extends SavedOrderInput {
  id: string;
  createdAt: string;
  status: 'pending' | 'synced';
  syncedAt?: string;
  serverId?: string;
}

export interface OrderReceipt {
  accepted: true;
  id: string;
  serverId: string;
  receivedAt: string;
}

export interface OfflineState {
  version: 1;
  orders: StoredOrder[];
  apiUrl?: string;
}
