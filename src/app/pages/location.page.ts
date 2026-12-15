import { Component, computed, inject, signal } from '@angular/core';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { IonHeader, IonToolbar, IonButtons, IonMenuButton, IonTitle, IonContent, IonButton, IonIcon, IonCard, IonCardContent, IonSegment, IonSegmentButton, IonLabel, IonInput } from '@ionic/angular';
import { LocationService } from '../core/location.service';
import { MotionService } from '../core/motion.service';
import { LocationMapComponent } from '../components/location-map.component';

const Settings = registerPlugin<{
  openLocationSettings(): Promise<void>;
  openAppSettings(): Promise<void>;
}>('PideRDLocationSettings');

@Component({
  selector: 'app-location', standalone: true,
  imports: [IonHeader, IonToolbar, IonButtons, IonMenuButton, IonTitle, IonContent, IonButton, IonIcon, IonCard, IonCardContent, IonSegment, IonSegmentButton, IonLabel, IonInput, LocationMapComponent],
  templateUrl: './location.page.html', styleUrl: './location.page.scss',
})
export class LocationPage {
  readonly location = inject(LocationService);
  readonly motion = inject(MotionService);
  readonly active = signal(false);
  readonly tab = signal<'map' | 'zone' | 'sensor'>('map');
  readonly choosingZone = signal(false);
  readonly radiusDraft = signal('100');
  readonly zoneNote = signal('');
  readonly settingsError = signal('');
  readonly android = Capacitor.getPlatform() === 'android';
  readonly validRadius = computed(() => {
    const radius = Number(this.radiusDraft());
    return Number.isFinite(radius) && radius >= 10 && radius <= 2000;
  });

  ionViewWillEnter(): void { this.active.set(true); }
  ionViewWillLeave(): void {
    this.active.set(false);
    this.choosingZone.set(false);
    void this.location.suspend();
    void this.motion.suspend();
  }

  setTab(value: unknown): void {
    if (value === 'map' || value === 'zone' || value === 'sensor') {
      this.tab.set(value);
      this.choosingZone.set(false);
      if (value !== 'sensor') void this.motion.stop();
    }
  }

  setZoneHere(): void {
    if (!this.validRadius() || !this.location.fix()) return;
    if (Date.now() - this.location.fix()!.timestamp > 60_000) {
      this.location.setZoneHere(Number(this.radiusDraft()));
      this.zoneNote.set('Obtén una ubicación reciente antes de fijar el punto aquí.');
      return;
    }
    this.location.setZoneHere(Number(this.radiusDraft()));
    this.choosingZone.set(false);
    this.zoneNote.set('Punto de recogida fijado en la última ubicación del teléfono.');
  }

  selectZonePoint(point: { latitude: number; longitude: number }): void {
    if (!this.choosingZone() || !this.validRadius()) return;
    this.location.setZoneCenter(point, Number(this.radiusDraft()));
    this.choosingZone.set(false);
    this.zoneNote.set('Punto de recogida actualizado. La ubicación del teléfono sigue siendo la lectura del dispositivo.');
  }

  applyRadius(): void {
    if (!this.validRadius()) return;
    this.location.setRadius(Number(this.radiusDraft()));
    this.zoneNote.set('Radio de la zona actualizado.');
  }

  clearZone(): void {
    this.location.clearZone();
    this.choosingZone.set(false);
    this.zoneNote.set('Puedes definir otro punto de recogida.');
  }

  async openSettings(): Promise<void> {
    this.settingsError.set('');
    try {
      if (this.location.error()?.kind === 'permission') await Settings.openAppSettings();
      else await Settings.openLocationSettings();
    } catch { this.settingsError.set('Abre los ajustes de Android y revisa Ubicación y los permisos de PideRD.'); }
  }

  coordinate(value: number): string { return value.toFixed(6); }
  meters(value: number): string { return value.toLocaleString('es-DO', { maximumFractionDigits: 1 }) + ' m'; }
  decimal(value: number): string { return value.toLocaleString('es-DO', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  time(value: number): string { return new Date(value).toLocaleTimeString('es-DO', { hour: '2-digit', minute: '2-digit', second: '2-digit' }); }
}
