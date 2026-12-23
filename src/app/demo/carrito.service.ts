import { Injectable } from '@angular/core';

export interface LineaCarritoGuardada { id_producto: number; cantidad: number }
export interface LecturaCarrito {
  lineas: LineaCarritoGuardada[];
  modificado_en: number | null;
  aviso: string;
}
export interface ProductoParaCarrito {
  id: number;
  precio: number;
  disponible: boolean;
  stock: number;
}

const DURACION_MS = 24 * 60 * 60 * 1000;
const prefijo = 'currinchero:carrito:';
const propietarioValido = (id: string | null): id is string => typeof id === 'string' && /^[1-9]\d{0,18}$/.test(id);
const lineasValidas = (lineas: unknown): lineas is LineaCarritoGuardada[] => {
  if (!Array.isArray(lineas) || lineas.length > 50) return false;
  const vistos = new Set<number>();
  return lineas.every((linea) => {
    if (linea === null || typeof linea !== 'object' || Array.isArray(linea)) return false;
    const dato = linea as Record<string, unknown>;
    if (Object.keys(dato).length !== 2 || !Object.hasOwn(dato, 'id_producto') || !Object.hasOwn(dato, 'cantidad') ||
        !Number.isSafeInteger(dato['id_producto']) || Number(dato['id_producto']) <= 0 ||
        !Number.isSafeInteger(dato['cantidad']) || Number(dato['cantidad']) < 1 || Number(dato['cantidad']) > 999 ||
        vistos.has(dato['id_producto'] as number)) return false;
    vistos.add(dato['id_producto'] as number);
    return true;
  });
};

@Injectable({ providedIn: 'root' })
export class CarritoService {
  leer(propietario: string | null): LecturaCarrito {
    const vacio = (aviso = ''): LecturaCarrito => ({ lineas: [], modificado_en: null, aviso });
    if (!propietarioValido(propietario)) return vacio();
    const clave = `${prefijo}${propietario}`;
    let valor: string | null;
    try { valor = localStorage.getItem(clave); }
    catch { return vacio('No se pudo acceder al carrito guardado en este dispositivo. Puede volver a agregar productos.'); }
    if (valor === null) return vacio();
    try {
      const datos: unknown = JSON.parse(valor);
      if (!datos || typeof datos !== 'object' || Array.isArray(datos)) throw new Error('carrito_invalido');
      const contenido = datos as Record<string, unknown>;
      if (Object.keys(contenido).length !== 2 || !Object.hasOwn(contenido, 'lineas') || !Object.hasOwn(contenido, 'modificado_en') ||
          !lineasValidas(contenido['lineas']) || !Number.isSafeInteger(contenido['modificado_en']) ||
          Number(contenido['modificado_en']) <= 0 || Number(contenido['modificado_en']) > Date.now()) throw new Error('carrito_invalido');
      if (Date.now() - Number(contenido['modificado_en']) >= DURACION_MS) {
        this.limpiar(propietario);
        return vacio('El carrito guardado venció tras 24 horas y se descartó.');
      }
      return { lineas: contenido['lineas'], modificado_en: contenido['modificado_en'] as number, aviso: '' };
    } catch {
      this.limpiar(propietario);
      return vacio('El carrito guardado estaba dañado y se descartó.');
    }
  }

  guardar(propietario: string | null, lineas: LineaCarritoGuardada[], modificado_en = Date.now()): boolean {
    if (!propietarioValido(propietario) || !lineasValidas(lineas) || !Number.isSafeInteger(modificado_en) ||
        modificado_en <= 0 || modificado_en > Date.now()) return false;
    if (!lineas.length) return this.limpiar(propietario);
    try {
      localStorage.setItem(`${prefijo}${propietario}`, JSON.stringify({ modificado_en, lineas }));
      return true;
    } catch { return false; }
  }

  limpiar(propietario: string | null): boolean {
    if (!propietarioValido(propietario)) return false;
    try { localStorage.removeItem(`${prefijo}${propietario}`); return true; }
    catch { return false; }
  }

  revalidar(lineas: LineaCarritoGuardada[], productos: readonly ProductoParaCarrito[]): { lineas: LineaCarritoGuardada[]; ajustadas: boolean } {
    const disponibles = new Map(productos.map((producto) => [producto.id, producto]));
    const actualizadas = lineas.flatMap((linea) => {
      const producto = disponibles.get(linea.id_producto);
      if (!producto?.disponible || !Number.isSafeInteger(producto.stock) || producto.stock < 1 ||
          !Number.isFinite(producto.precio) || producto.precio < 0) return [];
      return [{ id_producto: linea.id_producto, cantidad: Math.min(linea.cantidad, producto.stock) }];
    });
    return { lineas: actualizadas, ajustadas: actualizadas.length !== lineas.length ||
      actualizadas.some((linea, i) => linea.cantidad !== lineas[i].cantidad) };
  }
}
