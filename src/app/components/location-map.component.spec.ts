import '@angular/compiler';
import { ElementRef, Injector, NgZone, PLATFORM_ID } from '@angular/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocationMapComponent } from './location-map.component';

const leaflet = vi.hoisted(() => ({ map: vi.fn(), tileLayer: vi.fn(), circle: vi.fn(), circleMarker: vi.fn() }));
// El empaquetador de producción entrega la distribución CommonJS como default.
// La prueba conserva esa forma real: un mock con exports nombrados ocultaba el fallo.
vi.mock('leaflet', () => ({ default: leaflet }));

function makeLayer() {
  const layer = {
    addTo: vi.fn(), setLatLng: vi.fn(), setRadius: vi.fn(), bindTooltip: vi.fn(),
    bringToFront: vi.fn(), bringToBack: vi.fn(), remove: vi.fn(),
  };
  for (const method of Object.values(layer)) method.mockReturnValue(layer);
  return layer;
}

describe('mapa GPS y selección explícita de una zona', () => {
  let component: LocationMapComponent;
  let map: { setView: ReturnType<typeof vi.fn>; getZoom: ReturnType<typeof vi.fn>;
    invalidateSize: ReturnType<typeof vi.fn>; on: ReturnType<typeof vi.fn>;
    off: ReturnType<typeof vi.fn>; remove: ReturnType<typeof vi.fn> };
  let click: (event: { latlng: { wrap: () => { lat: number; lng: number } } }) => void;
  let tileEvents: Record<string, () => void>;
  let observer: { observe: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> };
  const fix = { latitude: 18.489, longitude: -69.932, accuracy: 14, timestamp: 100_000, speed: null };

  beforeEach(() => {
    vi.clearAllMocks();
    tileEvents = {};
    observer = { observe: vi.fn(), disconnect: vi.fn() };
    vi.stubGlobal('ResizeObserver', class {
      observe = observer.observe;
      disconnect = observer.disconnect;
    });
    map = { setView: vi.fn(), getZoom: vi.fn().mockReturnValue(16), invalidateSize: vi.fn(),
      on: vi.fn((_name: string, callback: typeof click) => { click = callback; }), off: vi.fn(), remove: vi.fn() };
    leaflet.map.mockReturnValue(map);
    leaflet.tileLayer.mockReturnValue({
      on: vi.fn((name: string, callback: () => void) => { tileEvents[name] = callback; }),
      off: vi.fn(), addTo: vi.fn(),
    });
    leaflet.circle.mockImplementation(makeLayer);
    leaflet.circleMarker.mockImplementation(makeLayer);
    const injector = Injector.create({ providers: [
      { provide: PLATFORM_ID, useValue: 'browser' },
      { provide: NgZone, useValue: { run: <T>(fn: () => T): T => fn(), runOutsideAngular: <T>(fn: () => T): T => fn() } },
      { provide: LocationMapComponent, useFactory: () => new LocationMapComponent() },
    ] });
    component = injector.get(LocationMapComponent);
    component['container'] = new ElementRef({} as HTMLDivElement);
  });

  afterEach(() => {
    component.ngOnDestroy();
    vi.unstubAllGlobals();
  });

  it('no carga ninguna ubicación de ejemplo cuando falta una lectura GPS real', async () => {
    component.ngAfterViewInit();
    await vi.dynamicImportSettled();
    expect(component.hasPosition).toBe(false);
    expect(leaflet.map).not.toHaveBeenCalled();
    component.position = { ...fix, latitude: NaN };
    component.ngOnChanges();
    expect(leaflet.map).not.toHaveBeenCalled();
  });

  it('carga el export default de producción, centra el GPS real y actualiza sin desplazar la vista explorada', async () => {
    component.position = fix;
    component.ngAfterViewInit();
    await vi.dynamicImportSettled();
    expect(leaflet.map).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ center: [fix.latitude, fix.longitude] }));
    expect(leaflet.circle).toHaveBeenCalledWith([fix.latitude, fix.longitude], expect.objectContaining({ radius: 14 }));
    const marker = leaflet.circleMarker.mock.results[0].value as ReturnType<typeof makeLayer>;
    component.position = { ...fix, latitude: 18.490, accuracy: 21 };
    component.ngOnChanges();
    expect(marker.setLatLng).toHaveBeenCalledWith([18.490, fix.longitude]);
    expect(map.setView).not.toHaveBeenCalled();
    component.recenter();
    expect(map.setView).toHaveBeenCalledWith([18.490, fix.longitude], 16, { animate: false });
    expect(leaflet.tileLayer).toHaveBeenCalledWith('https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      expect.objectContaining({ attribution: expect.stringContaining('https://www.openstreetmap.org/copyright') }));
  });

  it('solo el modo de selección permite cambiar el centro; un toque normal no cambia la zona', async () => {
    component.position = fix;
    component.ngAfterViewInit();
    await vi.dynamicImportSettled();
    const picked = vi.fn();
    component.zonePicked.subscribe(picked);
    const event = { latlng: { wrap: () => ({ lat: 18.5, lng: -69.9 }) } };
    click(event);
    expect(picked).not.toHaveBeenCalled();
    component.selectingZone = true;
    click(event);
    expect(picked).toHaveBeenCalledWith({ latitude: 18.5, longitude: -69.9 });
    component.active = false;
    component.ngOnChanges();
    click(event);
    expect(picked).toHaveBeenCalledOnce();
    expect(map.remove).toHaveBeenCalledOnce();
    expect(observer.disconnect).toHaveBeenCalledOnce();
  });

  it('descarta la importación que termina después de salir y puede abrir el mapa al regresar', async () => {
    component.position = fix;
    component.ngAfterViewInit();
    component.active = false;
    component.ngOnChanges();
    await vi.dynamicImportSettled();
    expect(leaflet.map).not.toHaveBeenCalled();
    component.active = true;
    component.ngOnChanges();
    await vi.dynamicImportSettled();
    expect(leaflet.map).toHaveBeenCalledOnce();
    expect(component.loading()).toBe(false);
  });

  it('informa del error de teselas sin borrar el GPS y retira el aviso cuando vuelve a cargar', async () => {
    component.position = fix;
    component.ngAfterViewInit();
    await vi.dynamicImportSettled();
    tileEvents['tileerror']();
    expect(component.tilesUnavailable()).toBe(true);
    expect(component.position).toEqual(fix);
    tileEvents['tileload']();
    expect(component.tilesUnavailable()).toBe(false);
  });
});
