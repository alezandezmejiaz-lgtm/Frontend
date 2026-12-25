import { inject, Injectable, signal } from '@angular/core';
import { SesionService } from '../acceso/sesion.service';
import { apiUrl } from './api-base';

export type AsistenteId = 'aac-001' | 'aac-002' | 'aac-003';
export type OrigenAsistente = 'asistente_ia' | 'sistema';
export interface DerivacionAsistente { tipo: 'soporte'; accion: 'crear_solicitud'; }
export interface RespuestaAsistente {
  respuesta: string;
  asistente: AsistenteId;
  origen: OrigenAsistente;
  derivacion: DerivacionAsistente | null;
}
export interface MensajeAsistente {
  autor: 'usuario' | 'asistente';
  texto: string;
  origen: OrigenAsistente | null;
  derivacion: DerivacionAsistente | null;
}
export type HistorialesAsistentes = Record<AsistenteId, MensajeAsistente[]>;

export const ASISTENTES_IDS: readonly AsistenteId[] = ['aac-001', 'aac-002', 'aac-003'];
export const LIMITE_MENSAJE_ASISTENTE = 500;

export class AsistenteError extends Error {
  constructor(
    readonly estado: number,
    readonly codigo: string,
    readonly esperaSegundos: number | null = null,
  ) { super(codigo); }
}

const CONTROL = /\p{Cc}/u;

export const mensajeAsistenteValido = (valor: string): boolean => {
  if (typeof valor !== 'string' || CONTROL.test(valor)) return false;
  const limpio = valor.trim();
  return limpio !== '' && [...limpio].length <= LIMITE_MENSAJE_ASISTENTE;
};

const historialesVacios = (): HistorialesAsistentes => ({ 'aac-001': [], 'aac-002': [], 'aac-003': [] });
const objeto = (valor: unknown): valor is Record<string, unknown> => !!valor && typeof valor === 'object' && !Array.isArray(valor);

const leerEspera = (cabecera: string | null): number | null => {
  if (cabecera === null || !/^\d{1,6}$/.test(cabecera.trim())) return null;
  const segundos = Number(cabecera.trim());
  return segundos >= 1 ? segundos : null;
};

const derivacionDe = (valor: unknown): DerivacionAsistente | null | undefined => {
  if (valor === undefined) return null;
  if (!objeto(valor) || valor['tipo'] !== 'soporte' || valor['accion'] !== 'crear_solicitud' || Object.keys(valor).length !== 2) return undefined;
  return { tipo: 'soporte', accion: 'crear_solicitud' };
};

@Injectable({ providedIn: 'root' })
export class AsistentesService {
  private readonly sesion = inject(SesionService);
  private titular: string | null = null;
  readonly historiales = signal<HistorialesAsistentes>(historialesVacios());
  readonly enviando = signal<AsistenteId | null>(null);

  limpiar(): void {
    this.titular = null;
    this.enviando.set(null);
    this.historiales.set(historialesVacios());
  }

  sincronizarTitular(): void {
    if (this.titular !== null && this.titular !== this.sesion.sujeto) this.limpiar();
  }

  async consultar(asistente: AsistenteId, mensaje: string): Promise<RespuestaAsistente> {
    if (!ASISTENTES_IDS.includes(asistente) || !mensajeAsistenteValido(mensaje)) throw new AsistenteError(400, 'entrada_invalida');
    if (this.enviando() !== null) throw new AsistenteError(0, 'envio_en_curso');
    const credencial = this.sesion.capturarCredencial();
    if (!credencial) throw new AsistenteError(401, 'sesion_no_valida');
    this.sincronizarTitular();
    const sujeto = this.sesion.sujeto;
    const texto = mensaje.trim();
    this.enviando.set(asistente);
    try {
      let respuesta: Response;
      try {
        respuesta = await fetch(apiUrl(`/asistentes/${asistente}/consultas`), {
          method: 'POST',
          headers: { Authorization: `Bearer ${credencial.token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ mensaje: texto }),
          signal: AbortSignal.timeout(30000),
          cache: 'no-store',
        });
      } catch {
        if (!this.sesion.credencialVigente(credencial)) throw new AsistenteError(0, 'sesion_reemplazada');
        throw new AsistenteError(0, 'sin_conexion');
      }
      if (respuesta.status === 401) {
        if (!this.sesion.invalidarSiVigente(credencial)) throw new AsistenteError(0, 'sesion_reemplazada');
        throw new AsistenteError(401, 'sesion_no_valida');
      }
      if (!this.sesion.credencialVigente(credencial)) throw new AsistenteError(0, 'sesion_reemplazada');
      const espera = respuesta.status === 429 ? leerEspera(respuesta.headers.get('Retry-After')) : null;
      let datos: unknown;
      try { datos = await respuesta.json(); } catch {
        if (!this.sesion.credencialVigente(credencial)) throw new AsistenteError(0, 'sesion_reemplazada');
        if (!respuesta.ok) throw new AsistenteError(respuesta.status, respuesta.status === 503 ? 'no_disponible' : 'error', espera);
        throw new AsistenteError(503, 'respuesta_invalida');
      }
      if (!this.sesion.credencialVigente(credencial)) throw new AsistenteError(0, 'sesion_reemplazada');
      if (!respuesta.ok) {
        const cuerpo = objeto(datos) ? datos : {};
        throw new AsistenteError(respuesta.status, typeof cuerpo['error'] === 'string' ? cuerpo['error'] : 'error', espera);
      }
      const derivacion = objeto(datos) ? derivacionDe(datos['derivacion']) : undefined;
      if (!objeto(datos) || typeof datos['respuesta'] !== 'string' || datos['respuesta'].trim() === '' ||
          datos['asistente'] !== asistente || (datos['origen'] !== 'asistente_ia' && datos['origen'] !== 'sistema') ||
          derivacion === undefined) {
        throw new AsistenteError(503, 'respuesta_invalida');
      }
      const resultado: RespuestaAsistente = {
        respuesta: datos['respuesta'], asistente, origen: datos['origen'], derivacion,
      };
      this.titular = sujeto;
      this.historiales.update((actual) => ({
        ...actual,
        [asistente]: [
          ...actual[asistente],
          { autor: 'usuario', texto, origen: null, derivacion: null },
          { autor: 'asistente', texto: resultado.respuesta, origen: resultado.origen, derivacion: resultado.derivacion },
        ],
      }));
      return resultado;
    } finally {
      if (this.enviando() === asistente) this.enviando.set(null);
    }
  }
}
