import { Injectable } from '@angular/core';
import type { Cotizacion } from './pedidos.service';

export type FaseCompra = 'sin_enviar' | 'enviando' | 'enviado' | 'resultado_desconocido';
export interface CompraGuardada {
  fase: FaseCompra;
  cotizacion?: Cotizacion;
  observaciones?: string;
  /** Marcador en MEMORIA tras 401: el token firmado es legible e incluye titular y compra. */
  token?: string;
  id_pedido?: string;
}

/** La compra vive solo en memoria de esta carga de la app, aislada por titular autenticado.
 * Ningún token de cotización, línea u observación se guarda en Web Storage. El token firmado
 * no autentica, pero sí revela identificador del titular, productos, cantidades e importes.
 * Una recarga pierde la identidad anterior: el aviso E2 solo mitiga (DP-40 pendiente).
 */
@Injectable({ providedIn: 'root' })
export class EstadoCompra {
  private titular: string | null = null;
  private compra: CompraGuardada | null = null;

  /** Retira exclusivamente claves antiguas de esta función, también tras actualizar la app. */
  private purgarClavesAntiguas(): void {
    for (const almacen of [localStorage, sessionStorage]) {
      for (let i = almacen.length - 1; i >= 0; i--) {
        const clave = almacen.key(i);
        if (clave?.startsWith('currinchero:compra:')) almacen.removeItem(clave);
      }
    }
  }

  vincular(sujeto: string | null): void {
    this.purgarClavesAntiguas();
    if (sujeto !== null && !/^[1-9]\d{0,18}$/.test(sujeto)) throw new Error('sesion_no_valida');
    if (sujeto !== this.titular) {
      this.compra = null;
      this.titular = sujeto;
    }
  }

  private exigir(sujeto: string): void {
    this.vincular(sujeto);
    if (!this.titular) throw new Error('sesion_no_valida');
  }

  leer(sujeto: string): CompraGuardada | null {
    this.exigir(sujeto);
    return this.compra;
  }

  guardar(sujeto: string, compra: CompraGuardada): void {
    this.exigir(sujeto);
    this.compra = compra;
  }

  /** Tras 401/cierre forzado: solo token y fase en memoria hasta recargar o cambiar titular. */
  reducirEnMemoria(sujeto: string): void {
    // No vincular un titular viejo: una respuesta 401 tardía no puede reactivar su compra
    // después de haberse autenticado otro usuario.
    if (this.titular !== sujeto) return;
    try { this.purgarClavesAntiguas(); } catch { /* La reducción en memoria sigue siendo obligatoria. */ }
    if (this.compra && ['enviando', 'resultado_desconocido'].includes(this.compra.fase)) {
      const token = this.compra.cotizacion?.token ?? this.compra.token;
      this.compra = token ? { token, fase: 'resultado_desconocido' } : null;
    } else {
      this.compra = null;
    }
  }

  /** Cierre voluntario confirmado: no queda token en memoria ni en Web Storage. */
  eliminar(sujeto: string): void {
    this.exigir(sujeto);
    this.compra = null;
  }
}
