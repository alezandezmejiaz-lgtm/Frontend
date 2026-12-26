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

export const LIMITE_DIRECCIONES = 5;

export const coordenadaValida = (valor: string, maximo: number): boolean =>
  /^-?\d{1,3}(\.\d{1,8})?$/.test(valor) && Math.abs(Number(valor)) <= maximo;

export const fueraDeRangoEcuador = (latitud: string, longitud: string): boolean => {
  if (!coordenadaValida(latitud, 90) || !coordenadaValida(longitud, 180)) return false;
  const lat = Number(latitud);
  const lon = Number(longitud);
  return lat < -5.1 || lat > 1.5 || lon < -92.1 || lon > -75.1;
};

export function mensajeErrorDireccion(error: unknown): string {
  if (!(error instanceof DireccionError)) return 'No se pudo gestionar la dirección. Vuelva a intentarlo.';
  const mensajes: Record<string, string> = {
    sesion_reemplazada: 'La sesión cambió. Vuelva a consultar sus direcciones.',
    sesion_no_valida: 'La sesión venció. Inicie sesión de nuevo.',
    entrada_invalida: 'Revise la dirección y las coordenadas ingresadas.',
    no_encontrado: 'La dirección ya no está disponible. Actualice la lista.',
    limite_direcciones: `Alcanzó el límite de ${LIMITE_DIRECCIONES} direcciones. Elimine una para agregar otra.`,
    direccion_en_uso: 'No se puede eliminar una dirección utilizada por un pedido.',
    conflicto: 'La dirección cambió. Vuelva a consultar la lista.',
    conflicto_concurrencia: 'El servicio está ocupado. Inténtelo más tarde.',
    sin_conexion: 'Sin conexión. No se guardó ninguna operación para enviarla después.',
    fuera_de_cobertura: 'La ubicación está fuera de la cobertura de domicilio de Junín. Elija retiro u otra ubicación.',
    direccion_sin_ubicacion: 'La dirección no tiene ubicación. Indique un punto en el mapa o sus coordenadas.',
    cobertura_no_configurada: 'La cobertura de domicilio aún no está configurada. Puede elegir retiro.',
    sin_permiso: 'Su sesión no tiene permiso para gestionar direcciones.',
    demasiados_intentos: 'Demasiadas solicitudes. Espere un momento antes de volver a intentarlo.',
    demasiadas_solicitudes: 'Demasiadas solicitudes. Espere un momento antes de volver a intentarlo.',
  };
  if (mensajes[error.codigo]) return mensajes[error.codigo];
  const porEstado: Record<number, string> = {
    400: mensajes['entrada_invalida'], 401: mensajes['sesion_no_valida'], 403: mensajes['sin_permiso'],
    404: mensajes['no_encontrado'], 409: mensajes['conflicto'], 422: mensajes['fuera_de_cobertura'],
    429: mensajes['demasiadas_solicitudes'],
  };
  return porEstado[error.estado] ?? 'El servicio de direcciones no está disponible. Inténtelo más tarde.';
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
    if (respuesta.status === 204 && opciones.method === 'DELETE') return { eliminada: true };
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
