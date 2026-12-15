import { Injectable, InjectionToken, NgZone, computed, inject, signal, type OnDestroy } from '@angular/core';
import { App } from '@capacitor/app';
import { Capacitor, type PluginListenerHandle } from '@capacitor/core';
import { Geolocation, type GeolocationPlugin, type PermissionStatus, type PositionOptions } from '@capacitor/geolocation';
import type { GeoFix, GeoPoint, GeoZone, LocationIssue } from './location.models';
import { MAX_FIX_AGE_MS, clampZoneRadius, evaluateGeoZone, isGeoPoint, locationIssue, parseGeoFix } from './location-utils';

/** Injectable platform boundary; production always uses the official Capacitor plugins. */
export interface LocationRuntime {
  geolocation: Pick<GeolocationPlugin, 'getCurrentPosition' | 'watchPosition' | 'clearWatch' | 'checkPermissions' | 'requestPermissions'>;
  native: boolean;
  supported(): boolean;
  onAppStateChange(callback: (isActive: boolean) => void): Promise<PluginListenerHandle>;
}

export const LOCATION_RUNTIME = new InjectionToken<LocationRuntime>('PideRD ubicación del dispositivo', {
  providedIn: 'root',
  factory: () => ({
    geolocation: Geolocation,
    native: Capacitor.isNativePlatform(),
    supported: () => Capacitor.isNativePlatform() || (typeof navigator !== 'undefined' && !!navigator.geolocation),
    onAppStateChange: callback => App.addListener('appStateChange', state => callback(state.isActive)),
  }),
});

const POSITION_OPTIONS: PositionOptions = { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 };
const NO_FIX: LocationIssue = { kind: 'unavailable', message: 'Todavía no hay una posición GPS válida y reciente. Espera señal en un lugar abierto e inténtalo otra vez.' };

@Injectable({ providedIn: 'root' })
export class LocationService implements OnDestroy {
  private readonly runtime = inject(LOCATION_RUNTIME);
  private readonly angularZone = inject(NgZone, { optional: true });
  private readonly currentFix = signal<GeoFix | null>(null);
  private readonly tracking = signal(false);
  private readonly working = signal(false);
  private readonly issue = signal<LocationIssue | null>(null);
  private readonly permissionState = signal('unknown');
  private readonly updateCount = signal(0);
  private readonly recentFixes = signal<GeoFix[]>([]);
  private readonly activeZone = signal<GeoZone | null>(null);

  readonly fix = this.currentFix.asReadonly();
  readonly watching = this.tracking.asReadonly();
  readonly busy = this.working.asReadonly();
  readonly error = this.issue.asReadonly();
  readonly permission = this.permissionState.asReadonly();
  readonly updates = this.updateCount.asReadonly();
  readonly history = this.recentFixes.asReadonly();
  readonly zone = this.activeZone.asReadonly();
  readonly zoneResult = computed(() => {
    const fix = this.fix();
    const zone = this.zone();
    return fix && zone ? evaluateGeoZone(fix, zone) : null;
  });

  private generation = 0;
  private destroyed = false;
  private appActive = true;
  private appListener?: PluginListenerHandle;
  private readonly watches = new Set<string>();
  private readonly clearing = new Map<string, Promise<void>>();

  constructor() {
    void this.runtime.onAppStateChange(isActive => this.run(() => {
      this.appActive = isActive;
      if (!isActive) void this.suspend();
    })).then(handle => {
      if (this.destroyed) void handle.remove().catch(() => {});
      else this.appListener = handle;
    }).catch(() => {
      // Page lifecycle also calls suspend(); unavailable App listeners must not invent GPS data.
    });
  }

  async locate(): Promise<void> {
    const generation = this.begin();
    if (generation === null) return;
    try {
      await this.clearWatches();
      if (!this.current(generation) || !await this.prepare(generation)) return;
      const position = await this.runtime.geolocation.getCurrentPosition(this.positionOptions());
      if (this.current(generation)) this.accept(position);
    } catch (error) {
      if (this.current(generation)) this.showError(error);
    } finally {
      if (this.current(generation)) this.working.set(false);
    }
  }

  async startTracking(): Promise<void> {
    const generation = this.begin();
    if (generation === null) return;
    try {
      await this.clearWatches();
      if (!this.current(generation) || !await this.prepare(generation)) return;
      this.tracking.set(true);
      const id = await this.runtime.geolocation.watchPosition({
        ...this.positionOptions(), interval: 5000, minimumUpdateInterval: 5000,
      }, (position, error) => this.run(() => {
        if (!this.current(generation) || !this.tracking()) return;
        if (error) {
          const issue = locationIssue(error);
          this.issue.set(issue);
          if (issue.kind === 'permission') this.permissionState.set('denied');
          // Native 8.2.6 can release a callback on an error before its first successful fix.
          // Release that watch explicitly so the UI can offer a clean, user-initiated retry.
          if (this.runtime.native || ['permission', 'disabled', 'unsupported'].includes(issue.kind)) void this.stopTracking();
          return;
        }
        this.accept(position);
      }));
      this.watches.add(id);
      // A stop, app background or page leave may precede resolution of the native watch ID.
      if (!this.current(generation) || !this.tracking()) await this.clearWatch(id);
    } catch (error) {
      if (this.current(generation)) {
        this.tracking.set(false);
        this.showError(error);
      }
    } finally {
      if (this.current(generation)) this.working.set(false);
    }
  }

  async stopTracking(): Promise<void> {
    const generation = ++this.generation;
    this.tracking.set(false);
    this.working.set(false);
    try { await this.clearWatches(); }
    catch {
      if (this.current(generation)) this.issue.set({ kind: 'unknown', message: 'No se pudo liberar el rastreo GPS. Intenta detenerlo otra vez.' });
    }
  }

  async suspend(): Promise<void> { await this.stopTracking(); }

  setZoneHere(radiusMeters = 100): void {
    const fix = this.fix();
    if (fix && fix.timestamp >= Date.now() - MAX_FIX_AGE_MS) this.setZoneCenter(fix, radiusMeters);
    else this.issue.set(NO_FIX);
  }

  setZoneCenter(point: GeoPoint, radiusMeters = 100): void {
    const radius = clampZoneRadius(radiusMeters);
    if (!isGeoPoint(point) || radius === null) return;
    this.activeZone.set({ latitude: point.latitude, longitude: point.longitude, radiusMeters: radius });
  }

  setRadius(value: number): void {
    const zone = this.zone();
    const radius = clampZoneRadius(value);
    if (zone && radius !== null) this.activeZone.set({ ...zone, radiusMeters: radius });
  }

  clearZone(): void { this.activeZone.set(null); }

  ngOnDestroy(): void {
    this.destroyed = true;
    void this.suspend();
    void this.appListener?.remove().catch(() => {});
  }

  private begin(): number | null {
    if (this.destroyed || !this.appActive) return null;
    const generation = ++this.generation;
    this.tracking.set(false);
    this.working.set(true);
    this.issue.set(null);
    return generation;
  }

  private current(generation: number): boolean {
    return generation === this.generation && !this.destroyed && this.appActive;
  }

  private async prepare(generation: number): Promise<boolean> {
    if (!this.runtime.supported()) {
      this.permissionState.set('unsupported');
      this.issue.set(locationIssue({ code: 'UNIMPLEMENTED' }));
      return false;
    }
    let status: PermissionStatus;
    try { status = await this.runtime.geolocation.checkPermissions(); }
    catch (error) {
      if (this.runtime.native) throw error;
      // Some browsers expose geolocation without the Permissions API. The actual GPS call
      // still asks the browser for consent and reports any denial through its own result.
      status = { location: 'prompt', coarseLocation: 'prompt' };
    }
    if (!this.current(generation)) return false;
    if (this.runtime.native && !this.granted(status)) {
      status = await this.runtime.geolocation.requestPermissions({ permissions: ['location', 'coarseLocation'] });
      if (!this.current(generation)) return false;
    }
    this.permissionState.set(status.location === 'granted' ? 'granted' :
      status.coarseLocation === 'granted' ? 'approximate' : status.location);
    // On the web, getCurrentPosition/watchPosition triggers the browser's own permission prompt.
    if (!this.granted(status) && (this.runtime.native || status.location === 'denied')) {
      this.issue.set(locationIssue({ code: 1 }));
      return false;
    }
    return true;
  }

  private granted(status: PermissionStatus): boolean {
    return status.location === 'granted' || status.coarseLocation === 'granted';
  }

  private positionOptions(): PositionOptions {
    return { ...POSITION_OPTIONS, enableHighAccuracy: this.permission() !== 'approximate' };
  }

  private accept(position: unknown): void {
    const fix = parseGeoFix(position);
    if (!fix) { this.issue.set(NO_FIX); return; }
    const previous = this.fix();
    if (previous && fix.timestamp < previous.timestamp) return;
    this.currentFix.set(fix);
    this.recentFixes.update(history => [...history.slice(-19), fix]);
    this.updateCount.update(count => count + 1);
    this.permissionState.update(permission => permission === 'prompt' || permission === 'prompt-with-rationale' ? 'granted' : permission);
    this.issue.set(null);
  }

  private showError(error: unknown): void {
    const issue = locationIssue(error);
    this.issue.set(issue);
    if (issue.kind === 'permission') this.permissionState.set('denied');
  }

  private async clearWatches(): Promise<void> {
    await Promise.all([...this.watches].map(id => this.clearWatch(id)));
  }

  private clearWatch(id: string): Promise<void> {
    const clearing = this.clearing.get(id);
    if (clearing) return clearing;
    const operation = this.runtime.geolocation.clearWatch({ id }).catch(error => {
      // A native watch that already ended needs no further cleanup.
      if ((error as { code?: unknown } | null)?.code !== 'OS-PLUG-GLOC-0012') throw error;
    }).then(() => { this.watches.delete(id); }).finally(() => { this.clearing.delete(id); });
    this.clearing.set(id, operation);
    return operation;
  }

  private run(action: () => void): void {
    if (this.angularZone) this.angularZone.run(action);
    else action();
  }
}
