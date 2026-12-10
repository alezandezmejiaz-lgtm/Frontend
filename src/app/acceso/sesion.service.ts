import { Injectable } from '@angular/core';

const BASE = 'http://localhost:3000/api/usuarios/';

export class AccesoError extends Error {
  constructor(readonly estado: number, readonly codigo: string) {
    super(codigo);
  }
}

@Injectable({ providedIn: 'root' })
export class SesionService {
  private token: string | null = null;

  get tieneSesion(): boolean {
    return this.token !== null;
  }

  private async solicitud(ruta: string, opciones: RequestInit = {}): Promise<Response> {
    let respuesta: Response;
    try {
      respuesta = await fetch(BASE + ruta, { ...opciones, signal: AbortSignal.timeout(8000) });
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
    this.token = cuerpo.token;
  }

  async perfilUsuario(): Promise<boolean> {
    if (!this.token) return false;
    try {
      const respuesta = await this.solicitud('perfil', { headers: { Authorization: `Bearer ${this.token}` } });
      const perfil = await respuesta.json() as { rol?: string };
      if (perfil?.rol === 'Usuario') return true;
    } catch {
      // Una sesión no verificada nunca habilita la tienda.
    }
    this.token = null;
    return false;
  }

  async cerrar(): Promise<void> {
    const token = this.token;
    this.token = null;
    if (token) {
      try {
        await this.solicitud('sesion', { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
      } catch {
        // El cierre local se mantiene incluso si el servidor no responde.
      }
    }
  }
}
