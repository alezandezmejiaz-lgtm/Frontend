import { inject, Injectable, InjectionToken, signal } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { environment } from '../../environments/environment';
import { SesionService, type CredencialSesion } from '../acceso/sesion.service';
import { apiUrl } from './api-base';

export type EstadoPush = 'no_configurado' | 'no_disponible' | 'inactivo' | 'activando' | 'activo' | 'bloqueado' | 'pendiente_servidor' | 'error';

export class PushError extends Error {
  constructor(
    readonly estado: number,
    readonly codigo: string,
  ) { super(codigo); }
}

export interface ProveedorPush {
  iniciar(): Promise<EstadoPush>;
  activar(obtenerToken: () => Promise<string>): Promise<EstadoPush>;
  desactivar(): Promise<EstadoPush>;
  estado(): EstadoPush;
}

export interface ClientePush {
  start(): Promise<unknown>;
  setUserId(idUsuario: string, proveedorToken: { fetchToken(idUsuario: string): Promise<{ token: string }> }): Promise<unknown>;
  stop(): Promise<unknown>;
  getRegistrationState(): Promise<string>;
}
export interface SdkPush { Client: new (opciones: { instanceId: string }) => ClientePush; }

export const PUSH_BEAMS_INSTANCE_ID = new InjectionToken<string>('PUSH_BEAMS_INSTANCE_ID', {
  providedIn: 'root', factory: () => environment.pushBeamsInstanceId,
});
export const PUSH_BEAMS_NATIVO = new InjectionToken<boolean>('PUSH_BEAMS_NATIVO', {
  providedIn: 'root', factory: () => Capacitor.isNativePlatform(),
});
export const PUSH_BEAMS_SDK = new InjectionToken<() => Promise<SdkPush>>('PUSH_BEAMS_SDK', {
  providedIn: 'root', factory: () => () => import('@pusher/push-notifications-web'),
});
export const PUSH_BEAMS_COMPATIBLE = new InjectionToken<() => boolean>('PUSH_BEAMS_COMPATIBLE', {
  providedIn: 'root', factory: () => navegadorCompatible,
});

export function navegadorCompatible(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  if (!window.isSecureContext || !('serviceWorker' in navigator) || !('PushManager' in window) ||
      !('Notification' in window) || !('indexedDB' in window)) return false;
  const agente = navigator.userAgent;
  const chromium = typeof (window as unknown as { chrome?: unknown }).chrome !== 'undefined' && navigator.vendor === 'Google Inc.';
  return chromium || agente.includes('Firefox') || agente.includes('OPR') || agente.includes('Edg');
}

export function usuarioDeToken(token: string): string {
  const partes = token.split('.');
  if (partes.length !== 3) throw new PushError(503, 'token_no_valido');
  let sub: unknown;
  try {
    const carga = JSON.parse(atob(partes[1].replace(/-/g, '+').replace(/_/g, '/'))) as { sub?: unknown };
    sub = carga?.sub;
  } catch { throw new PushError(503, 'token_no_valido'); }
  if (typeof sub !== 'string' || !/^[A-Za-z0-9_\-=@,.;]{1,164}$/.test(sub)) throw new PushError(503, 'token_no_valido');
  return sub;
}

const permisoNavegador = (): NotificationPermission | null => typeof Notification === 'undefined' ? null : Notification.permission;

export class ProveedorPushWeb implements ProveedorPush {
  private cliente: ClientePush | null = null;
  private actual: EstadoPush;

  constructor(
    private readonly instanceId: string,
    private readonly cargarSdk: () => Promise<SdkPush>,
    private readonly compatible: () => boolean,
  ) {
    this.actual = !instanceId.trim() ? 'no_configurado' : this.compatible() ? 'inactivo' : 'no_disponible';
  }

  estado(): EstadoPush { return this.actual; }

  private async crearCliente(): Promise<ClientePush> {
    if (!this.cliente) {
      const sdk = await this.cargarSdk();
      this.cliente = new sdk.Client({ instanceId: this.instanceId.trim() });
    }
    return this.cliente;
  }

  async iniciar(): Promise<EstadoPush> {
    if (this.actual === 'no_configurado' || this.actual === 'no_disponible') return this.actual;
    const permiso = permisoNavegador();
    if (permiso === 'denied') return this.actual = 'bloqueado';
    if (permiso !== 'granted') return this.actual = 'inactivo';
    try {
      const cliente = await this.crearCliente();
      const registro = await cliente.getRegistrationState();
      return this.actual = registro === 'PERMISSION_GRANTED_REGISTERED_WITH_BEAMS' ? 'activo' : 'inactivo';
    } catch { return this.actual = 'inactivo'; }
  }

  async activar(obtenerToken: () => Promise<string>): Promise<EstadoPush> {
    if (this.actual === 'no_configurado' || this.actual === 'no_disponible' || this.actual === 'activando') return this.actual;
    if (permisoNavegador() === 'denied') return this.actual = 'bloqueado';
    this.actual = 'activando';
    let iniciado = false;
    try {
      const token = await obtenerToken();
      const idUsuario = usuarioDeToken(token);
      const cliente = await this.crearCliente();
      await cliente.start();
      iniciado = true;
      if (permisoNavegador() === 'denied') return this.actual = 'bloqueado';
      let primero: string | null = token;
      await cliente.setUserId(idUsuario, {
        fetchToken: async () => {
          if (primero) { const entregado = primero; primero = null; return { token: entregado }; }
          return { token: await obtenerToken() };
        },
      });
      return this.actual = 'activo';
    } catch (error) {
      if (iniciado) await this.cliente?.stop().catch(() => undefined);
      if (permisoNavegador() === 'denied') return this.actual = 'bloqueado';
      if (error instanceof PushError && error.estado === 503 && error.codigo === 'push_no_configurado') return this.actual = 'pendiente_servidor';
      return this.actual = 'error';
    }
  }

  async desactivar(): Promise<EstadoPush> {
    if (this.actual === 'no_configurado' || this.actual === 'no_disponible') return this.actual;
    const cliente = this.cliente;
    if (!cliente) return this.actual = permisoNavegador() === 'denied' ? 'bloqueado' : 'inactivo';
    try {
      await cliente.stop();
      this.cliente = null;
      return this.actual = permisoNavegador() === 'denied' ? 'bloqueado' : 'inactivo';
    } catch { return this.actual = 'error'; }
  }
}

export class ProveedorPushAndroidPendienteFirebase implements ProveedorPush {
  estado(): EstadoPush { return 'no_disponible'; }
  async iniciar(): Promise<EstadoPush> { return 'no_disponible'; }
  async activar(): Promise<EstadoPush> { return 'no_disponible'; }
  async desactivar(): Promise<EstadoPush> { return 'no_disponible'; }
}

@Injectable({ providedIn: 'root' })
export class PushBeamsService {
  private readonly sesion = inject(SesionService);
  private readonly instanceId = inject(PUSH_BEAMS_INSTANCE_ID);
  private readonly proveedor: ProveedorPush | null = this.instanceId.trim()
    ? (inject(PUSH_BEAMS_NATIVO)
      ? new ProveedorPushAndroidPendienteFirebase()
      : new ProveedorPushWeb(this.instanceId, inject(PUSH_BEAMS_SDK), inject(PUSH_BEAMS_COMPATIBLE)))
    : null;
  private readonly estadoInterno = signal<EstadoPush>(this.proveedor ? this.proveedor.estado() : 'no_configurado');
  readonly estado = this.estadoInterno.asReadonly();

  async iniciar(): Promise<void> {
    if (!this.proveedor) return;
    try { this.estadoInterno.set(await this.proveedor.iniciar()); }
    catch { this.estadoInterno.set('inactivo'); }
  }

  async activar(): Promise<void> {
    const proveedor = this.proveedor;
    if (!proveedor || this.estadoInterno() === 'activando') return;
    const credencial = this.sesion.capturarCredencial();
    if (!credencial) { this.estadoInterno.set('error'); return; }
    this.estadoInterno.set('activando');
    try { this.estadoInterno.set(await proveedor.activar(() => this.solicitarToken(credencial))); }
    catch { this.estadoInterno.set('error'); }
    if (!this.sesion.credencialVigente(credencial)) await this.desactivar();
  }

  async desactivar(): Promise<void> {
    if (!this.proveedor) return;
    try { this.estadoInterno.set(await this.proveedor.desactivar()); }
    catch { this.estadoInterno.set('error'); }
  }

  private async solicitarToken(credencial: CredencialSesion): Promise<string> {
    let respuesta: Response;
    try {
      respuesta = await fetch(apiUrl('/notificaciones/beams-token'), {
        headers: { Authorization: `Bearer ${credencial.token}` },
        signal: AbortSignal.timeout(8000),
        cache: 'no-store',
      });
    } catch {
      throw new PushError(0, this.sesion.credencialVigente(credencial) ? 'sin_conexion' : 'sesion_reemplazada');
    }
    if (respuesta.status === 401) {
      if (!this.sesion.invalidarSiVigente(credencial)) throw new PushError(0, 'sesion_reemplazada');
      throw new PushError(401, 'sesion_no_valida');
    }
    if (!this.sesion.credencialVigente(credencial)) throw new PushError(0, 'sesion_reemplazada');
    let datos: unknown = null;
    try { datos = await respuesta.json(); } catch { datos = null; }
    if (!this.sesion.credencialVigente(credencial)) throw new PushError(0, 'sesion_reemplazada');
    const cuerpo = datos && typeof datos === 'object' && !Array.isArray(datos) ? datos as Record<string, unknown> : {};
    if (!respuesta.ok) throw new PushError(respuesta.status, typeof cuerpo['error'] === 'string' ? cuerpo['error'] : 'error');
    if (typeof cuerpo['token'] !== 'string' || !cuerpo['token']) throw new PushError(503, 'respuesta_invalida');
    return cuerpo['token'];
  }
}
