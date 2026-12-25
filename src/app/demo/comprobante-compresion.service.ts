import { Injectable, InjectionToken, inject } from '@angular/core';
import {
  TIPOS_COMPRIMIBLES, capacidadesGlobales, comprimirImagen, nombreJpeg,
  type CapacidadesImagen, type RespuestaCompresion, type SolicitudCompresion,
} from './comprobante-compresion';

export type ModoPreparacion = 'worker' | 'hilo_principal' | 'sin_compresion' | 'sin_cambios';

export interface ResultadoPreparacion {
  archivo: File;
  modo: ModoPreparacion;
  comprimido: boolean;
  bytesAntes: number;
  bytesDespues: number;
}

export interface OpcionesPreparacion {
  alCambiarModo?: (modo: ModoPreparacion) => void;
  signal?: AbortSignal;
}

export const COMPROBANTE_WORKER = new InjectionToken<() => Worker | null>('COMPROBANTE_WORKER', {
  providedIn: 'root',
  factory: () => () => typeof Worker === 'undefined' ? null : new Worker(new URL('./comprobante-compresion.worker', import.meta.url), { type: 'module' }),
});
export const COMPROBANTE_CAPACIDADES = new InjectionToken<() => CapacidadesImagen | null>('COMPROBANTE_CAPACIDADES', {
  providedIn: 'root',
  factory: () => () => capacidadesGlobales(),
});
export const COMPROBANTE_TIEMPO_MAXIMO_MS = new InjectionToken<number>('COMPROBANTE_TIEMPO_MAXIMO_MS', {
  providedIn: 'root',
  factory: () => 20000,
});

@Injectable({ providedIn: 'root' })
export class ComprobanteCompresionService {
  private readonly crearWorker = inject(COMPROBANTE_WORKER);
  private readonly capacidades = inject(COMPROBANTE_CAPACIDADES);
  private readonly tiempoMaximo = inject(COMPROBANTE_TIEMPO_MAXIMO_MS);
  private contador = 0;

  async preparar(archivo: File, opciones: OpcionesPreparacion = {}): Promise<ResultadoPreparacion> {
    const sinCambios = (modo: ModoPreparacion): ResultadoPreparacion =>
      ({ archivo, modo, comprimido: false, bytesAntes: archivo.size, bytesDespues: archivo.size });
    if (!TIPOS_COMPRIMIBLES.includes(archivo.type)) return sinCambios('sin_cambios');
    const solicitud: SolicitudCompresion = { id: ++this.contador, archivo, nombre: archivo.name, tipo: archivo.type };
    let modo: ModoPreparacion = 'worker';
    let respuesta: RespuestaCompresion | null = null;
    const worker = this.abrirWorker();
    if (worker) {
      opciones.alCambiarModo?.('worker');
      respuesta = await this.enWorker(worker, solicitud, opciones.signal);
    }
    if (respuesta === null || respuesta.estado === 'sin_soporte' || respuesta.estado === 'error') {
      if (opciones.signal?.aborted) throw new DOMException('Preparación cancelada', 'AbortError');
      const capacidades = this.leerCapacidades();
      if (!capacidades) return sinCambios('sin_compresion');
      modo = 'hilo_principal';
      opciones.alCambiarModo?.('hilo_principal');
      respuesta = await comprimirImagen(solicitud, capacidades);
      if (opciones.signal?.aborted) throw new DOMException('Preparación cancelada', 'AbortError');
    }
    if (respuesta.estado === 'comprimido') {
      const nuevo = new File([respuesta.blob], nombreJpeg(archivo.name), { type: 'image/jpeg', lastModified: archivo.lastModified });
      return { archivo: nuevo, modo, comprimido: true, bytesAntes: archivo.size, bytesDespues: nuevo.size };
    }
    return sinCambios(respuesta.estado === 'sin_cambios' ? modo : 'sin_compresion');
  }

  private abrirWorker(): Worker | null {
    try { return this.crearWorker(); } catch { return null; }
  }

  private leerCapacidades(): CapacidadesImagen | null {
    try { return this.capacidades(); } catch { return null; }
  }

  private enWorker(worker: Worker, solicitud: SolicitudCompresion, signal?: AbortSignal): Promise<RespuestaCompresion | null> {
    return new Promise<RespuestaCompresion | null>((resolver) => {
      let terminado = false;
      let temporizador: ReturnType<typeof setTimeout> | null = null;
      const cerrar = (respuesta: RespuestaCompresion | null) => {
        if (terminado) return;
        terminado = true;
        if (temporizador) clearTimeout(temporizador);
        signal?.removeEventListener('abort', alAbortar);
        try { worker.terminate(); } catch { return resolver(respuesta); }
        resolver(respuesta);
      };
      const alAbortar = () => cerrar(null);
      worker.onmessage = (evento: MessageEvent<RespuestaCompresion>) => {
        if (evento.data?.id === solicitud.id) cerrar(evento.data);
      };
      worker.onerror = () => cerrar(null);
      worker.onmessageerror = () => cerrar(null);
      if (signal?.aborted) { cerrar(null); return; }
      signal?.addEventListener('abort', alAbortar);
      temporizador = setTimeout(() => cerrar(null), this.tiempoMaximo);
      try {
        worker.postMessage({ id: solicitud.id, archivo: solicitud.archivo, nombre: solicitud.nombre, tipo: solicitud.tipo });
      } catch { cerrar(null); }
    });
  }
}
