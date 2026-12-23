import { inject, Injectable } from '@angular/core';
import { SesionService } from '../acceso/sesion.service';
import { apiUrl } from './api-base';
export interface LineaCotizacion {
  id_producto: string;
  nombre: string;
  cantidad: number;
  precio_unitario: string;
  subtotal: string;
}
export interface Cotizacion {
  token: string;
  id_cotizacion: string;
  emitida_en: string;
  vigente_hasta: string;
  hora_servidor: string;
  vigencia_segundos: number;
  modalidad_entrega: 'retiro' | 'domicilio';
  id_direccion?: string;
  detalles: LineaCotizacion[];
  subtotal: string;
  costo_entrega: string;
  total_cotizado: string;
  avisos: { id_producto: string; aviso: string; disponible: number | null }[];
  identidad_compra?: 'heredada' | 'nueva';
  cambios_de_precio?: { id_producto: string; precio_anterior: string; precio_nuevo: string }[];
}
export interface Pedido {
  id_pedido: string;
  codigo: string;
  estado: string;
  total: string;
  fecha_pedido: string;
  pago?: { metodo: string; estado: string; monto: string };
  detalles?: { id_producto: string; nombre?: string | null; cantidad: number; precio_unitario: string; subtotal: string }[];
  historial?: { estado_anterior: string | null; estado_nuevo: string; fecha_cambio: string }[];
}
export interface PedidoDetalle extends Pedido {
  modalidad_entrega: 'retiro' | 'domicilio';
  subtotal: string;
  costo_entrega: string;
  observaciones: string | null;
  detalles: { id_producto: string; nombre: string | null; cantidad: number; precio_unitario: string; subtotal: string }[];
  pago: { metodo: string; estado: string; monto: string };
  historial: { estado_anterior: string | null; estado_nuevo: string; fecha_cambio: string }[];
}
export interface ListaPedidos { datos: Pedido[]; paginacion: { pagina: number; limite: number; total: number }; }
export interface ResultadoPedido { pedido: Pedido; idempotente: boolean; }
export interface PedidoExistente { id_pedido: string; codigo: string; estado: string; total: string; fecha_pedido: string; }
export type ResultadoCotizacion = { cotizacion: Cotizacion } | { pedido_existente: PedidoExistente };

export class PedidoError extends Error {
  constructor(
    readonly estado: number,
    readonly codigo: string,
    readonly detalle?: Record<string, unknown>,
    readonly retryAfter?: number,
  ) { super(codigo); }
}

const importe = (valor: unknown): valor is string => typeof valor === 'string' && /^(0|[1-9]\d*)\.\d{2}$/.test(valor);
type RespuestaApi = Record<string, unknown> & {
  id_pedido?: unknown; codigo?: unknown; estado?: unknown; total?: unknown; fecha_pedido?: unknown;
  error?: unknown; detalle?: unknown; pedido_existente?: unknown; cotizacion?: unknown;
  token?: unknown; id_cotizacion?: unknown; modalidad_entrega?: unknown; total_cotizado?: unknown;
  subtotal?: unknown; costo_entrega?: unknown; hora_servidor?: unknown; vigente_hasta?: unknown;
  detalles?: unknown; avisos?: unknown; pedido?: unknown; idempotente?: unknown; datos?: unknown;
  paginacion?: unknown; metodo?: unknown; monto?: unknown; historial?: unknown;
};
const objeto = (valor: unknown): valor is RespuestaApi => !!valor && typeof valor === 'object' && !Array.isArray(valor);
const pedidoValido = (valor: unknown): valor is Pedido =>
  objeto(valor) && typeof valor.id_pedido === 'string' && typeof valor.codigo === 'string' &&
  typeof valor.estado === 'string' && importe(valor.total) && typeof valor.fecha_pedido === 'string';

@Injectable({ providedIn: 'root' })
export class PedidosService {
  private readonly sesion = inject(SesionService);

  private async solicitar(ruta: string, opciones: RequestInit = {}): Promise<{ respuesta: Response; datos: unknown }> {
    const credencial = this.sesion.capturarCredencial();
    if (!credencial) throw new PedidoError(401, 'sesion_no_valida');
    let respuesta: Response;
    try {
      respuesta = await fetch(apiUrl(`/${ruta}`), {
        ...opciones,
        headers: { Authorization: `Bearer ${credencial.token}`, ...(opciones.body ? { 'Content-Type': 'application/json' } : {}) },
        signal: AbortSignal.timeout(8000),
        cache: 'no-store',
      });
    } catch {
      if (!this.sesion.credencialVigente(credencial)) throw new PedidoError(0, 'sesion_reemplazada');
      throw new PedidoError(0, 'sin_conexion');
    }
    // El estado HTTP invalida la credencial aunque el cuerpo esté vacío, mal formado o no sea JSON.
    if (respuesta.status === 401) {
      if (!this.sesion.invalidarSiVigente(credencial)) throw new PedidoError(0, 'sesion_reemplazada');
      throw new PedidoError(401, 'sesion_no_valida');
    }
    if (!this.sesion.credencialVigente(credencial)) throw new PedidoError(0, 'sesion_reemplazada');
    let datos: unknown;
    try { datos = await respuesta.json(); } catch {
      if (!this.sesion.credencialVigente(credencial)) throw new PedidoError(0, 'sesion_reemplazada');
      if (!respuesta.ok) throw new PedidoError(respuesta.status, respuesta.status === 503 ? 'no_disponible' : 'error');
      throw new PedidoError(503, 'respuesta_invalida');
    }
    if (!this.sesion.credencialVigente(credencial)) throw new PedidoError(0, 'sesion_reemplazada');
    if (!respuesta.ok) {
      const cuerpo = objeto(datos) ? datos : {};
      const espera = Number(respuesta.headers.get('Retry-After'));
      throw new PedidoError(respuesta.status, typeof cuerpo.error === 'string' ? cuerpo.error : 'error',
        objeto(cuerpo.detalle) ? cuerpo.detalle : undefined,
        Number.isSafeInteger(espera) && espera > 0 ? espera : undefined);
    }
    return { respuesta, datos };
  }

  async cotizar(detalles: { id_producto: string; cantidad: number }[], anterior?: string,
    entrega?: { modalidad_entrega: 'domicilio'; id_direccion: string }): Promise<ResultadoCotizacion> {
    if (entrega && !/^[1-9]\d{0,18}$/.test(entrega.id_direccion)) throw new PedidoError(400, 'entrada_invalida');
    const { datos } = await this.solicitar('cotizaciones', {
      method: 'POST', body: JSON.stringify({ modalidad_entrega: entrega?.modalidad_entrega ?? 'retiro', detalles,
        ...(entrega ? { id_direccion: entrega.id_direccion } : {}), ...(anterior ? { cotizacion_anterior: anterior } : {}) }),
    });
    if (objeto(datos) && pedidoValido(datos.pedido_existente)) return { pedido_existente: datos.pedido_existente };
    if (objeto(datos) && objeto(datos.cotizacion)) {
      const c = datos.cotizacion;
      if (typeof c.token === 'string' && typeof c.id_cotizacion === 'string' && c.modalidad_entrega === (entrega?.modalidad_entrega ?? 'retiro') &&
          importe(c.total_cotizado) && importe(c.subtotal) && importe(c.costo_entrega) &&
          typeof c.hora_servidor === 'string' && typeof c.vigente_hasta === 'string' &&
          Number.isFinite(Date.parse(c.hora_servidor)) && Number.isFinite(Date.parse(c.vigente_hasta)) &&
          Array.isArray(c.detalles) && c.detalles.length > 0 && Array.isArray(c.avisos)) {
        return { cotizacion: { ...c as unknown as Cotizacion, ...(entrega ? { id_direccion: entrega.id_direccion } : {}) } };
      }
    }
    throw new PedidoError(503, 'respuesta_invalida');
  }

  async registrar(cotizacion: Cotizacion, observaciones: string): Promise<ResultadoPedido> {
    if (cotizacion.modalidad_entrega === 'domicilio' && (!cotizacion.id_direccion || !/^[1-9]\d{0,18}$/.test(cotizacion.id_direccion))) {
      throw new PedidoError(400, 'entrada_invalida');
    }
    const { respuesta, datos } = await this.solicitar('pedidos', {
      method: 'POST', body: JSON.stringify({ cotizacion: cotizacion.token, total_cotizado: cotizacion.total_cotizado,
        metodo_pago: 'efectivo', ...(cotizacion.modalidad_entrega === 'domicilio' ? { id_direccion: cotizacion.id_direccion } : {}),
        ...(observaciones.trim() ? { observaciones: observaciones.trim() } : {}) }),
    });
    if (!objeto(datos) || !pedidoValido(datos.pedido) || typeof datos.idempotente !== 'boolean' ||
        (respuesta.status !== 201 && respuesta.status !== 200) || datos.idempotente !== (respuesta.status === 200)) {
      throw new PedidoError(503, 'respuesta_invalida');
    }
    return { pedido: datos.pedido, idempotente: datos.idempotente };
  }

  /** E2: consulta propia; Backend filtra por titular, limita a 20 por defecto y ordena por fecha. */
  async listar(): Promise<ListaPedidos> {
    const { datos } = await this.solicitar('pedidos');
    if (!objeto(datos) || !Array.isArray(datos.datos) || !datos.datos.every(pedidoValido) ||
        !objeto(datos.paginacion) || typeof datos.paginacion['pagina'] !== 'number' ||
        typeof datos.paginacion['limite'] !== 'number' || typeof datos.paginacion['total'] !== 'number') {
      throw new PedidoError(503, 'respuesta_invalida');
    }
    return datos as unknown as ListaPedidos;
  }

  /** E3: detalle exclusivamente del titular; ajeno e inexistente son indistinguibles (404). */
  async detalle(id: string): Promise<PedidoDetalle> {
    if (!/^[1-9]\d{0,18}$/.test(id)) throw new PedidoError(400, 'entrada_invalida');
    const { datos } = await this.solicitar(`pedidos/${id}`);
    if (!objeto(datos) || !pedidoValido(datos.pedido) || !objeto(datos.pedido) ||
        !importe(datos.pedido.subtotal) || !importe(datos.pedido.costo_entrega) ||
        !Array.isArray(datos.pedido.detalles) || !Array.isArray(datos.pedido.historial) ||
        !objeto(datos.pedido.pago) || typeof datos.pedido.pago.metodo !== 'string' ||
        typeof datos.pedido.pago.estado !== 'string' || !importe(datos.pedido.pago.monto)) {
      throw new PedidoError(503, 'respuesta_invalida');
    }
    return datos.pedido as unknown as PedidoDetalle;
  }
}
