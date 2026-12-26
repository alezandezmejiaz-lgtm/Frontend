import { AfterViewInit, Component, ElementRef, InjectionToken, OnDestroy, ViewChild, ViewEncapsulation, effect, inject, input, output, signal } from '@angular/core';
import type { Map as MapaLeaflet, Marker, LeafletMouseEvent } from 'leaflet';

export const TESELAS_OSM = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
export const CARGAR_LEAFLET = new InjectionToken<() => Promise<typeof import('leaflet')>>('cargarLeaflet', {
  providedIn: 'root', factory: () => () => import('leaflet'),
});

export interface PuntoMapa { latitud: string; longitud: string }

@Component({
  selector: 'app-mapa-punto',
  standalone: true,
  templateUrl: './mapa-punto.component.html',
  styleUrls: ['./mapa-punto.component.scss'],
  encapsulation: ViewEncapsulation.None,
})
export class MapaPuntoComponent implements AfterViewInit, OnDestroy {
  private readonly cargarLeaflet = inject(CARGAR_LEAFLET);
  @ViewChild('superficie') private superficie?: ElementRef<HTMLDivElement>;
  readonly latitud = input<string | null>('');
  readonly longitud = input<string | null>('');
  readonly puntoSeleccionado = output<PuntoMapa>();
  readonly fallo = output<string>();
  readonly cargando = signal(true);
  readonly localizando = signal(false);
  readonly falloMapa = signal(false);
  readonly avisoMapa = signal('');
  private leaflet?: typeof import('leaflet');
  private mapa?: MapaLeaflet;
  private marcador?: Marker;
  private destruido = false;
  private solicitudUbicacion = 0;
  private temporizador?: ReturnType<typeof setTimeout>;
  private observador?: ResizeObserver;

  constructor() {
    effect(() => {
      const latitud = this.latitud();
      const longitud = this.longitud();
      this.sincronizar(latitud, longitud);
    });
  }

  ngAfterViewInit(): void {
    void this.iniciar();
  }

  ngOnDestroy(): void {
    this.destruido = true;
    this.solicitudUbicacion++;
    if (this.temporizador) clearTimeout(this.temporizador);
    this.observador?.disconnect();
    this.observador = undefined;
    this.mapa?.remove();
    this.mapa = undefined;
    this.marcador = undefined;
  }

  usarCentroDelMapa(): void {
    if (this.destruido || this.falloMapa() || !this.mapa) return;
    const centro = this.mapa.getCenter();
    this.seleccionar(centro.lat, centro.lng);
  }

  private async iniciar(): Promise<void> {
    try {
      const leaflet = await this.cargarLeaflet();
      if (this.destruido || !this.superficie) return;
      this.leaflet = leaflet;
      const mapa = leaflet.map(this.superficie.nativeElement, {
        center: [-0.9344, -80.2128], zoom: 15, zoomControl: true, attributionControl: true, keyboard: true,
      });
      this.mapa = mapa;
      mapa.on('click', (evento: LeafletMouseEvent) => this.seleccionar(evento.latlng.lat, evento.latlng.lng));
      leaflet.tileLayer(TESELAS_OSM, { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' })
        .on('tileerror', () => this.fallar('No se pudo cargar el mapa. Use las coordenadas manuales; la cobertura se comprobará en el servidor.'))
        .addTo(mapa);
      this.sincronizar(this.latitud(), this.longitud());
      this.cargando.set(false);
      if (typeof ResizeObserver !== 'undefined') {
        this.observador = new ResizeObserver(() => { if (!this.destruido && this.mapa) this.mapa.invalidateSize(); });
        this.observador.observe(this.superficie.nativeElement);
      }
      this.temporizador = setTimeout(() => {
        if (!this.destruido && this.mapa) this.mapa.invalidateSize();
      }, 0);
    } catch {
      this.fallar('El mapa no está disponible. Use las coordenadas manuales; la cobertura se comprobará en el servidor.');
    }
  }

  private fallar(mensaje: string): void {
    if (this.destruido || this.falloMapa()) return;
    this.observador?.disconnect();
    this.observador = undefined;
    this.mapa?.remove();
    this.mapa = undefined;
    this.marcador = undefined;
    this.cargando.set(false);
    this.falloMapa.set(true);
    this.avisoMapa.set(mensaje);
    this.fallo.emit(mensaje);
  }

  private sincronizar(latitud: string | null, longitud: string | null): void {
    if (!this.leaflet || !this.mapa || this.falloMapa()) return;
    const valido = (valor: string | null, maximo: number): valor is string =>
      typeof valor === 'string' && /^-?\d{1,3}(\.\d{1,8})?$/.test(valor) && Math.abs(Number(valor)) <= maximo;
    if (!valido(latitud, 90) || !valido(longitud, 180)) {
      this.marcador?.remove();
      this.marcador = undefined;
      return;
    }
    const posicion: [number, number] = [Number(latitud), Number(longitud)];
    if (this.marcador) this.marcador.setLatLng(posicion);
    else {
      const icono = this.leaflet.divIcon({ className: 'mapa-punto__marcador', html: '<span aria-hidden="true"></span>', iconSize: [28, 28], iconAnchor: [14, 28] });
      this.marcador = this.leaflet.marker(posicion, { draggable: true, icon: icono, keyboard: true, title: 'Punto de entrega', alt: 'Punto de entrega' }).addTo(this.mapa);
      this.marcador.on('dragend', () => {
        const punto = this.marcador?.getLatLng();
        if (punto) this.seleccionar(punto.lat, punto.lng);
      });
    }
    this.mapa.setView(posicion, this.mapa.getZoom(), { animate: false });
  }

  private seleccionar(latitud: number, longitud: number): void {
    if (this.destruido || !Number.isFinite(latitud) || !Number.isFinite(longitud) ||
        Math.abs(latitud) > 90 || Math.abs(longitud) > 180) return;
    const punto = { latitud: latitud.toFixed(8), longitud: longitud.toFixed(8) };
    this.avisoMapa.set(`Punto seleccionado: latitud ${punto.latitud}, longitud ${punto.longitud}.`);
    this.puntoSeleccionado.emit(punto);
  }

  usarMiUbicacion(): void {
    if (this.destruido || this.localizando() || this.falloMapa()) return;
    if (!navigator.geolocation) {
      this.avisoMapa.set('Ubicación no disponible. Escriba las coordenadas manualmente.');
      return;
    }
    this.localizando.set(true);
    const solicitud = ++this.solicitudUbicacion;
    try {
      navigator.geolocation.getCurrentPosition(
        ({ coords }) => {
          if (this.destruido || solicitud !== this.solicitudUbicacion) return;
          this.localizando.set(false);
          this.seleccionar(coords.latitude, coords.longitude);
        },
        (error) => {
          if (this.destruido || solicitud !== this.solicitudUbicacion) return;
          this.localizando.set(false);
          this.avisoMapa.set(error.code === 1
            ? 'Permiso de ubicación denegado. Escriba las coordenadas manualmente.'
            : 'No se pudo obtener la ubicación. Escriba las coordenadas manualmente.');
        },
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 },
      );
    } catch {
      this.localizando.set(false);
      this.avisoMapa.set('No se pudo solicitar la ubicación. Escriba las coordenadas manualmente.');
    }
  }
}
