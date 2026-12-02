import { Component, inject } from '@angular/core';
import { IonIcon } from '@ionic/angular';
import { addIcons } from 'ionicons';
import { cloudOfflineOutline, syncOutline, wifiOutline } from 'ionicons/icons';
import { NetworkService } from '../core/network.service';
import { OfflineOrdersService } from '../core/offline-orders.service';

@Component({
  selector: 'app-connectivity-banner',
  standalone: true,
  imports: [IonIcon],
  template: `
    <div class="connection-banner" [class.is-offline]="network.connected() === false"
      role="status" aria-live="polite" data-testid="network-banner">
      <ion-icon [name]="network.connected() === false ? 'cloud-offline-outline' : 'wifi-outline'" aria-hidden="true" />
      <div><strong data-testid="network-label">{{ network.error() ? 'Estado de red no disponible' : network.statusLabel() }}</strong>
        @if (network.error()) {
          <span>{{ network.error() }} Tus pedidos se pueden guardar en este dispositivo.</span>
        } @else if (network.connected() === false) {
          <span>Estás sin conexión, tus datos se guardarán localmente.</span>
        } @else if (saved.syncing()) {
          <span data-testid="sync-running">Sincronizando los pedidos guardados…</span>
        } @else if (saved.pendingCount()) {
          <span>{{ saved.pendingCount() }} {{ saved.pendingCount() === 1 ? 'pedido pendiente' : 'pedidos pendientes' }} de sincronizar.</span>
        } @else if (network.connected() === true) {
          <span>{{ network.connectionType() === 'wifi' ? 'Conexión WiFi' : network.connectionType() === 'cellular' ? 'Datos móviles' : 'Red disponible' }}</span>
        }
      </div>
      @if (saved.syncing()) { <ion-icon class="sync-rotating" name="sync-outline" aria-label="Sincronizando" /> }
    </div>
  `,
})
export class ConnectivityBannerComponent {
  readonly network = inject(NetworkService);
  readonly saved = inject(OfflineOrdersService);
  constructor() { addIcons({ cloudOfflineOutline, syncOutline, wifiOutline }); }
}
