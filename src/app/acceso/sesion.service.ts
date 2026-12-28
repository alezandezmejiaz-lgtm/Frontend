import { inject, Injectable, signal } from '@angular/core';
import { apiUrl } from '../demo/api-base';
import { EstadoCompra } from '../demo/compra-estado';
import { CarritoService } from '../demo/carrito.service';

export class AccesoError extends Error {
  constructor(readonly estado: number, readonly codigo: string, readonly reintentarEnSegundos: number | null = null) {
    super(codigo);
  }
}

/** Dos inicios pueden recibir el mismo JWT; la generación distingue sus solicitudes. */
export interface CredencialSesion { readonly token: string; readonly generacion: number; }

export interface PerfilCuenta {
  readonly rol: 'Usuario';
  readonly id_usuario: string | number;
  readonly nombre_completo: string;
  readonly telefono: string | null;
  readonly correo: string;
}

export type PerfilActualizado = Omit<PerfilCuenta, 'correo'>;

@Injectable({ providedIn: 'root' })
export class SesionService {
  private token: string | null = null;
  private generacion = 0;
  private readonly compra = inject(EstadoCompra);
  private readonly carrito = inject(CarritoService);
  private titularVerificado: string | null = null;
  private avisoCambioContrasena = false;
  private readonly perfilEnSesion = signal<PerfilCuenta | null>(null);
  readonly cuentaActual = this.perfilEnSesion.asReadonly();

  get tieneSesion(): boolean {
    return this.token !== null;
  }

  /** La credencial permanece en memoria; las operaciones protegidas comprueban el rol en Backend. */
  get credencial(): string | null {
    return this.token;
  }

  capturarCredencial(): CredencialSesion | null {
    return this.token ? { token: this.token, generacion: this.generacion } : null;
  }

  credencialVigente(credencial: CredencialSesion): boolean {
    return this.token === credencial.token && this.generacion === credencial.generacion;
  }

  invalidarSiVigente(credencial: CredencialSesion): boolean {
    if (!this.credencialVigente(credencial)) return false;
    this.invalidar();
    return true;
  }

  /** Identificador local para aislar el estado por cuenta; NO sustituye la verificación del servidor. */
  get sujeto(): string | null {
    if (!this.token) return null;
    try {
      const carga = this.token.split('.')[1];
      const datos = JSON.parse(atob(carga.replace(/-/g, '+').replace(/_/g, '/'))) as { sub?: unknown };
      return typeof datos.sub === 'string' && /^[1-9][0-9]{0,18}$/.test(datos.sub) ? datos.sub : null;
    } catch {
      return null;
    }
  }

  invalidar(): void {
    // Único punto de salida forzada: perfil/guard y cualquier 401 de pedidos pasan por aquí.
    // La identidad procede del último perfil verificado, nunca del JWT ya descartado.
    this.carrito.limpiar(this.titularVerificado ?? this.sujeto);
    try {
      if (this.titularVerificado) this.compra.reducirEnMemoria(this.titularVerificado);
    } finally {
      this.token = null;
      this.generacion++;
      this.perfilEnSesion.set(null);
    }
  }

  private async solicitud(ruta: string, opciones: RequestInit = {}): Promise<Response> {
    let respuesta: Response;
    try {
      respuesta = await fetch(apiUrl(`/usuarios/${ruta}`), { ...opciones, signal: AbortSignal.timeout(8000) });
    } catch {
      throw new AccesoError(0, 'sin_conexion');
    }
    if (!respuesta.ok) {
      const cuerpo = await respuesta.json().catch(() => ({})) as { error?: string };
      const reintento = respuesta.status === 429 ? respuesta.headers.get('Retry-After') : null;
      const segundos = reintento && /^\d+$/.test(reintento) ? Number(reintento) :
        reintento ? Math.ceil((Date.parse(reintento) - Date.now()) / 1000) : NaN;
      throw new AccesoError(respuesta.status, cuerpo?.error ?? 'error',
        Number.isSafeInteger(segundos) && segundos > 0 ? segundos : null);
    }
    return respuesta;
  }

  async registrar(datos: {
    nombre_completo: string;
    correo: string;
    telefono: string;
    contrasena: string;
    fecha_nacimiento: string;
    acepta_terminos: true;
  }): Promise<void> {
    await this.solicitud('registro', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(datos),
    });
  }

  async restablecer(datos: { correo: string; codigo: string; contrasena_nueva: string }): Promise<void> {
    const respuesta = await this.solicitud('restablecimiento', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(datos),
    });
    const cuerpo = await respuesta.json().catch(() => null) as { restablecido?: unknown } | null;
    if (cuerpo?.restablecido !== true) throw new AccesoError(503, 'respuesta_invalida');
  }

  async solicitarRecuperacion(correo: string): Promise<void> {
    const respuesta = await this.solicitud('recuperacion/solicitud', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ correo }),
    });
    const cuerpo = await respuesta.json().catch(() => null) as { solicitud?: unknown } | null;
    if (respuesta.status !== 202 || cuerpo?.solicitud !== 'aceptada') throw new AccesoError(503, 'respuesta_invalida');
  }

  private async datosDeCuenta<T>(ruta: string, opciones: RequestInit = {}): Promise<T> {
    const credencial = this.capturarCredencial();
    if (!credencial) throw new AccesoError(401, 'sesion_no_valida');
    try {
      const respuesta = await this.solicitud(ruta, {
        ...opciones,
        headers: { ...opciones.headers as Record<string, string> | undefined, Authorization: `Bearer ${credencial.token}` },
      });
      const cuerpo = await respuesta.json().catch(() => null) as T | null;
      if (!this.credencialVigente(credencial)) throw new AccesoError(401, 'sesion_reemplazada');
      if (!cuerpo || typeof cuerpo !== 'object') throw new AccesoError(503, 'respuesta_invalida');
      return cuerpo;
    } catch (error) {
      if (error instanceof AccesoError && error.estado === 401) {
        if (!this.credencialVigente(credencial)) throw new AccesoError(401, 'sesion_reemplazada');
        if (error.codigo !== 'sesion_reemplazada') this.invalidarSiVigente(credencial);
      }
      throw error;
    }
  }

  async consultarCuenta(): Promise<PerfilCuenta> {
    const perfil = await this.datosDeCuenta<PerfilCuenta>('perfil');
    if (perfil.rol !== 'Usuario' || typeof perfil.nombre_completo !== 'string' ||
        typeof perfil.correo !== 'string' ||
        (typeof perfil.id_usuario !== 'string' && !Number.isSafeInteger(perfil.id_usuario)) ||
        (perfil.telefono !== null && typeof perfil.telefono !== 'string')) throw new AccesoError(503, 'respuesta_invalida');
    this.perfilEnSesion.set(perfil);
    return perfil;
  }

  async actualizarCuenta(datos: { nombre_completo?: string; telefono?: string }): Promise<PerfilActualizado> {
    const perfil = await this.datosDeCuenta<PerfilActualizado>('perfil', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(datos),
    });
    if (perfil.rol !== 'Usuario' || typeof perfil.nombre_completo !== 'string' ||
        (typeof perfil.id_usuario !== 'string' && !Number.isSafeInteger(perfil.id_usuario)) ||
        (perfil.telefono !== null && typeof perfil.telefono !== 'string')) throw new AccesoError(503, 'respuesta_invalida');
    this.perfilEnSesion.update((actual) => actual ? { ...actual, ...perfil } : null);
    return perfil;
  }

  async solicitarCambioCorreo(datos: { correo_nuevo: string; contrasena: string }): Promise<{ solicitud: string; expira_en_segundos: number }> {
    const cuerpo = await this.datosDeCuenta<{ solicitud?: unknown; expira_en_segundos?: unknown }>('perfil/correo/solicitud', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(datos),
    });
    if (typeof cuerpo.solicitud !== 'string' || !cuerpo.solicitud ||
        typeof cuerpo.expira_en_segundos !== 'number' || !Number.isSafeInteger(cuerpo.expira_en_segundos) ||
        cuerpo.expira_en_segundos <= 0) throw new AccesoError(503, 'respuesta_invalida');
    return { solicitud: cuerpo.solicitud, expira_en_segundos: cuerpo.expira_en_segundos };
  }

  async verificarCambioCorreo(datos: { solicitud: string; codigo: string }): Promise<string> {
    const cuerpo = await this.datosDeCuenta<{ correo?: unknown }>('perfil/correo/verificacion', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(datos),
    });
    if (typeof cuerpo.correo !== 'string' || !cuerpo.correo) throw new AccesoError(503, 'respuesta_invalida');
    this.perfilEnSesion.update((actual) => actual ? { ...actual, correo: cuerpo.correo as string } : null);
    return cuerpo.correo;
  }

  async cambiarContrasena(datos: { contrasena_actual: string; contrasena_nueva: string }): Promise<void> {
    const cuerpo = await this.datosDeCuenta<{ actualizada?: unknown }>('contrasena', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(datos),
    });
    if (cuerpo.actualizada !== true) throw new AccesoError(503, 'respuesta_invalida');
    await this.cerrar();
  }

  avisarCambioContrasena(): void {
    this.avisoCambioContrasena = true;
  }

  tomarAvisoCambioContrasena(): boolean {
    const pendiente = this.avisoCambioContrasena;
    this.avisoCambioContrasena = false;
    return pendiente;
  }

  async iniciar(correo: string, contrasena: string): Promise<void> {
    const respuesta = await this.solicitud('sesion', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ correo, contrasena }),
    });
    const cuerpo = await respuesta.json() as { token?: string };
    if (!cuerpo?.token || typeof cuerpo.token !== 'string') throw new AccesoError(503, 'respuesta_invalida');
    if (this.token) this.invalidar();
    this.token = cuerpo.token;
    this.generacion++;
  }

  async perfilUsuario(): Promise<boolean> {
    const credencial = this.capturarCredencial();
    if (!credencial) return false;
    try {
      const respuesta = await this.solicitud('perfil', { headers: { Authorization: `Bearer ${credencial.token}` } });
      const perfil = await respuesta.json() as { rol?: string };
      // Un perfil tardío no puede verificar ni cambiar el titular de otra sesión.
      if (!this.credencialVigente(credencial)) return false;
      const sujeto = this.sujeto;
      if (perfil?.rol === 'Usuario' && sujeto) {
        // Backend verifica el rol antes de vincular la memoria a esta cuenta.
        this.compra.vincular(sujeto);
        this.titularVerificado = sujeto;
        return true;
      }
    } catch {
      // Una sesión no verificada nunca habilita la tienda.
    }
    this.invalidarSiVigente(credencial);
    return false;
  }

  async cerrar(): Promise<void> {
    const token = this.token;
    const titular = this.titularVerificado;
    try {
      this.invalidar();
    } finally {
      // Un cierre voluntario no conserva ni siquiera el token reducido en memoria.
      if (titular) this.compra.eliminar(titular);
      this.titularVerificado = null;
    }
    if (token) {
      try {
        await this.solicitud('sesion', { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
      } catch {
        // El cierre local se mantiene incluso si el servidor no responde.
      }
    }
  }
}
