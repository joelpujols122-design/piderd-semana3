import { DestroyRef, Injectable, InjectionToken, NgZone, computed, inject, signal } from '@angular/core';
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { Drivers, Storage } from '@ionic/storage';
import { BluetoothInbox, storeBluetoothTransfer, type ReceivedOrder } from './bluetooth-inbox';
import { createSharedOrder, type SharedOrder } from './bluetooth-order';
import { OrderStore } from './order.store';
import type { PersistentStorage } from './queue-repository';

interface PairedDevice { address: string; name: string }
interface BluetoothStatus { supported: boolean; enabled: boolean; permissionGranted: boolean }
type TransferState = 'idle' | 'listening' | 'connecting' | 'sending' | 'receiving' | 'received' | 'sent' | 'error';
interface ReceivedEvent { id: string; payload: unknown; device: PairedDevice }
interface BluetoothPlugin {
  getStatus(): Promise<BluetoothStatus>;
  requestPermissions(): Promise<{ bluetooth: 'granted' | 'denied' }>;
  openSettings(): Promise<void>;
  getPairedDevices(): Promise<{ devices: PairedDevice[] }>;
  receive(options: { timeoutMs: number }): Promise<{ listening: boolean }>;
  send(options: { address: string; payload: SharedOrder }): Promise<{ id: string; confirmed: boolean }>;
  confirmReceived(options: { id: string; success: boolean }): Promise<void>;
  cancel(): Promise<void>;
  addListener(event: 'received', listener: (event: ReceivedEvent) => void): Promise<PluginListenerHandle>;
  addListener(event: 'changed', listener: (event: { state: TransferState; message: string }) => void): Promise<PluginListenerHandle>;
}

const NativeBluetooth = registerPlugin<BluetoothPlugin>('PideRDBluetooth');
export const BLUETOOTH_STORAGE = new InjectionToken<PersistentStorage>('PideRD pedidos Bluetooth', {
  providedIn: 'root', factory: () => new Storage({ name: 'piderd_bluetooth_v1', storeName: 'recibidos',
    driverOrder: [Drivers.IndexedDB, Drivers.LocalStorage] }),
});

@Injectable({ providedIn: 'root' })
export class BluetoothService {
  private readonly zone = inject(NgZone);
  private readonly order = inject(OrderStore);
  readonly android = Capacitor.getPlatform() === 'android';
  readonly status = signal<BluetoothStatus>({ supported: this.android, enabled: false, permissionGranted: false });
  readonly devices = signal<PairedDevice[]>([]);
  readonly state = signal<TransferState>('idle');
  readonly preparing = signal(false);
  readonly ready = signal(false);
  readonly inboxError = signal('');
  readonly message = signal(this.android ? 'Vincula los dos teléfonos antes de comenzar.' : 'Esta función se usa en la aplicación instalada en Android.');
  readonly received = signal<ReceivedOrder[]>([]);
  readonly busy = computed(() => this.preparing() || ['listening', 'connecting', 'sending', 'receiving'].includes(this.state()));
  private readonly inbox = new BluetoothInbox(inject(BLUETOOTH_STORAGE), entries => {
    this.zone.run(() => this.received.set([...entries].reverse()));
  });
  private listeners?: Promise<void>;
  private handles: PluginListenerHandle[] = [];
  private cached?: { signature: string; order: SharedOrder };
  private operationEpoch = 0;

  constructor() {
    void this.inbox.init().then(() => this.ready.set(true)).catch(error => this.inboxError.set(this.errorText(error)));
    inject(DestroyRef).onDestroy(() => {
      if (this.android) void NativeBluetooth.cancel().catch(() => {});
      void this.listeners?.finally(() => this.handles.forEach(handle => void handle.remove()));
    });
  }

  async refresh(): Promise<void> {
    if (!this.android || this.busy()) return;
    this.preparing.set(true);
    try {
      if (!await this.prepare()) return;
      const result = await NativeBluetooth.getPairedDevices();
      this.devices.set(result.devices);
      this.message.set(result.devices.length ? 'Elige el teléfono que va a recibir el pedido.' : 'No hay dispositivos vinculados. Abre los ajustes de Bluetooth.');
      this.state.set('idle');
    } catch (error) { this.showError(error); }
    finally { this.preparing.set(false); }
  }

  async openSettings(): Promise<void> {
    if (!this.android || this.busy()) return;
    try { await NativeBluetooth.openSettings(); }
    catch (error) { this.showError(error); }
  }

  async receive(): Promise<void> {
    if (this.busy() || !this.ready()) return;
    const epoch = ++this.operationEpoch;
    this.preparing.set(true);
    try {
      if (!await this.prepare() || epoch !== this.operationEpoch) return;
      this.state.set('listening');
      this.message.set('Preparando la recepción…');
      await NativeBluetooth.receive({ timeoutMs: 120000 });
    } catch (error) { if (epoch === this.operationEpoch) this.showError(error); }
    finally { this.preparing.set(false); }
  }

  async send(address: string): Promise<void> {
    if (this.busy() || !this.order.count() || !address) return;
    const epoch = ++this.operationEpoch;
    this.preparing.set(true);
    try {
      if (!await this.prepare() || epoch !== this.operationEpoch) return;
      const signature = JSON.stringify([this.order.revision(), this.order.selectedRestaurant().id, this.order.lines(), this.order.deliveryMode()]);
      if (this.cached?.signature !== signature) {
        this.cached = { signature, order: createSharedOrder(this.order.selectedRestaurant(), this.order.lines(), this.order.deliveryMode()) };
      }
      this.state.set('connecting');
      this.message.set('Conectando con el otro teléfono…');
      const result = await NativeBluetooth.send({ address, payload: this.cached.order });
      if (!result.confirmed || result.id !== this.cached.order.id) throw new Error('No se pudo confirmar el guardado en el otro teléfono.');
      this.state.set('sent');
      this.message.set('El otro teléfono confirmó que guardó el pedido.');
    } catch (error) { if (epoch === this.operationEpoch) this.showError(error); }
    finally { this.preparing.set(false); }
  }

  async cancel(): Promise<void> {
    if (!this.android) return;
    this.operationEpoch++;
    try { await NativeBluetooth.cancel(); this.state.set('idle'); this.message.set('Operación cancelada. Puedes comenzar de nuevo.'); }
    catch (error) { this.showError(error); }
  }

  private async prepare(): Promise<boolean> {
    if (!this.android) return false;
    await this.ensureListeners();
    let status = await NativeBluetooth.getStatus();
    if (!status.supported) throw new Error('Este dispositivo no admite Bluetooth.');
    if (!status.permissionGranted) {
      const permission = await NativeBluetooth.requestPermissions();
      if (permission.bluetooth !== 'granted') throw new Error('Permite el acceso a dispositivos cercanos en los ajustes de la aplicación.');
      status = await NativeBluetooth.getStatus();
    }
    this.status.set(status);
    if (!status.enabled) throw new Error('Activa Bluetooth en los dos teléfonos desde los ajustes.');
    return true;
  }

  private ensureListeners(): Promise<void> {
    return this.listeners ??= this.attachListeners().catch(error => { this.listeners = undefined; throw error; });
  }

  private async attachListeners(): Promise<void> {
    const handles: PluginListenerHandle[] = [];
    try {
      handles.push(await NativeBluetooth.addListener('received', event => void this.accept(event)));
      handles.push(await NativeBluetooth.addListener('changed', event => this.zone.run(() => {
        this.state.set(event.state); this.message.set(event.message);
      })));
      this.handles = handles;
    } catch (error) {
      await Promise.all(handles.map(handle => handle.remove()));
      throw error;
    }
  }

  private async accept(event: ReceivedEvent): Promise<void> {
    try {
      await storeBluetoothTransfer(this.inbox, event, receipt => NativeBluetooth.confirmReceived(receipt));
    } catch (error) { this.zone.run(() => this.showError(error)); }
  }

  private errorText(error: unknown): string {
    return error instanceof Error ? error.message : 'No se pudo completar la operación. Revisa los dos teléfonos y vuelve a intentar.';
  }
  private showError(error: unknown): void { this.state.set('error'); this.message.set(this.errorText(error)); }
}
