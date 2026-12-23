import { inject, Injectable } from '@angular/core';
import { SesionService } from '../acceso/sesion.service';
import { apiUrl } from '../demo/api-base';

export interface Direccion {
  id_direccion: string | number;
  direccion: string;
  referencia: string | null;
  latitud: string | null;
  longitud: string | null;
  principal: boolean;
}

export type DatosDireccion = Pick<Direccion, 'direccion' | 'referencia' | 'latitud' | 'longitud' | 'principal'>;

export class DireccionError extends Error {
  constructor(readonly estado: number, readonly codigo: string) { super(codigo); }
}

const objeto = (dato: unknown): dato is Record<string, unknown> => !!dato && typeof dato === 'object' && !Array.isArray(dato);
const idValido = (id: unknown): id is string | number =>
  (typeof id === 'string' && /^[1-9]\d{0,18}$/.test(id)) || (typeof id === 'number' && Number.isSafeInteger(id) && id > 0);
const direccionValida = (dato: unknown): dato is Direccion => objeto(dato) && idValido(dato['id_direccion']) &&
  typeof dato['direccion'] === 'string' && (dato['referencia'] === null || typeof dato['referencia'] === 'string') &&
  (dato['latitud'] === null || typeof dato['latitud'] === 'string') &&
  (dato['longitud'] === null || typeof dato['longitud'] === 'string') && typeof dato['principal'] === 'boolean';

@Injectable({ providedIn: 'root' })
export class DireccionesService {
  private readonly sesion = inject(SesionService);

  private async solicitar(ruta: string, opciones: RequestInit = {}): Promise<unknown> {
    const credencial = this.sesion.capturarCredencial();
    if (!credencial) throw new DireccionError(401, 'sesion_no_valida');
    let respuesta: Response;
    try {
      respuesta = await fetch(apiUrl(ruta), {
        ...opciones,
        headers: { Authorization: `Bearer ${credencial.token}`, ...(opciones.body ? { 'Content-Type': 'application/json' } : {}) },
        cache: 'no-store', signal: AbortSignal.timeout(8000),
      });
    } catch {
      if (!this.sesion.credencialVigente(credencial)) throw new DireccionError(0, 'sesion_reemplazada');
      throw new DireccionError(0, 'sin_conexion');
    }
    if (respuesta.status === 401) {
      if (!this.sesion.invalidarSiVigente(credencial)) throw new DireccionError(0, 'sesion_reemplazada');
      throw new DireccionError(401, 'sesion_no_valida');
    }
    if (!this.sesion.credencialVigente(credencial)) throw new DireccionError(0, 'sesion_reemplazada');
    const datos: unknown = await respuesta.json().catch(() => null);
    if (!this.sesion.credencialVigente(credencial)) throw new DireccionError(0, 'sesion_reemplazada');
    if (!respuesta.ok) throw new DireccionError(respuesta.status, objeto(datos) && typeof datos['error'] === 'string' ? datos['error'] : 'error');
    if (!objeto(datos)) throw new DireccionError(503, 'respuesta_invalida');
    return datos;
  }

  async listar(): Promise<Direccion[]> {
    const datos = await this.solicitar('/usuarios/direcciones');
    if (!objeto(datos) || !Array.isArray(datos['direcciones']) || !datos['direcciones'].every(direccionValida) ||
        !Number.isSafeInteger(datos['total']) || datos['total'] !== datos['direcciones'].length) throw new DireccionError(503, 'respuesta_invalida');
    return datos['direcciones'];
  }

  async guardar(datos: DatosDireccion, id?: string | number): Promise<Direccion> {
    if (id !== undefined && !idValido(id)) throw new DireccionError(400, 'entrada_invalida');
    const respuesta = await this.solicitar(id === undefined ? '/usuarios/direcciones' : `/usuarios/direcciones/${id}`, {
      method: id === undefined ? 'POST' : 'PATCH', body: JSON.stringify(datos),
    });
    if (!direccionValida(respuesta)) throw new DireccionError(503, 'respuesta_invalida');
    return respuesta;
  }

  async marcarPrincipal(id: string | number): Promise<Direccion> {
    if (!idValido(id)) throw new DireccionError(400, 'entrada_invalida');
    const respuesta = await this.solicitar(`/usuarios/direcciones/${id}`, { method: 'PATCH', body: JSON.stringify({ principal: true }) });
    if (!direccionValida(respuesta)) throw new DireccionError(503, 'respuesta_invalida');
    return respuesta;
  }

  async eliminar(id: string | number): Promise<void> {
    if (!idValido(id)) throw new DireccionError(400, 'entrada_invalida');
    const respuesta = await this.solicitar(`/usuarios/direcciones/${id}`, { method: 'DELETE' });
    if (!objeto(respuesta) || respuesta['eliminada'] !== true) throw new DireccionError(503, 'respuesta_invalida');
  }

  async cobertura(latitud: string, longitud: string): Promise<boolean> {
    const respuesta = await this.solicitar('/cobertura/validacion', { method: 'POST', body: JSON.stringify({ latitud, longitud }) });
    if (!objeto(respuesta) || typeof respuesta['dentro'] !== 'boolean' || respuesta['atribucion'] !== 'OpenStreetMap contributors') {
      throw new DireccionError(503, 'respuesta_invalida');
    }
    return respuesta['dentro'];
  }
}
