import { inject, Injectable } from '@angular/core';
import { apiUrl } from '../demo/api-base';
import { EstadoCompra } from '../demo/compra-estado';

export class AccesoError extends Error {
  constructor(readonly estado: number, readonly codigo: string) {
    super(codigo);
  }
}

/** Dos inicios pueden recibir el mismo JWT; la generación distingue sus solicitudes. */
export interface CredencialSesion { readonly token: string; readonly generacion: number; }

@Injectable({ providedIn: 'root' })
export class SesionService {
  private token: string | null = null;
  private generacion = 0;
  private readonly compra = inject(EstadoCompra);
  private titularVerificado: string | null = null;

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
    try {
      if (this.titularVerificado) this.compra.reducirEnMemoria(this.titularVerificado);
    } finally {
      this.token = null;
      this.generacion++;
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
      throw new AccesoError(respuesta.status, cuerpo?.error ?? 'error');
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

  async restablecer(datos: { correo: string; codigo: string; contrasena_nueva: string }): Promise<void> {
    const respuesta = await this.solicitud('restablecimiento', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(datos),
    });
    const cuerpo = await respuesta.json().catch(() => null) as { restablecido?: unknown } | null;
    if (cuerpo?.restablecido !== true) throw new AccesoError(503, 'respuesta_invalida');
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
