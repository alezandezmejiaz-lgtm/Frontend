import { inject, Injectable } from '@angular/core';

import { imagenBackendUrl } from '../demo/api-base';
import { CatalogoPublicoService, type ProductoPublico } from '../demo/catalogo-publico.service';
import type { ProductoCatalogoVista } from './catalogo-explorador.component';
import type { CatalogoGateway } from './catalogo-gateway';

@Injectable()
export class CatalogoPublicoGateway implements CatalogoGateway {
  readonly disponible = true;
  private readonly api = inject(CatalogoPublicoService);

  async consultarProductos(): Promise<readonly ProductoCatalogoVista[]> {
    const [categorias, primera] = await Promise.all([
      this.api.listarCategorias(),
      this.api.listarProductos({ pagina: 1, limite: 50 }),
    ]);
    const nombres = new Map(categorias.map((categoria) => [categoria.id_categoria, categoria.nombre]));
    const productos = [...primera.datos];
    let pagina = 1;
    let respuesta = primera;
    while (productos.length < respuesta.paginacion.total) {
      if (respuesta.paginacion.pagina !== pagina || respuesta.datos.length === 0) {
        throw new Error('Paginación del catálogo no válida');
      }
      respuesta = await this.api.listarProductos({ pagina: ++pagina, limite: 50 });
      productos.push(...respuesta.datos);
    }
    return productos.map((producto) => this.convertir(producto, nombres));
  }

  private convertir(producto: ProductoPublico, nombres: Map<string, string>): ProductoCatalogoVista {
    let imagenUrl: string | undefined;
    if (producto.imagen_url) {
      try { imagenUrl = imagenBackendUrl(producto.imagen_url); }
      catch { imagenUrl = undefined; }
    }
    return {
      id: producto.id_producto,
      nombre: producto.nombre,
      descripcion: producto.descripcion ?? '',
      categoria: nombres.get(producto.id_categoria) ?? producto.categoria,
      presentacion: producto.presentacion ?? undefined,
      precio: Number(producto.precio),
      disponible: producto.disponible,
      imagenUrl,
    };
  }
}
