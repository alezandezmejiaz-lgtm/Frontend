import { inject, Injectable } from '@angular/core';
import { SesionService } from '../acceso/sesion.service';
import { apiUrl } from './api-base';

export type EstadoSoporte = 'pendiente' | 'en_atencion' | 'resuelta';
export interface SolicitudSoporte {
  id_solicitud: string;
  asunto: string;
  estado: EstadoSoporte;
  id_pedido: string | null;
  fecha: string;
  actualizada_en: string;
}
export interface RespuestaSoporte {
  autor: 'Tú' | 'Atención';
  mensaje: string;
  fecha: string;
}
export interface DetalleSolicitud extends SolicitudSoporte {
  descripcion: string;
  respuestas: RespuestaSoporte[];
}
export interface ListaSolicitudes {
  datos: SolicitudSoporte[];
  paginacion: { pagina: number; limite: number; total: number };
}
export interface FiltroSolicitudes { estado?: EstadoSoporte; pagina?: number; limite?: number; }
export interface ResultadoCreacion { id_solicitud: string; estado: EstadoSoporte; fecha: string; }
export interface ResultadoRespuesta { id_respuesta: string; estado: EstadoSoporte; fecha: string; }

export class SoporteError extends Error {
  constructor(
    readonly estado: number,
    readonly codigo: string,
  ) { super(codigo); }
}

const ID_VALIDO = /^[1-9]\d{0,18}$/;
const CONTROL = /\p{Cc}/u;
const textoValido = (valor: string, maximo: number, permitirSaltos: boolean): boolean => {
  const sinSaltos = permitirSaltos ? valor.replace(/[\n\r\t]/g, ' ') : valor;
  if (CONTROL.test(sinSaltos)) return false;
  const limpio = valor.trim();
  return limpio !== '' && [...limpio].length <= maximo;
};

type RespuestaApi = Record<string, unknown> & {
  id_solicitud?: unknown; asunto?: unknown; estado?: unknown; id_pedido?: unknown; fecha?: unknown;
  actualizada_en?: unknown; descripcion?: unknown; respuestas?: unknown; autor?: unknown; mensaje?: unknown;
  datos?: unknown; paginacion?: unknown; id_respuesta?: unknown; error?: unknown; solicitud?: unknown;
};
const objeto = (valor: unknown): valor is RespuestaApi => !!valor && typeof valor === 'object' && !Array.isArray(valor);
const ESTADOS: EstadoSoporte[] = ['pendiente', 'en_atencion', 'resuelta'];
const respuestaValida = (valor: unknown): valor is RespuestaSoporte =>
  objeto(valor) && (valor.autor === 'Tú' || valor.autor === 'Atención') &&
  typeof valor.mensaje === 'string' && typeof valor.fecha === 'string';
const solicitudValida = (valor: unknown): valor is SolicitudSoporte =>
  objeto(valor) && typeof valor.id_solicitud === 'string' && typeof valor.asunto === 'string' &&
  typeof valor.estado === 'string' && ESTADOS.includes(valor.estado as EstadoSoporte) &&
  (valor.id_pedido === null || typeof valor.id_pedido === 'string') &&
  typeof valor.fecha === 'string' && typeof valor.actualizada_en === 'string';

@Injectable({ providedIn: 'root' })
export class SoporteService {
  private readonly sesion = inject(SesionService);

  private async solicitar(ruta: string, opciones: RequestInit = {}): Promise<unknown> {
    const credencial = this.sesion.capturarCredencial();
    if (!credencial) throw new SoporteError(401, 'sesion_no_valida');
    let respuesta: Response;
    try {
      respuesta = await fetch(apiUrl(`/${ruta}`), {
        ...opciones,
        headers: { Authorization: `Bearer ${credencial.token}`, ...(opciones.body ? { 'Content-Type': 'application/json' } : {}) },
        signal: AbortSignal.timeout(8000),
        cache: 'no-store',
      });
    } catch {
      if (!this.sesion.credencialVigente(credencial)) throw new SoporteError(0, 'sesion_reemplazada');
      throw new SoporteError(0, 'sin_conexion');
    }
    if (respuesta.status === 401) {
      if (!this.sesion.invalidarSiVigente(credencial)) throw new SoporteError(0, 'sesion_reemplazada');
      throw new SoporteError(401, 'sesion_no_valida');
    }
    if (!this.sesion.credencialVigente(credencial)) throw new SoporteError(0, 'sesion_reemplazada');
    let datos: unknown;
    try { datos = await respuesta.json(); } catch {
      if (!this.sesion.credencialVigente(credencial)) throw new SoporteError(0, 'sesion_reemplazada');
      if (!respuesta.ok) throw new SoporteError(respuesta.status, respuesta.status === 503 ? 'no_disponible' : 'error');
      throw new SoporteError(503, 'respuesta_invalida');
    }
    if (!this.sesion.credencialVigente(credencial)) throw new SoporteError(0, 'sesion_reemplazada');
    if (!respuesta.ok) {
      const cuerpo = objeto(datos) ? datos : {};
      throw new SoporteError(respuesta.status, typeof cuerpo.error === 'string' ? cuerpo.error : 'error');
    }
    return datos;
  }

  async crear(asunto: string, descripcion: string, idPedido?: string): Promise<ResultadoCreacion> {
    if (!textoValido(asunto, 150, false) || !textoValido(descripcion, 2000, true) ||
        (idPedido !== undefined && !ID_VALIDO.test(idPedido))) {
      throw new SoporteError(400, 'entrada_invalida');
    }
    const datos = await this.solicitar('soporte/solicitudes', {
      method: 'POST', body: JSON.stringify({ asunto: asunto.trim(), descripcion: descripcion.trim(),
        ...(idPedido !== undefined ? { id_pedido: idPedido } : {}) }),
    });
    if (!objeto(datos) || typeof datos.id_solicitud !== 'string' || typeof datos.estado !== 'string' ||
        !ESTADOS.includes(datos.estado as EstadoSoporte) || typeof datos.fecha !== 'string') {
      throw new SoporteError(503, 'respuesta_invalida');
    }
    return { id_solicitud: datos.id_solicitud, estado: datos.estado as EstadoSoporte, fecha: datos.fecha };
  }

  async listar(filtro: FiltroSolicitudes = {}): Promise<ListaSolicitudes> {
    if (filtro.estado !== undefined && !ESTADOS.includes(filtro.estado)) throw new SoporteError(400, 'entrada_invalida');
    if (filtro.pagina !== undefined && (!Number.isSafeInteger(filtro.pagina) || filtro.pagina < 1)) throw new SoporteError(400, 'entrada_invalida');
    if (filtro.limite !== undefined && (!Number.isSafeInteger(filtro.limite) || filtro.limite < 1 || filtro.limite > 50)) throw new SoporteError(400, 'entrada_invalida');
    const parametros = new URLSearchParams();
    if (filtro.estado) parametros.set('estado', filtro.estado);
    if (filtro.pagina) parametros.set('pagina', String(filtro.pagina));
    if (filtro.limite) parametros.set('limite', String(filtro.limite));
    const datos = await this.solicitar(`soporte/solicitudes${parametros.size ? `?${parametros}` : ''}`);
    if (!objeto(datos) || !Array.isArray(datos.datos) || !datos.datos.every(solicitudValida) ||
        !objeto(datos.paginacion) || typeof datos.paginacion['pagina'] !== 'number' ||
        typeof datos.paginacion['limite'] !== 'number' || typeof datos.paginacion['total'] !== 'number') {
      throw new SoporteError(503, 'respuesta_invalida');
    }
    return datos as unknown as ListaSolicitudes;
  }

  async detalle(id: string): Promise<DetalleSolicitud> {
    if (!ID_VALIDO.test(id)) throw new SoporteError(400, 'entrada_invalida');
    const datos = await this.solicitar(`soporte/solicitudes/${id}`);
    if (!objeto(datos) || !solicitudValida(datos.solicitud) || !objeto(datos.solicitud) ||
        typeof datos.solicitud.descripcion !== 'string' || !Array.isArray(datos.solicitud.respuestas) ||
        !datos.solicitud.respuestas.every(respuestaValida)) {
      throw new SoporteError(503, 'respuesta_invalida');
    }
    return datos.solicitud as unknown as DetalleSolicitud;
  }

  async responder(id: string, mensaje: string): Promise<ResultadoRespuesta> {
    if (!ID_VALIDO.test(id) || !textoValido(mensaje, 2000, true)) throw new SoporteError(400, 'entrada_invalida');
    const datos = await this.solicitar(`soporte/solicitudes/${id}/respuestas`, {
      method: 'POST', body: JSON.stringify({ mensaje: mensaje.trim() }),
    });
    if (!objeto(datos) || typeof datos.id_respuesta !== 'string' || typeof datos.estado !== 'string' ||
        !ESTADOS.includes(datos.estado as EstadoSoporte) || typeof datos.fecha !== 'string') {
      throw new SoporteError(503, 'respuesta_invalida');
    }
    return { id_respuesta: datos.id_respuesta, estado: datos.estado as EstadoSoporte, fecha: datos.fecha };
  }
}
