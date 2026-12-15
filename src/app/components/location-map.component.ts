import { isPlatformBrowser } from '@angular/common';
import { AfterViewInit, Component, ElementRef, EventEmitter, Input, NgZone, OnChanges, OnDestroy, Output, PLATFORM_ID, ViewChild, inject, signal } from '@angular/core';
import type { Circle, CircleMarker, Map as LeafletMap, TileLayer } from 'leaflet';
import type { GeoFix, GeoZone } from '../core/location.models';

@Component({
  selector: 'app-location-map',
  standalone: true,
  template: `
    <div class="map-shell" [class.is-selecting]="selectingZone">
      <div #mapContainer class="map-canvas" [class.is-hidden]="!hasPosition || !active"
        role="region" aria-label="Mapa de tu ubicación real" data-testid="location-map"></div>
      @if (!hasPosition) {
        <div class="map-placeholder" role="status">
          <span class="map-placeholder-symbol" aria-hidden="true">◎</span>
          <strong>Tu recorrido comienza aquí</strong>
          <span>Obtén tu ubicación para cargar el mapa.</span>
        </div>
      } @else if (active) {
        <div class="map-toolbar">
          <button type="button" class="recenter-button" (click)="recenter()"
            [disabled]="loading() || !!mapError()" aria-label="Recentrar el mapa en mi ubicación">
            <span aria-hidden="true">⌖</span> Recentrar
          </button>
        </div>
        @if (loading()) { <p class="map-notice" role="status">Cargando mapa…</p> }
        @if (mapError()) { <p class="map-notice is-warning" role="status">{{ mapError() }}</p> }
        @if (tilesUnavailable()) {
          <p class="map-notice is-warning" role="status" data-testid="map-offline">
            El mapa requiere internet. Los puntos y la precisión GPS siguen siendo reales.
          </p>
        }
      }
    </div>
    @if (active && hasPosition) {
      <div class="map-legend" aria-label="Leyenda del mapa">
        <span><i class="user-dot" aria-hidden="true"></i>Tu ubicación</span>
        <span><i class="accuracy-dot" aria-hidden="true"></i>Precisión GPS</span>
        @if (zone) { <span><i class="zone-dot" aria-hidden="true"></i>Zona de recogida</span> }
      </div>
      @if (selectingZone) {
        <p class="map-hint" role="status">Toca el mapa para elegir el centro de la zona de recogida.</p>
      }
    }
  `,
  styles: [`
    :host { display: block; }
    .map-shell { position: relative; overflow: hidden; border-radius: 18px; border: 1px solid #dce5e1; background: #edf2ef; }
    .map-canvas, .map-placeholder { height: 320px; min-height: 260px; }
    .map-canvas { width: 100%; z-index: 0; }
    .map-canvas.is-hidden { display: none; }
    .map-placeholder { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; padding: 24px; text-align: center; color: #53665d; }
    .map-placeholder strong { color: #213c2e; font-size: 18px; }
    .map-placeholder-symbol { color: #398867; font-size: 46px; line-height: 1; }
    .map-toolbar { position: absolute; right: 12px; top: 12px; z-index: 400; }
    .recenter-button { min-height: 42px; border: 1px solid #d9e4dd; border-radius: 12px; background: white; color: #173f2c; padding: 9px 13px; box-shadow: 0 2px 8px #12332518; font: inherit; font-size: 13px; font-weight: 700; cursor: pointer; }
    .recenter-button span { font-size: 20px; vertical-align: -1px; margin-right: 4px; }
    .recenter-button:disabled { opacity: .55; cursor: default; }
    .recenter-button:focus-visible { outline: 3px solid #24735b; outline-offset: 3px; }
    .map-notice { position: absolute; z-index: 400; left: 12px; right: 12px; bottom: 28px; margin: 0; padding: 10px 12px; border-radius: 10px; background: #fffffff2; color: #254a35; font-size: 12px; line-height: 1.45; box-shadow: 0 2px 8px #12332518; }
    .is-warning { color: #785219; background: #fff8eaf5; border: 1px solid #efdeb8; }
    .map-legend { display: flex; flex-wrap: wrap; gap: 10px 16px; padding: 11px 2px 0; color: #58675f; font-size: 11px; }
    .map-legend span { display: inline-flex; align-items: center; gap: 6px; }
    .map-legend i { display: inline-block; width: 9px; height: 9px; border-radius: 50%; }
    .user-dot { background: #2563eb; box-shadow: 0 0 0 2px #fff; }
    .accuracy-dot { background: #c7dafe; border: 1px solid #5b8bd9; }
    .zone-dot { background: #cbe7d9; border: 1px solid #23805b; }
    .map-hint { margin: 10px 0 0; font-size: 12px; line-height: 1.5; color: #205f43; }
    .is-selecting { border: 2px solid #23805b; }
    @media (min-width: 720px) { .map-canvas, .map-placeholder { height: 380px; } }
  `],
})
export class LocationMapComponent implements AfterViewInit, OnChanges, OnDestroy {
  @Input() position: GeoFix | null = null;
  @Input() zone: GeoZone | null = null;
  @Input() active = true;
  @Input() selectingZone = false;
  @Output() readonly zonePicked = new EventEmitter<{ latitude: number; longitude: number }>();
  @ViewChild('mapContainer', { static: true }) private container!: ElementRef<HTMLDivElement>;
  readonly loading = signal(false);
  readonly tilesUnavailable = signal(false);
  readonly mapError = signal<string | null>(null);
  private readonly angularZone = inject(NgZone);
  private readonly browser = isPlatformBrowser(inject(PLATFORM_ID));
  private leaflet?: typeof import('leaflet');
  private map?: LeafletMap;
  private tiles?: TileLayer;
  private userMarker?: CircleMarker;
  private accuracyCircle?: Circle;
  private zoneCircle?: Circle;
  private zoneMarker?: CircleMarker;
  private resizeObserver?: ResizeObserver;
  private viewReady = false;
  private destroyed = false;
  private creating = false;
  private generation = 0;

  get hasPosition(): boolean {
    const fix = this.position;
    return !!fix && Number.isFinite(fix.latitude) && Math.abs(fix.latitude) <= 90
      && Number.isFinite(fix.longitude) && Math.abs(fix.longitude) <= 180
      && Number.isFinite(fix.accuracy) && fix.accuracy >= 0;
  }

  ngAfterViewInit(): void { this.viewReady = true; void this.syncMap(); }
  ngOnChanges(): void { if (this.viewReady) void this.syncMap(); }
  ngOnDestroy(): void { this.destroyed = true; this.disposeMap(); }

  recenter(): void {
    const map = this.map;
    if (!this.position || !map || !this.hasPosition) return;
    const position = this.position;
    this.angularZone.runOutsideAngular(() => {
      map.setView([position.latitude, position.longitude], map.getZoom(), { animate: false });
    });
  }

  private async syncMap(): Promise<void> {
    if (!this.browser || !this.viewReady || this.destroyed || !this.active || !this.hasPosition) {
      this.disposeMap();
      return;
    }
    if (this.map) { this.updateLayers(); return; }
    if (this.creating) return;
    const generation = ++this.generation;
    this.creating = true;
    this.loading.set(true);
    this.mapError.set(null);
    try {
      // Leaflet accede al DOM al importarse: nunca se evalúa en SSR ni sin un GPS real.
      const loaded = await import('leaflet');
      // Leaflet 1.9 publica CommonJS: el build de producción lo expone como default.
      // Otros compiladores conservan los exports nombrados; admite ambas formas.
      const leaflet = ('default' in loaded ? loaded.default : loaded) as typeof import('leaflet');
      if (this.destroyed || generation !== this.generation || !this.active || !this.hasPosition) return;
      this.leaflet = leaflet;
      this.angularZone.runOutsideAngular(() => {
        const fix = this.position!;
        this.map = leaflet.map(this.container.nativeElement, {
          center: [fix.latitude, fix.longitude], zoom: 16, minZoom: 2, maxZoom: 19,
          attributionControl: true, zoomControl: true,
        });
        this.tiles = leaflet.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 19,
          // Sin precarga ni descarga masiva: solo las teselas de la vista actual.
          keepBuffer: 1, updateWhenIdle: true,
          attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
        });
        this.tiles.on('tileerror', () => this.angularZone.run(() => this.tilesUnavailable.set(true)));
        this.tiles.on('tileload', () => this.angularZone.run(() => this.tilesUnavailable.set(false)));
        this.tiles.addTo(this.map);
        this.map.on('click', event => {
          if (!this.selectingZone || !this.active || this.destroyed) return;
          const point = event.latlng.wrap();
          this.angularZone.run(() => this.zonePicked.emit({ latitude: point.lat, longitude: point.lng }));
        });
        this.updateLayers();
        if (typeof ResizeObserver !== 'undefined') {
          this.resizeObserver = new ResizeObserver(() => {
            if (this.active && this.map) this.map.invalidateSize({ pan: false, animate: false });
          });
          this.resizeObserver.observe(this.container.nativeElement);
        }
        this.map.invalidateSize({ pan: false, animate: false });
      });
    } catch {
      if (generation === this.generation && !this.destroyed) {
        this.disposeMap();
        this.mapError.set('No se pudo cargar el mapa. Revisa la conexión y vuelve a abrir esta pantalla. Tu ubicación GPS sigue disponible.');
      }
    } finally {
      this.creating = false;
      if (!this.destroyed) this.loading.set(false);
      // La ruta pudo salir y volver mientras se descargaba el módulo dinámico.
      if (generation !== this.generation && !this.destroyed && this.active && this.hasPosition && !this.map && !this.mapError()) {
        void this.syncMap();
      }
    }
  }

  private updateLayers(): void {
    const map = this.map;
    const leaflet = this.leaflet;
    const fix = this.position;
    if (!map || !leaflet || !fix || !this.hasPosition) return;
    const point: [number, number] = [fix.latitude, fix.longitude];
    if (!this.accuracyCircle) {
      this.accuracyCircle = leaflet.circle(point, {
        radius: fix.accuracy, color: '#5b8bd9', weight: 1, fillColor: '#7aa7f5', fillOpacity: 0.16, interactive: false,
      }).addTo(map);
      this.userMarker = leaflet.circleMarker(point, {
        radius: 8, color: '#ffffff', weight: 3, fillColor: '#2563eb', fillOpacity: 1, interactive: false,
      }).bindTooltip('Tu ubicación GPS').addTo(map);
    } else {
      this.accuracyCircle.setLatLng(point).setRadius(fix.accuracy);
      this.userMarker?.setLatLng(point);
    }
    const zone = this.zone;
    if (zone && Number.isFinite(zone.latitude) && Math.abs(zone.latitude) <= 90
      && Number.isFinite(zone.longitude) && Math.abs(zone.longitude) <= 180
      && Number.isFinite(zone.radiusMeters) && zone.radiusMeters > 0) {
      const center: [number, number] = [zone.latitude, zone.longitude];
      if (!this.zoneCircle) {
        this.zoneCircle = leaflet.circle(center, {
          radius: zone.radiusMeters, color: '#23805b', weight: 2, dashArray: '6 5',
          fillColor: '#51ad80', fillOpacity: .12, interactive: false,
        }).addTo(map);
        this.zoneMarker = leaflet.circleMarker(center, {
          radius: 5, color: '#ffffff', weight: 2, fillColor: '#23805b', fillOpacity: 1, interactive: false,
        }).bindTooltip('Centro de la zona de entrega').addTo(map);
      } else {
        this.zoneCircle.setLatLng(center).setRadius(zone.radiusMeters);
        this.zoneMarker?.setLatLng(center);
      }
      this.zoneCircle.bringToBack();
    } else {
      this.zoneCircle?.remove(); this.zoneMarker?.remove();
      this.zoneCircle = undefined; this.zoneMarker = undefined;
    }
    // Las nuevas lecturas mueven el marcador, sin interrumpir la exploración del usuario.
    this.userMarker?.bringToFront();
    map.invalidateSize({ pan: false, animate: false });
  }

  private disposeMap(): void {
    this.generation++;
    this.resizeObserver?.disconnect();
    this.resizeObserver = undefined;
    this.tiles?.off();
    this.map?.off();
    this.map?.remove();
    this.map = undefined;
    this.tiles = undefined;
    this.userMarker = undefined;
    this.accuracyCircle = undefined;
    this.zoneCircle = undefined;
    this.zoneMarker = undefined;
    this.tilesUnavailable.set(false);
    this.loading.set(false);
  }
}
