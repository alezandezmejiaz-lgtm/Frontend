import type { ProductoCatalogoVista } from './catalogo-explorador.component';

export type OrdenCatalogo = 'original' | 'precio-asc' | 'precio-desc';

export interface FiltrosCatalogo {
  busqueda: string;
  categoria: string;
  disponibilidad: 'todos' | 'disponibles';
  orden: OrdenCatalogo;
}

export interface SolicitudFiltro {
  id: number;
  productos: readonly ProductoCatalogoVista[];
  filtros: FiltrosCatalogo;
}

export interface RespuestaFiltro {
  id: number;
  resultados: ProductoCatalogoVista[];
  categorias: string[];
}

export function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('es');
}

export function coincide(producto: ProductoCatalogoVista, filtros: FiltrosCatalogo): boolean {
  const busqueda = normalizar(filtros.busqueda.trim());
  return (
    (!busqueda || normalizar(`${producto.nombre} ${producto.descripcion}`).includes(busqueda)) &&
    (!filtros.categoria || producto.categoria === filtros.categoria) &&
    (filtros.disponibilidad === 'todos' || producto.disponible)
  );
}

export function comparar(a: ProductoCatalogoVista, b: ProductoCatalogoVista, orden: OrdenCatalogo): number {
  return orden === 'precio-asc' ? a.precio - b.precio : b.precio - a.precio;
}

export function procesarEnWorker(solicitud: SolicitudFiltro): RespuestaFiltro {
  const categorias = new Set<string>();
  const resultados: ProductoCatalogoVista[] = [];
  for (const producto of solicitud.productos) {
    if (producto.categoria) categorias.add(producto.categoria);
    if (coincide(producto, solicitud.filtros)) resultados.push(producto);
  }
  if (solicitud.filtros.orden !== 'original') {
    resultados.sort((a, b) => comparar(a, b, solicitud.filtros.orden));
  }
  return {
    id: solicitud.id,
    resultados,
    categorias: [...categorias].sort((a, b) => a.localeCompare(b, 'es')),
  };
}
