import { inject, Injectable } from '@angular/core';
import { SesionService } from '../acceso/sesion.service';
import { apiUrl } from './api-base';

export interface Notificacion {
  id_notificacion: string;
  titulo: string;
  mensaje: string;
  tipo: string | null;
  leida: boolean;
  fecha: string;
}
export interface ListaNotificaciones {
  datos: Notificacion[];
  paginacion: { pagina: number; limite: number; total: number };
  no_leidas: number;
}
export interface FiltroNotificaciones { pagina?: number; limite?: number; leida?: boolean; }
export interface ResultadoLectura { notificacion: Notificacion; idempotente: boolean; }
export interface ResultadoLecturaTodas { actualizadas: number; }

export class NotificacionError extends Error {
  constructor(
    readonly estado: number,
    readonly codigo: string,
  ) { super(codigo); }
}

type RespuestaApi = Record<string, unknown> & {
  datos?: unknown; paginacion?: unknown; no_leidas?: unknown; notificacion?: unknown; idempotente?: unknown;
  actualizadas?: unknown; error?: unknown; id_notificacion?: unknown; titulo?: unknown; mensaje?: unknown;
  tipo?: unknown; leida?: unknown; fecha?: unknown;
};
const objeto = (valor: unknown): valor is RespuestaApi => !!valor && typeof valor === 'object' && !Array.isArray(valor);
const notificacionValida = (valor: unknown): valor is Notificacion =>
  objeto(valor) && typeof valor.id_notificacion === 'string' && typeof valor.titulo === 'string' &&
  typeof valor.mensaje === 'string' && (valor.tipo === null || typeof valor.tipo === 'string') &&
  typeof valor.leida === 'boolean' && typeof valor.fecha === 'string' && Number.isFinite(Date.parse(valor.fecha));

@Injectable({ providedIn: 'root' })
export class NotificacionesService {
  private readonly sesion = inject(SesionService);

  private async solicitar(ruta: string, opciones: RequestInit = {}): Promise<unknown> {
    const credencial = this.sesion.capturarCredencial();
    if (!credencial) throw new NotificacionError(401, 'sesion_no_valida');
    let respuesta: Response;
    try {
      respuesta = await fetch(apiUrl(`/${ruta}`), {
        ...opciones,
        headers: { Authorization: `Bearer ${credencial.token}`, ...(opciones.body ? { 'Content-Type': 'application/json' } : {}) },
        signal: AbortSignal.timeout(8000),
        cache: 'no-store',
      });
    } catch {
      if (!this.sesion.credencialVigente(credencial)) throw new NotificacionError(0, 'sesion_reemplazada');
      throw new NotificacionError(0, 'sin_conexion');
    }
    if (respuesta.status === 401) {
      if (!this.sesion.invalidarSiVigente(credencial)) throw new NotificacionError(0, 'sesion_reemplazada');
      throw new NotificacionError(401, 'sesion_no_valida');
    }
    if (!this.sesion.credencialVigente(credencial)) throw new NotificacionError(0, 'sesion_reemplazada');
    let datos: unknown;
    try { datos = await respuesta.json(); } catch {
      if (!this.sesion.credencialVigente(credencial)) throw new NotificacionError(0, 'sesion_reemplazada');
      if (!respuesta.ok) throw new NotificacionError(respuesta.status, respuesta.status === 503 ? 'no_disponible' : 'error');
      throw new NotificacionError(503, 'respuesta_invalida');
    }
    if (!this.sesion.credencialVigente(credencial)) throw new NotificacionError(0, 'sesion_reemplazada');
    if (!respuesta.ok) {
      const cuerpo = objeto(datos) ? datos : {};
      throw new NotificacionError(respuesta.status, typeof cuerpo.error === 'string' ? cuerpo.error : 'error');
    }
    return datos;
  }

  async listar(filtro: FiltroNotificaciones = {}): Promise<ListaNotificaciones> {
    if (filtro.pagina !== undefined && (!Number.isSafeInteger(filtro.pagina) || filtro.pagina < 1 || filtro.pagina > 100000)) {
      throw new NotificacionError(400, 'entrada_invalida');
    }
    if (filtro.limite !== undefined && (!Number.isSafeInteger(filtro.limite) || filtro.limite < 1 || filtro.limite > 50)) {
      throw new NotificacionError(400, 'entrada_invalida');
    }
    const parametros = new URLSearchParams();
    if (filtro.pagina) parametros.set('pagina', String(filtro.pagina));
    if (filtro.limite) parametros.set('limite', String(filtro.limite));
    if (filtro.leida !== undefined) parametros.set('leida', String(filtro.leida));
    const datos = await this.solicitar(`notificaciones${parametros.size ? `?${parametros}` : ''}`);
    if (!objeto(datos) || !Array.isArray(datos.datos) || !datos.datos.every(notificacionValida) ||
        !objeto(datos.paginacion) || typeof datos.paginacion['pagina'] !== 'number' ||
        typeof datos.paginacion['limite'] !== 'number' || typeof datos.paginacion['total'] !== 'number' ||
        typeof datos.no_leidas !== 'number' || datos.no_leidas < 0) {
      throw new NotificacionError(503, 'respuesta_invalida');
    }
    return datos as unknown as ListaNotificaciones;
  }

  async marcarLeida(id: string): Promise<ResultadoLectura> {
    if (!/^[1-9]\d{0,18}$/.test(id)) throw new NotificacionError(400, 'entrada_invalida');
    const datos = await this.solicitar(`notificaciones/${id}/lectura`, { method: 'POST' });
    if (!objeto(datos) || !notificacionValida(datos.notificacion) || typeof datos.idempotente !== 'boolean') {
      throw new NotificacionError(503, 'respuesta_invalida');
    }
    return { notificacion: datos.notificacion, idempotente: datos.idempotente };
  }

  async marcarTodas(): Promise<ResultadoLecturaTodas> {
    const datos = await this.solicitar('notificaciones/lectura', { method: 'POST' });
    if (!objeto(datos) || typeof datos.actualizadas !== 'number' || datos.actualizadas < 0) {
      throw new NotificacionError(503, 'respuesta_invalida');
    }
    return { actualizadas: datos.actualizadas };
  }

  async eliminar(id: string): Promise<void> {
    if (!/^[1-9]\d{0,18}$/.test(id)) throw new NotificacionError(400, 'entrada_invalida');
    const datos = await this.solicitar(`notificaciones/${id}`, { method: 'DELETE' });
    if (!objeto(datos) || datos['eliminada'] !== true) {
      throw new NotificacionError(503, 'respuesta_invalida');
    }
  }
}
