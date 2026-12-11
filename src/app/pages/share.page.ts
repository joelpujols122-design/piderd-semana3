import { Component, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { IonRouterLink, IonHeader, IonToolbar, IonButtons, IonMenuButton, IonTitle, IonContent, IonButton, IonIcon, IonCard, IonCardContent, IonSegment, IonSegmentButton, IonLabel, IonSelect, IonSelectOption } from '@ionic/angular';
import { BluetoothService } from '../core/bluetooth.service';
import { OrderStore } from '../core/order.store';
import { money } from '../core/order-utils';

@Component({
  selector: 'app-share', standalone: true,
  imports: [IonRouterLink, RouterLink, IonHeader, IonToolbar, IonButtons, IonMenuButton, IonTitle, IonContent, IonButton, IonIcon, IonCard, IonCardContent, IonSegment, IonSegmentButton, IonLabel, IonSelect, IonSelectOption],
  templateUrl: './share.page.html', styleUrl: './share.page.scss',
})
export class SharePage {
  readonly bluetooth = inject(BluetoothService);
  readonly order = inject(OrderStore);
  readonly money = money;
  readonly mode = signal<'send' | 'receive'>('send');
  readonly selectedAddress = signal('');

  ionViewWillLeave(): void {
    if (this.bluetooth.busy()) void this.bluetooth.cancel();
  }

  async refresh(): Promise<void> {
    await this.bluetooth.refresh();
    if (!this.bluetooth.devices().some(device => device.address === this.selectedAddress())) this.selectedAddress.set('');
  }

  when(value: string): string {
    return new Date(value).toLocaleString('es-DO', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  }
}
