import {
  ChangeDetectorRef,
  Component,
  EventEmitter,
  Input,
  OnChanges,
  OnDestroy,
  Output,
  SimpleChanges,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { IonButton } from '@ionic/angular';

import {
  comparar,
  coincide,
  type FiltrosCatalogo,
  type OrdenCatalogo,
  type RespuestaFiltro,
  type SolicitudFiltro,
} from './catalogo-filtrado';

/** Modelo de presentación local; NO representa un contrato HTTP del Backend. */
export interface ProductoCatalogoVista {
  id: string;
  nombre: string;
  descripcion: string;
  categoria: string;
  presentacion?: string;
  precio: number;
  disponible: boolean;
  imagenUrl?: string;
}

export type EstadoCatalogoVista = 'cargando' | 'listo' | 'error' | 'sin-servicio';

@Component({
  selector: 'app-catalogo-explorador',
  standalone: true,
  imports: [FormsModule, IonButton, RouterLink],
  templateUrl: './catalogo-explorador.component.html',
  styleUrl: './catalogo-explorador.component.scss',
})
export class CatalogoExploradorComponent implements OnChanges, OnDestroy {
  // Los datos y la sesión deben proceder de una integración autorizada; esta pieza no los obtiene.
  @Input() productos: readonly ProductoCatalogoVista[] = [];
  @Input() estado: EstadoCatalogoVista = 'cargando';
  @Output() reintentarSolicitado = new EventEmitter<void>();

  busqueda = '';
  categoria = '';
  disponibilidad: 'todos' | 'disponibles' = 'todos';
  orden: OrdenCatalogo = 'original';
  resultados: ProductoCatalogoVista[] = [];
  mostrados = 24;
  categorias: string[] = [];
  procesando = false;
  progreso = 0;
  modoProcesamiento: 'worker' | 'hilo' = 'hilo';
  readonly imagenesFallidas = new Map<string, string>();

  private solicitudActual = 0;
  private worker?: Worker;
  private workerNoDisponible = false;
  private destruido = false;
  private temporizador?: ReturnType<typeof setTimeout>;

  private readonly formateador = new Intl.NumberFormat('es-EC', {
    style: 'currency',
    currency: 'USD',
  });

  constructor(private readonly cambios: ChangeDetectorRef) {}

  ngOnChanges(cambios: SimpleChanges): void {
    const urls = new Map(this.productos.map((producto) => [producto.id, producto.imagenUrl]));
    for (const [id, url] of this.imagenesFallidas) {
      if (urls.get(id) !== url) this.imagenesFallidas.delete(id);
    }
    if (this.estado !== 'listo') this.categorias = [];
    this.procesar(0, !!cambios['productos'] && this.estado === 'listo' && this.resultados.length > 0);
  }

  ngOnDestroy(): void {
    this.destruido = true;
    this.solicitudActual++;
    this.cancelarTrabajo();
  }

  actualizarFiltros(): void {
    // Una ráfaga de pulsaciones produce una sola solicitud y evita clonar los datos por cada tecla.
    this.procesar(120);
  }

  registrarImagenFallida(producto: ProductoCatalogoVista): void {
    if (producto.imagenUrl) this.imagenesFallidas.set(producto.id, producto.imagenUrl);
  }

  precioVisible(precio: number): string {
    return Number.isFinite(precio) && precio >= 0 ? this.formateador.format(precio) : 'Precio no disponible';
  }

  restablecerFiltros(): void {
    this.busqueda = '';
    this.categoria = '';
    this.disponibilidad = 'todos';
    this.orden = 'original';
    this.procesar();
  }

  mostrarMas(): void {
    this.mostrados = Math.min(this.resultados.length, this.mostrados + 24);
  }

  private cancelarTrabajo(): void {
    if (this.temporizador !== undefined) {
      clearTimeout(this.temporizador);
      this.temporizador = undefined;
    }
    // Terminar el Worker cancela el cálculo en curso, no solo descarta una respuesta obsoleta.
    this.worker?.terminate();
    this.worker = undefined;
  }

  private procesar(retraso = 0, conservarVista = false): void {
    const id = ++this.solicitudActual;
    this.cancelarTrabajo();
    if (!conservarVista) {
      this.resultados = [];
      this.mostrados = 24;
    }
    this.progreso = 0;
    this.procesando = this.estado === 'listo' && this.productos.length > 0;
    if (!this.procesando || this.destruido) {
      if (!this.productos.length || this.estado !== 'listo') this.resultados = [];
      return;
    }

    const solicitud: SolicitudFiltro = {
      id,
      productos: this.productos,
      filtros: {
        busqueda: this.busqueda,
        categoria: this.categoria,
        disponibilidad: this.disponibilidad,
        orden: this.orden,
      },
    };
    this.modoProcesamiento = !this.workerNoDisponible && typeof Worker !== 'undefined' ? 'worker' : 'hilo';
    if (retraso > 0) {
      this.temporizador = setTimeout(() => {
        this.temporizador = undefined;
        if (id === this.solicitudActual && !this.destruido) this.despachar(solicitud);
      }, retraso);
      return;
    }
    this.despachar(solicitud);
  }

  private despachar(solicitud: SolicitudFiltro): void {
    if (!this.workerNoDisponible && typeof Worker !== 'undefined') {
      try {
        const worker = new Worker(new URL('./catalogo-filtrado.worker', import.meta.url), { type: 'module' });
        this.worker = worker;
        worker.onmessage = (evento: MessageEvent<RespuestaFiltro>) => {
          if (
            this.worker === worker &&
            evento.data.id === this.solicitudActual &&
            !this.destruido &&
            this.estado === 'listo'
          ) {
            this.publicar(evento.data);
          }
        };
        const recuperarEnHilo = () => {
          if (this.worker !== worker || solicitud.id !== this.solicitudActual || this.destruido) return;
          worker.terminate();
          this.worker = undefined;
          this.workerNoDisponible = true;
          if (this.procesando) void this.procesarEnHilo(solicitud);
        };
        worker.onerror = recuperarEnHilo;
        worker.onmessageerror = recuperarEnHilo;
        this.modoProcesamiento = 'worker';
        worker.postMessage(solicitud);
        return;
      } catch {
        this.cancelarTrabajo();
        this.workerNoDisponible = true;
      }
    }
    void this.procesarEnHilo(solicitud);
  }

  private async cederTurno(): Promise<void> {
    await new Promise<void>((resolver) => setTimeout(resolver, 0));
  }

  private async procesarEnHilo(solicitud: SolicitudFiltro): Promise<void> {
    this.modoProcesamiento = 'hilo';
    this.cambios.markForCheck();
    await this.cederTurno(); // Da oportunidad de pintar el indicador antes del primer lote.
    const filtros: FiltrosCatalogo = solicitud.filtros;
    const categorias = new Set<string>();
    const filtrados: ProductoCatalogoVista[] = [];
    const tamanoLote = 80;

    for (let inicio = 0; inicio < solicitud.productos.length; inicio += tamanoLote) {
      if (solicitud.id !== this.solicitudActual || this.destruido) return;
      for (const producto of solicitud.productos.slice(inicio, inicio + tamanoLote)) {
        if (producto.categoria) categorias.add(producto.categoria);
        if (coincide(producto, filtros)) filtrados.push(producto);
      }
      this.progreso = Math.min(70, Math.round(((inicio + tamanoLote) / solicitud.productos.length) * 70));
      this.cambios.markForCheck();
      await this.cederTurno();
    }

    let resultados = filtrados;
    if (filtros.orden !== 'original') {
      let tramos: ProductoCatalogoVista[][] = [];
      for (let inicio = 0; inicio < filtrados.length; inicio += tamanoLote) {
        if (solicitud.id !== this.solicitudActual || this.destruido) return;
        tramos.push(filtrados.slice(inicio, inicio + tamanoLote).sort((a, b) => comparar(a, b, filtros.orden)));
        await this.cederTurno();
      }
      const rondas = Math.max(1, Math.ceil(Math.log2(tramos.length)));
      let ronda = 0;
      while (tramos.length > 1) {
        const siguientes: ProductoCatalogoVista[][] = [];
        for (let indice = 0; indice < tramos.length; indice += 2) {
          if (solicitud.id !== this.solicitudActual || this.destruido) return;
          if (!tramos[indice + 1]) {
            siguientes.push(tramos[indice]);
            continue;
          }
          const izquierda = tramos[indice];
          const derecha = tramos[indice + 1];
          const combinado: ProductoCatalogoVista[] = [];
          let a = 0;
          let b = 0;
          while (a < izquierda.length || b < derecha.length) {
            if (
              b === derecha.length ||
              (a < izquierda.length && comparar(izquierda[a], derecha[b], filtros.orden) <= 0)
            ) {
              combinado.push(izquierda[a++]);
            } else {
              combinado.push(derecha[b++]);
            }
            if (combinado.length % tamanoLote === 0) {
              await this.cederTurno();
              if (solicitud.id !== this.solicitudActual || this.destruido) return;
            }
          }
          siguientes.push(combinado);
        }
        tramos = siguientes;
        this.progreso = Math.min(99, 70 + Math.round((++ronda / rondas) * 29));
        this.cambios.markForCheck();
        await this.cederTurno();
      }
      resultados = tramos[0] ?? [];
    }

    if (solicitud.id === this.solicitudActual && !this.destruido && this.estado === 'listo') {
      this.publicar({
        id: solicitud.id,
        resultados,
        categorias: [...categorias].sort((a, b) => a.localeCompare(b, 'es')),
      });
    }
  }

  private publicar(respuesta: RespuestaFiltro): void {
    if (this.categoria && !respuesta.categorias.includes(this.categoria)) {
      this.categoria = '';
      this.procesar(0, true);
      return;
    }
    this.resultados = respuesta.resultados;
    this.categorias = respuesta.categorias;
    this.progreso = 100;
    this.procesando = false;
    this.cambios.markForCheck();
  }
}
