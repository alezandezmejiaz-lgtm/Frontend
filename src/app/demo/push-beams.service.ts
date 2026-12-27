import { inject, Injectable, InjectionToken, signal } from '@angular/core';
import { Capacitor, CapacitorHttp } from '@capacitor/core';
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

export interface ManejadorPushAndroid { remove(): Promise<void>; }
export interface PluginPushAndroid {
  checkPermissions(): Promise<{ receive: string }>;
  requestPermissions(): Promise<{ receive: string }>;
  register(): Promise<void>;
  unregister(): Promise<void>;
  addListener(evento: 'registration', respuesta: (dato: { value: string }) => void): Promise<ManejadorPushAndroid>;
  addListener(evento: 'registrationError', respuesta: (dato: unknown) => void): Promise<ManejadorPushAndroid>;
}

export interface ClienteHttpPush {
  request(opciones: {
    url: string; method: 'POST' | 'PUT' | 'DELETE'; headers?: Record<string, string>;
    data?: unknown; connectTimeout: number; readTimeout: number;
  }): Promise<{ status: number; data: unknown }>;
}

export const PUSH_ANDROID_HTTP = new InjectionToken<ClienteHttpPush>('PUSH_ANDROID_HTTP', {
  providedIn: 'root', factory: () => ({ request: (opciones) => CapacitorHttp.request(opciones) }),
});

export const PUSH_BEAMS_INSTANCE_ID = new InjectionToken<string>('PUSH_BEAMS_INSTANCE_ID', {
  providedIn: 'root', factory: () => environment.pushBeamsInstanceId,
});
export const PUSH_BEAMS_NATIVO = new InjectionToken<boolean>('PUSH_BEAMS_NATIVO', {
  providedIn: 'root', factory: () => Capacitor.isNativePlatform(),
});
export const PUSH_BEAMS_SDK = new InjectionToken<() => Promise<SdkPush>>('PUSH_BEAMS_SDK', {
  providedIn: 'root', factory: () => () => import('@pusher/push-notifications-web'),
});
export const PUSH_BEAMS_ESPERAR = new InjectionToken<(milisegundos: number) => Promise<void>>('PUSH_BEAMS_ESPERAR', {
  providedIn: 'root', factory: () => (milisegundos) => new Promise((resolver) => setTimeout(resolver, milisegundos)),
});
export const PUSH_ANDROID_PLATAFORMA = new InjectionToken<() => boolean>('PUSH_ANDROID_PLATAFORMA', {
  providedIn: 'root', factory: () => () => Capacitor.getPlatform() === 'android',
});
export const PUSH_ANDROID_PLUGIN = new InjectionToken<() => Promise<PluginPushAndroid>>('PUSH_ANDROID_PLUGIN', {
  providedIn: 'root',
  factory: () => async () => {
    const { PushNotifications } = await import('@capacitor/push-notifications');
    return {
      checkPermissions: () => PushNotifications.checkPermissions(),
      requestPermissions: () => PushNotifications.requestPermissions(),
      register: () => PushNotifications.register(),
      unregister: () => PushNotifications.unregister(),
      addListener: (evento, respuesta) => evento === 'registration'
        ? PushNotifications.addListener('registration', respuesta as (dato: { value: string }) => void)
        : PushNotifications.addListener('registrationError', respuesta as (dato: { error: string }) => void),
    } satisfies PluginPushAndroid;
  },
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
  private version = 0;

  constructor(
    private readonly instanceId: string,
    private readonly cargarSdk: () => Promise<SdkPush>,
    private readonly compatible: () => boolean,
    private readonly esperar: (milisegundos: number) => Promise<void> = (milisegundos) => new Promise((resolver) => setTimeout(resolver, milisegundos)),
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
    const version = ++this.version;
    for (let intento = 0; intento < 3; intento++) {
      let iniciado = false;
      let faseSdk = false;
      let errorToken: unknown = null;
      try {
        if (version !== this.version) return this.actual;
        if (permisoNavegador() === 'denied') return this.actual = 'bloqueado';
        const token = await obtenerToken();
        const idUsuario = usuarioDeToken(token);
        if (version !== this.version) return this.actual;
        const cliente = await this.crearCliente();
        if (version !== this.version) return this.actual;
        faseSdk = true;
        await cliente.start();
        iniciado = true;
        if (version !== this.version) { await cliente.stop().catch(() => undefined); return this.actual; }
        if (permisoNavegador() === 'denied') { await cliente.stop().catch(() => undefined); return this.actual = 'bloqueado'; }
        let primero: string | null = token;
        await cliente.setUserId(idUsuario, {
          fetchToken: async () => {
            if (primero) { const entregado = primero; primero = null; return { token: entregado }; }
            try { return { token: await obtenerToken() }; }
            catch (error) { errorToken = error; throw error; }
          },
        });
        if (version !== this.version) { await cliente.stop().catch(() => undefined); return this.actual; }
        if (permisoNavegador() === 'denied') { await cliente.stop().catch(() => undefined); return this.actual = 'bloqueado'; }
        return this.actual = 'activo';
      } catch (error) {
        if (iniciado) await this.cliente?.stop().catch(() => undefined);
        if (version !== this.version) return this.actual;
        if (permisoNavegador() === 'denied') return this.actual = 'bloqueado';
        const fallo = errorToken ?? error;
        if (fallo instanceof PushError && fallo.estado === 503 && fallo.codigo === 'push_no_configurado') return this.actual = 'pendiente_servidor';
        if (!faseSdk || errorToken !== null || (fallo instanceof PushError && fallo.codigo === 'sesion_reemplazada')) return this.actual = 'error';
        if (intento === 2) return this.actual = 'error';
        try { await this.esperar(2000 * (intento + 1)); }
        catch { return this.actual = 'error'; }
      }
    }
    return this.actual = 'error';
  }

  async desactivar(): Promise<EstadoPush> {
    if (this.actual === 'no_configurado' || this.actual === 'no_disponible') return this.actual;
    ++this.version;
    const cliente = this.cliente;
    if (!cliente) return this.actual = permisoNavegador() === 'denied' ? 'bloqueado' : 'inactivo';
    try {
      await cliente.stop();
      this.cliente = null;
      return this.actual = permisoNavegador() === 'denied' ? 'bloqueado' : 'inactivo';
    } catch { return this.actual = 'error'; }
  }
}

export class ProveedorPushAndroid implements ProveedorPush {
  private plugin: PluginPushAndroid | null = null;
  private escuchas: ManejadorPushAndroid[] = [];
  private registrado = false;
  private tokenFcm: string | null = null;
  private dispositivoId: string | null = null;
  private idsAnteriores: string[] = [];
  private operacion: Promise<void> = Promise.resolve();
  private version = 0;
  private actual: EstadoPush;

  constructor(
    private readonly instanceId: string,
    plataformaAndroid: () => boolean,
    private readonly cargarPlugin: () => Promise<PluginPushAndroid>,
    private readonly http: ClienteHttpPush,
    private readonly alCambiarEstado: (estado: EstadoPush) => void = () => undefined,
  ) {
    this.actual = !instanceId.trim() ? 'no_configurado' : plataformaAndroid() ? 'inactivo' : 'no_disponible';
  }

  estado(): EstadoPush { return this.actual; }

  private cerrado(): boolean { return this.actual === 'no_configurado' || this.actual === 'no_disponible'; }

  private async cargar(): Promise<PluginPushAndroid> {
    this.plugin ??= await this.cargarPlugin();
    return this.plugin;
  }

  async iniciar(): Promise<EstadoPush> {
    if (this.cerrado() || this.actual === 'activando' || this.registrado) return this.actual;
    try {
      const permiso = (await (await this.cargar()).checkPermissions()).receive;
      return this.actual = permiso === 'denied' ? 'bloqueado' : 'inactivo';
    } catch { return this.actual = 'inactivo'; }
  }

  async activar(obtenerToken: () => Promise<string>): Promise<EstadoPush> {
    if (this.cerrado() || this.actual === 'activando' || this.actual === 'activo') return this.actual;
    this.actual = 'activando';
    const version = ++this.version;
    try {
      const plugin = await this.cargar();
      let permiso = (await plugin.checkPermissions()).receive;
      if (permiso === 'prompt' || permiso === 'prompt-with-rationale') permiso = (await plugin.requestPermissions()).receive;
      if (permiso !== 'granted') return this.actual = permiso === 'denied' ? 'bloqueado' : 'inactivo';
      const token = await this.esperarRegistro(plugin, obtenerToken, version);
      if (version !== this.version) return this.actual;
      this.registrado = true;
      this.tokenFcm = token;
      this.operacion = this.asociar(token, obtenerToken, version);
      await this.operacion;
      return this.actual = 'activo';
    } catch (error) {
      await this.quitarEscuchas();
      if (version !== this.version) return this.actual;
      if (error instanceof PushError && error.estado === 503 && error.codigo === 'push_no_configurado') return this.actual = 'pendiente_servidor';
      return this.actual = 'error';
    }
  }

  async desactivar(): Promise<EstadoPush> {
    if (this.cerrado()) return this.actual;
    ++this.version;
    const plugin = this.plugin;
    if (!plugin) return this.actual = this.actual === 'bloqueado' ? 'bloqueado' : 'inactivo';
    await this.quitarEscuchas();
    await this.operacion.catch(() => undefined);
    let fallo = false;
    try {
      for (const id of [...this.idsAnteriores]) {
        await this.peticion(`/devices/fcm/${encodeURIComponent(id)}`, { method: 'DELETE' });
        this.idsAnteriores = this.idsAnteriores.filter((anterior) => anterior !== id);
      }
      if (this.dispositivoId || this.tokenFcm) {
        const id = this.dispositivoId ?? await this.registrarDispositivo(this.tokenFcm!);
        await this.peticion(`/devices/fcm/${encodeURIComponent(id)}`, { method: 'DELETE' });
        this.dispositivoId = null;
        this.tokenFcm = null;
      }
    } catch { fallo = true; }
    if (this.registrado) {
      try { await plugin.unregister(); this.registrado = false; }
      catch { fallo = true; }
    }
    if (fallo) return this.actual = 'error';
    try { return this.actual = (await plugin.checkPermissions()).receive === 'denied' ? 'bloqueado' : 'inactivo'; }
    catch { return this.actual = 'inactivo'; }
  }

  private async peticion(ruta: string, opciones: { method: 'POST' | 'PUT' | 'DELETE'; headers?: Record<string, string>; data?: unknown }): Promise<{ status: number; data: unknown }> {
    const id = encodeURIComponent(this.instanceId.trim());
    const respuesta = await this.http.request({
      url: `https://${id}.pushnotifications.pusher.com/device_api/v1/instances/${id}${ruta}`,
      ...opciones, headers: opciones.headers ?? {}, connectTimeout: 10000, readTimeout: 10000,
    });
    if (respuesta.status < 200 || respuesta.status >= 300 || (opciones.method !== 'DELETE' && respuesta.status !== 200)) {
      throw new PushError(respuesta.status, 'beams_error');
    }
    return respuesta;
  }

  private async registrarDispositivo(token: string): Promise<string> {
    const respuesta = await this.peticion('/devices/fcm', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      data: { token, metadata: { sdkVersion: 'capacitor-1' } },
    });
    const datos: unknown = respuesta.data;
    if (!datos || typeof datos !== 'object' || !('id' in datos) || typeof datos.id !== 'string' || !datos.id) {
      throw new PushError(502, 'respuesta_invalida');
    }
    return datos.id;
  }

  private async asociar(token: string, obtenerToken: () => Promise<string>, version: number): Promise<void> {
    if (version !== this.version) return;
    const id = await this.registrarDispositivo(token);
    const anterior = this.dispositivoId;
    if (anterior && anterior !== id && !this.idsAnteriores.includes(anterior)) this.idsAnteriores.push(anterior);
    this.dispositivoId = id;
    if (version !== this.version) return;
    const beamsToken = await obtenerToken();
    usuarioDeToken(beamsToken);
    if (version !== this.version) return;
    await this.peticion(`/devices/fcm/${encodeURIComponent(id)}/user`, {
      method: 'PUT', headers: { Authorization: `Bearer ${beamsToken}` },
    });
    for (const previo of [...this.idsAnteriores]) {
      await this.peticion(`/devices/fcm/${encodeURIComponent(previo)}`, { method: 'DELETE' });
      this.idsAnteriores = this.idsAnteriores.filter((anterior) => anterior !== previo);
    }
    if (version === this.version) { this.actual = 'activo'; this.alCambiarEstado(this.actual); }
  }

  private esperarRegistro(plugin: PluginPushAndroid, obtenerToken: () => Promise<string>, version: number): Promise<string> {
    return new Promise<string>((resolver, rechazar) => {
      let temporizador: ReturnType<typeof setTimeout> | null = null;
      let terminado = false;
      const terminar = (token?: string, error?: unknown) => {
        if (terminado) return;
        terminado = true;
        if (temporizador) clearTimeout(temporizador);
        if (error === undefined && token) resolver(token); else rechazar(error ?? new PushError(503, 'registro_fallido'));
      };
      void (async () => {
        try {
          this.escuchas.push(await plugin.addListener('registration', (dato) => {
            const token = dato && typeof dato === 'object' && 'value' in dato && typeof dato.value === 'string' ? dato.value : '';
            if (!token) { terminar(undefined, new PushError(503, 'registro_fallido')); return; }
            if (!terminado) { terminar(token); return; }
            if (version !== this.version || token === this.tokenFcm) return;
            this.tokenFcm = token;
            this.operacion = this.operacion.catch(() => undefined).then(async () => {
              if (version !== this.version) return;
              if ((await plugin.checkPermissions()).receive !== 'granted') {
                void this.desactivar().then((estado) => this.alCambiarEstado(estado));
                return;
              }
              await this.asociar(token, obtenerToken, version);
            }).catch((error: unknown) => {
              if (version === this.version) {
                this.actual = error instanceof PushError && error.estado === 503 && error.codigo === 'push_no_configurado' ? 'pendiente_servidor' : 'error';
                this.alCambiarEstado(this.actual);
              }
            });
          }));
          this.escuchas.push(await plugin.addListener('registrationError', () => {
            if (!terminado) terminar(undefined, new PushError(503, 'registro_fallido'));
            else if (version === this.version) { this.actual = 'error'; this.alCambiarEstado(this.actual); }
          }));
          temporizador = setTimeout(() => terminar(undefined, new PushError(503, 'registro_expirado')), 15000);
          await plugin.register();
        } catch (error) { terminar(undefined, error ?? new PushError(503, 'registro_fallido')); }
      })();
    });
  }

  private async quitarEscuchas(): Promise<void> {
    const escuchas = this.escuchas;
    this.escuchas = [];
    await Promise.all(escuchas.map((escucha) => escucha.remove().catch(() => undefined)));
  }
}

@Injectable({ providedIn: 'root' })
export class PushBeamsService {
  private readonly sesion = inject(SesionService);
  private readonly instanceId = inject(PUSH_BEAMS_INSTANCE_ID);
  private readonly proveedor: ProveedorPush | null = this.instanceId.trim()
    ? (inject(PUSH_BEAMS_NATIVO)
      ? new ProveedorPushAndroid(this.instanceId, inject(PUSH_ANDROID_PLATAFORMA), inject(PUSH_ANDROID_PLUGIN), inject(PUSH_ANDROID_HTTP), (estado) => this.estadoInterno.set(estado))
      : new ProveedorPushWeb(this.instanceId, inject(PUSH_BEAMS_SDK), inject(PUSH_BEAMS_COMPATIBLE), inject(PUSH_BEAMS_ESPERAR)))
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
    if (!this.sesion.credencialVigente(credencial)) throw new PushError(0, 'sesion_reemplazada');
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
