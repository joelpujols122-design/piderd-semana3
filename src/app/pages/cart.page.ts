import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonRouterLink, IonHeader, IonToolbar, IonButtons, IonMenuButton, IonTitle, IonContent, IonButton, IonIcon, IonCard, IonCardContent, IonList, IonItemSliding, IonItem, IonItemOptions, IonItemOption, IonRadioGroup, IonRadio, IonInput, ToastController } from '@ionic/angular';
import { CartLine, DeliveryMode } from '../core/catalog';
import { OrderStore } from '../core/order.store';
import { MAX_QUANTITY, addressRequired, money } from '../core/order-utils';
import { ConnectivityBannerComponent } from '../components/connectivity-banner.component';
import { OfflineOrdersService } from '../core/offline-orders.service';
import { NetworkService } from '../core/network.service';

@Component({
  selector: 'app-cart', standalone: true,
  imports: [ConnectivityBannerComponent, IonRouterLink, RouterLink, IonHeader, IonToolbar, IonButtons, IonMenuButton, IonTitle, IonContent, IonButton, IonIcon, IonCard, IonCardContent, IonList, IonItemSliding, IonItem, IonItemOptions, IonItemOption, IonRadioGroup, IonRadio, IonInput],
  templateUrl: './cart.page.html',
})
export class CartPage {
  readonly order = inject(OrderStore);
  readonly saved = inject(OfflineOrdersService);
  readonly network = inject(NetworkService);
  private readonly toasts = inject(ToastController);
  readonly money = money;
  readonly maxQuantity = MAX_QUANTITY;
  readonly attempted = signal(false);
  readonly busy = signal(false);
  readonly savedId = signal<string | null>(null);
  readonly currentSavedOrder = computed(() => this.saved.orders().find(item => item.id === this.savedId()));
  readonly endpointDraft = signal('');
  readonly endpointMessage = signal('');
  changeMode(mode: DeliveryMode): void {
    this.order.setMode(mode);
    this.attempted.set(false);
  }

  invalidAddress(): boolean {
    return addressRequired(this.order.deliveryMode(), this.order.address());
  }

  async remove(line: CartLine, sliding: IonItemSliding): Promise<void> {
    await sliding.close();
    this.order.remove(line.product.id);
    const toast = await this.toasts.create({
      message: `${line.product.name} eliminado del carrito.`,
      duration: 1800,
      icon: 'trash-outline',
    });
    await toast.present();
  }
  async confirm(): Promise<void> {
    this.attempted.set(true);
    if (this.invalidAddress() || !this.order.count() || this.order.confirmed() || this.busy() || !this.saved.ready()) {
      return;
    }
    this.busy.set(true);
    try {
      const restaurant = this.order.selectedRestaurant();
      const record = await this.saved.save({
        restaurantId: restaurant.id, restaurantName: restaurant.name,
        lines: this.order.lines().map(line => ({ product: { ...line.product }, quantity: line.quantity })),
        deliveryMode: this.order.deliveryMode(), address: this.order.address().trim(),
        totals: { ...this.order.totals() },
      });
      this.savedId.set(record.id);
      this.order.confirmed.set(true);
      await this.showConfirmation();
    } catch {
      const toast = await this.toasts.create({ message: 'No se pudo guardar. Tu pedido sigue en el carrito; vuelve a intentarlo.', duration: 3500 });
      await toast.present();
    } finally { this.busy.set(false); }
  }
  private async showConfirmation(): Promise<void> {
    const toast = await this.toasts.create({
      message: 'Pedido guardado en este dispositivo. Puedes ver su estado en Mis pedidos guardados.',
      duration: 2600,
      icon: 'checkmark-circle-outline',
      color: 'success',
    });
    await toast.present();
  }

  when(value: string): string {
    return new Date(value).toLocaleString('es-DO', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  }

  async changeServer(): Promise<void> {
    try {
      await this.saved.setApiUrl(this.endpointDraft() || this.saved.apiUrl());
      this.endpointMessage.set('Dirección guardada. Se intentará sincronizar los pendientes.');
    } catch (error) {
      this.endpointMessage.set(error instanceof Error ? error.message : 'No se pudo guardar la dirección.');
    }
  }
}
