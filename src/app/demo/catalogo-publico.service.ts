import { Injectable } from '@angular/core';
import { apiUrl } from './api-base';

export interface Categoria {
  id_categoria: string;
  nombre: string;
  descripcion: string | null;
  imagen_url: string | null;
}
export interface ProductoPublico {
  id_producto: string;
  nombre: string;
  descripcion: string | null;
  marca: string | null;
  presentacion: string | null;
  precio: string;
  imagen_url: string | null;
  id_categoria: string;
  categoria: string;
  disponible: boolean;
  stock_maximo_compra: number;
}
export interface ListaProductosPublicos {
  datos: ProductoPublico[];
  paginacion: { pagina: number; limite: number; total: number };
}
export interface FiltrosProductos {
  q?: string;
  categoria?: string;
  disponible?: boolean;
  orden?: 'precio_asc' | 'precio_desc';
  pagina?: number;
  limite?: number;
}

export class CatalogoError extends Error {
  constructor(
    readonly estado: number,
    readonly codigo: string,
  ) { super(codigo); }
}

type RespuestaApi = Record<string, unknown> & {
  datos?: unknown; paginacion?: unknown; error?: unknown; id_producto?: unknown; nombre?: unknown;
  descripcion?: unknown; marca?: unknown; presentacion?: unknown; precio?: unknown; imagen_url?: unknown;
  id_categoria?: unknown; categoria?: unknown; disponible?: unknown; stock_maximo_compra?: unknown;
};
const objeto = (valor: unknown): valor is RespuestaApi => !!valor && typeof valor === 'object' && !Array.isArray(valor);
const importe = (valor: unknown): valor is string => typeof valor === 'string' && /^(0|[1-9]\d*)\.\d{2}$/.test(valor);
const categoriaValida = (valor: unknown): valor is Categoria =>
  objeto(valor) && typeof valor.id_categoria === 'string' && typeof valor.nombre === 'string' &&
  (valor.descripcion === null || typeof valor.descripcion === 'string') &&
  (valor.imagen_url === null || typeof valor.imagen_url === 'string');
const productoValido = (valor: unknown): valor is ProductoPublico =>
  objeto(valor) && typeof valor.id_producto === 'string' && typeof valor.nombre === 'string' &&
  (valor.descripcion === null || typeof valor.descripcion === 'string') &&
  (valor.marca === null || typeof valor.marca === 'string') &&
  (valor.presentacion === null || typeof valor.presentacion === 'string') &&
  importe(valor.precio) && (valor.imagen_url === null || typeof valor.imagen_url === 'string') &&
  typeof valor.id_categoria === 'string' && typeof valor.categoria === 'string' &&
  typeof valor.disponible === 'boolean' && Number.isSafeInteger(valor.stock_maximo_compra) &&
  (valor.stock_maximo_compra as number) >= 0 && (valor.stock_maximo_compra as number) <= 99;

@Injectable({ providedIn: 'root' })
export class CatalogoPublicoService {
  private readonly respuestas = new Map<string, { etag: string; datos: unknown }>();
  private readonly pendientes = new Map<string, Promise<unknown>>();

  private solicitar(ruta: string): Promise<unknown> {
    const pendiente = this.pendientes.get(ruta);
    if (pendiente) return pendiente;
    const solicitud = this.revalidar(ruta).finally(() => this.pendientes.delete(ruta));
    this.pendientes.set(ruta, solicitud);
    return solicitud;
  }

  private async revalidar(ruta: string): Promise<unknown> {
    const anterior = this.respuestas.get(ruta);
    let respuesta: Response;
    try {
      respuesta = await fetch(apiUrl(`/${ruta}`), {
        signal: AbortSignal.timeout(8000), cache: 'no-cache',
        ...(anterior ? { headers: { 'If-None-Match': anterior.etag } } : {}),
      });
    } catch {
      throw new CatalogoError(0, 'sin_conexion');
    }
    if (respuesta.status === 304) {
      if (anterior) return anterior.datos;
      throw new CatalogoError(503, 'respuesta_invalida');
    }
    let datos: unknown;
    try { datos = await respuesta.json(); } catch {
      if (!respuesta.ok) throw new CatalogoError(respuesta.status, respuesta.status === 503 ? 'no_disponible' : 'error');
      throw new CatalogoError(503, 'respuesta_invalida');
    }
    if (!respuesta.ok) {
      const cuerpo = objeto(datos) ? datos : {};
      throw new CatalogoError(respuesta.status, typeof cuerpo.error === 'string' ? cuerpo.error : 'error');
    }
    const etag = respuesta.headers.get('ETag');
    if (etag) {
      this.respuestas.delete(ruta);
      this.respuestas.set(ruta, { etag, datos });
      if (this.respuestas.size > 100) this.respuestas.delete(this.respuestas.keys().next().value!);
    } else this.respuestas.delete(ruta);
    return datos;
  }

  async listarCategorias(): Promise<Categoria[]> {
    const datos = await this.solicitar('categorias');
    if (!objeto(datos) || !Array.isArray(datos.datos) || !datos.datos.every(categoriaValida)) {
      throw new CatalogoError(503, 'respuesta_invalida');
    }
    return datos.datos;
  }

  async listarProductos(filtros: FiltrosProductos = {}): Promise<ListaProductosPublicos> {
    if (filtros.q !== undefined && (![...filtros.q].length || [...filtros.q].length > 40 || /[\p{Cc}]/u.test(filtros.q))) {
      throw new CatalogoError(400, 'entrada_invalida');
    }
    if (filtros.categoria !== undefined && !/^[1-9]\d{0,18}$/.test(filtros.categoria)) {
      throw new CatalogoError(400, 'entrada_invalida');
    }
    if (filtros.pagina !== undefined && (!Number.isSafeInteger(filtros.pagina) || filtros.pagina < 1 || filtros.pagina > 100000)) {
      throw new CatalogoError(400, 'entrada_invalida');
    }
    if (filtros.limite !== undefined && (!Number.isSafeInteger(filtros.limite) || filtros.limite < 1 || filtros.limite > 50)) {
      throw new CatalogoError(400, 'entrada_invalida');
    }
    const parametros = new URLSearchParams();
    if (filtros.q) parametros.set('q', filtros.q);
    if (filtros.categoria) parametros.set('categoria', filtros.categoria);
    if (filtros.disponible !== undefined) parametros.set('disponible', String(filtros.disponible));
    if (filtros.orden) parametros.set('orden', filtros.orden);
    if (filtros.pagina) parametros.set('pagina', String(filtros.pagina));
    if (filtros.limite) parametros.set('limite', String(filtros.limite));
    const datos = await this.solicitar(`productos${parametros.size ? `?${parametros}` : ''}`);
    if (!objeto(datos) || !Array.isArray(datos.datos) || !datos.datos.every(productoValido) ||
        !objeto(datos.paginacion) || typeof datos.paginacion['pagina'] !== 'number' ||
        typeof datos.paginacion['limite'] !== 'number' || typeof datos.paginacion['total'] !== 'number') {
      throw new CatalogoError(503, 'respuesta_invalida');
    }
    return datos as unknown as ListaProductosPublicos;
  }

  async listarDestacados(): Promise<ProductoPublico[]> {
    const datos = await this.solicitar('productos/destacados');
    if (!objeto(datos) || !Array.isArray(datos.datos) || datos.datos.length > 8 || !datos.datos.every(productoValido)) {
      throw new CatalogoError(503, 'respuesta_invalida');
    }
    return datos.datos;
  }

  async obtenerProducto(id: string): Promise<ProductoPublico> {
    if (!/^[1-9]\d{0,18}$/.test(id)) throw new CatalogoError(400, 'entrada_invalida');
    const datos = await this.solicitar(`productos/${id}`);
    if (!productoValido(datos)) throw new CatalogoError(503, 'respuesta_invalida');
    return datos;
  }
}
