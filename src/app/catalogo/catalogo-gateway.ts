import { InjectionToken } from '@angular/core';

import type { ProductoCatalogoVista } from './catalogo-explorador.component';

/** Puerto de presentación: no define la ruta, el formato HTTP ni el contrato del Backend. */
export interface CatalogoGateway {
  /** Solo un adaptador aprobado, con sesión válida, podrá habilitar la consulta. */
  readonly disponible: boolean;
  consultarProductos(): Promise<readonly ProductoCatalogoVista[]>;
}

/** Sin contrato ni sesión aprobados, no se realizan solicitudes de red. */
export const CATALOGO_GATEWAY = new InjectionToken<CatalogoGateway>('CATALOGO_GATEWAY', {
  providedIn: 'root',
  factory: () => ({
    disponible: false,
    consultarProductos: () => Promise.reject(new Error('Catálogo no configurado')),
  }),
});
