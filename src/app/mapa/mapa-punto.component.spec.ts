import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { CARGAR_LEAFLET, MapaPuntoComponent, TESELAS_OSM } from './mapa-punto.component';

describe('MapaPuntoComponent', () => {
  const eventosMapa: Record<string, (evento: { latlng: { lat: number; lng: number } }) => void> = {};
  const eventosMarcador: Record<string, () => void> = {};
  const eventosTeselas: Record<string, () => void> = {};
  const mapa = {
    on: vi.fn((nombre: string, accion: (evento: { latlng: { lat: number; lng: number } }) => void) => {
      eventosMapa[nombre] = accion;
      return mapa;
    }),
    remove: vi.fn(), invalidateSize: vi.fn(), setView: vi.fn(), getZoom: vi.fn(() => 15),
  };
  const marcador = {
    on: vi.fn((nombre: string, accion: () => void) => { eventosMarcador[nombre] = accion; return marcador; }),
    addTo: vi.fn(() => marcador), remove: vi.fn(), setLatLng: vi.fn(),
    getLatLng: vi.fn(() => ({ lat: -0.93, lng: -80.21 })),
  };
  const teselas = {
    on: vi.fn((nombre: string, accion: () => void) => { eventosTeselas[nombre] = accion; return teselas; }),
    addTo: vi.fn(() => teselas),
  };
  const leaflet = { map: vi.fn(() => mapa), tileLayer: vi.fn(() => teselas), divIcon: vi.fn(() => ({})), marker: vi.fn(() => marcador) };
  const cargar = vi.fn(() => Promise.resolve(leaflet as unknown as typeof import('leaflet')));

  beforeEach(() => {
    vi.clearAllMocks();
    for (const eventos of [eventosMapa, eventosMarcador, eventosTeselas]) {
      for (const clave of Object.keys(eventos)) delete eventos[clave];
    }
    TestBed.configureTestingModule({ providers: [{ provide: CARGAR_LEAFLET, useValue: cargar }] });
  });
  afterEach(() => vi.restoreAllMocks());

  async function abrir() {
    const fixture = TestBed.createComponent(MapaPuntoComponent);
    fixture.detectChanges();
    await vi.waitFor(() => expect(fixture.componentInstance.cargando()).toBe(false));
    fixture.detectChanges();
    return fixture;
  }

  it('carga Leaflet bajo demanda con teselas OSM, atribución visible y centro de Junín', async () => {
    expect(cargar).not.toHaveBeenCalled();
    const fixture = await abrir();
    expect(cargar).toHaveBeenCalledOnce();
    expect(leaflet.map).toHaveBeenCalledWith(expect.any(HTMLElement), expect.objectContaining({ center: [-0.9344, -80.2128], zoom: 15, keyboard: true }));
    expect(leaflet.tileLayer).toHaveBeenCalledWith(TESELAS_OSM, expect.objectContaining({ attribution: '&copy; OpenStreetMap contributors' }));
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('© OpenStreetMap contributors');
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('escribir latitud y longitud');
    fixture.destroy();
    expect(mapa.remove).toHaveBeenCalledOnce();
  });

  it('un toque fija coordenadas con ocho decimales y el marcador se arrastra sin iconos descargados', async () => {
    const fixture = await abrir();
    const emitir = vi.spyOn(fixture.componentInstance.puntoSeleccionado, 'emit');
    eventosMapa['click']({ latlng: { lat: -0.9344, lng: -80.2128 } });
    expect(emitir).toHaveBeenCalledWith({ latitud: '-0.93440000', longitud: '-80.21280000' });
    fixture.componentRef.setInput('latitud', '-0.93440000');
    fixture.componentRef.setInput('longitud', '-80.21280000');
    fixture.detectChanges();
    await fixture.whenStable();
    expect(leaflet.divIcon).toHaveBeenCalled();
    expect(leaflet.marker).toHaveBeenCalledWith([-0.9344, -80.2128], expect.objectContaining({ draggable: true }));
    marcador.getLatLng.mockReturnValueOnce({ lat: -0.93, lng: -80.21 });
    eventosMarcador['dragend']();
    expect(emitir).toHaveBeenLastCalledWith({ latitud: '-0.93000000', longitud: '-80.21000000' });
    fixture.destroy();
  });

  it('una falla de teselas mantiene la alternativa de coordenadas y no bloquea la página', async () => {
    const fixture = await abrir();
    const emitir = vi.spyOn(fixture.componentInstance.fallo, 'emit');
    eventosTeselas['tileerror']();
    fixture.detectChanges();
    expect(fixture.componentInstance.falloMapa()).toBe(true);
    expect(mapa.remove).toHaveBeenCalledOnce();
    expect(emitir).toHaveBeenCalledWith(expect.stringContaining('coordenadas manuales'));
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('coordenadas manuales');
    fixture.destroy();
  });

  it('permiso de ubicación denegado informa alternativa; sin permiso no modifica el punto', async () => {
    const fixture = await abrir();
    const anterior = Object.getOwnPropertyDescriptor(navigator, 'geolocation');
    try {
      Object.defineProperty(navigator, 'geolocation', { configurable: true, value: {
        getCurrentPosition: (_aceptar: PositionCallback, rechazar: PositionErrorCallback) => rechazar({ code: 1 } as GeolocationPositionError),
      } });
      const emitir = vi.spyOn(fixture.componentInstance.puntoSeleccionado, 'emit');
      fixture.componentInstance.usarMiUbicacion();
      expect(fixture.componentInstance.localizando()).toBe(false);
      expect(fixture.componentInstance.avisoMapa()).toContain('Permiso de ubicación denegado');
      expect(emitir).not.toHaveBeenCalled();
    } finally {
      if (anterior) Object.defineProperty(navigator, 'geolocation', anterior);
      else Reflect.deleteProperty(navigator, 'geolocation');
      fixture.destroy();
    }
  });
});
