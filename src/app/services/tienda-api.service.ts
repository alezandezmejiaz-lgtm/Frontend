import { Injectable } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { environment } from '../../environments/environment';

export interface Usuario {
  id: number;
  nombreCompleto: string;
  correo: string;
  telefono: string;
  rol: 'Usuario' | 'Administrador';
}

export interface Categoria {
  id: number;
  nombre: string;
  descripcion: string | null;
  imagenUrl: string | null;
}

export interface Producto {
  id: number;
  nombre: string;
  descripcion: string | null;
  marca: string | null;
  presentacion: string | null;
  precio: string;
  imagenUrl: string | null;
  categoria: { id: number; nombre: string };
  disponible: boolean;
}

export interface PaginaProductos {
  datos: Producto[];
  paginacion: { pagina: number; limite: number; total: number };
}

export interface Registro {
  nombreCompleto: string;
  correo: string;
  telefono: string;
  password: string;
  fechaNacimiento: string;
  aceptaTerminos: true;
}

interface ApiErrorBody {
  error?: { codigo?: string; mensaje?: string; detalles?: { campo: string; mensaje: string }[] };
}

export class TiendaApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly codigo?: string,
  ) {
    super(message);
  }
}

@Injectable({ providedIn: 'root' })
export class TiendaApiService {
  // La memoria evita persistir JWT en localStorage o en almacenamiento Android sin cifrar.
  private token: string | null = null;
  private readonly base = environment.apiBaseUrl.replace(/\/$/, '');

  get autenticado(): boolean {
    return this.token !== null;
  }

  async registrar(datos: Registro): Promise<void> {
    await this.request('/auth/registro', { method: 'POST', body: JSON.stringify(datos) });
  }

  async iniciarSesion(correo: string, password: string): Promise<Usuario> {
    const resultado = await this.request<{
      token: string;
      usuario: Usuario;
    }>('/auth/login', { method: 'POST', body: JSON.stringify({ correo, password }) });
    if (!resultado?.token || resultado.usuario?.rol !== 'Usuario') {
      throw new Error('Esta aplicación solo permite acceder a cuentas de Usuario.');
    }
    this.token = resultado.token;
    try {
      const verificacion = await this.request<{ usuario: Usuario }>('/auth/yo');
      if (verificacion.usuario?.rol !== 'Usuario') {
        throw new Error('La cuenta no tiene acceso a esta aplicación.');
      }
      return verificacion.usuario;
    } catch (error) {
      this.token = null;
      throw error;
    }
  }

  async cerrarSesion(): Promise<void> {
    if (!this.token) return;
    try {
      await this.request('/auth/logout', { method: 'POST' });
      this.token = null;
    } catch (error) {
      // El contrato admite 401 cuando el token ya está revocado; otros errores no
      // demuestran la revocación y no deben indicar que el servidor cerró la sesión.
      if (error instanceof TiendaApiError && error.status === 401) {
        this.token = null;
        return;
      }
      throw error;
    }
  }

  categorias(): Promise<{ datos: Categoria[] }> {
    return this.request('/catalogo/categorias');
  }

  productos(params: {
    busqueda?: string;
    categoria?: number;
    pagina: number;
  }): Promise<PaginaProductos> {
    const query = new URLSearchParams({ pagina: String(params.pagina), limite: '20' });
    if (params.busqueda) query.set('busqueda', params.busqueda);
    if (params.categoria) query.set('categoria', String(params.categoria));
    return this.request(`/catalogo/productos?${query.toString()}`);
  }

  producto(id: number): Promise<{ producto: Producto }> {
    return this.request(`/catalogo/productos/${encodeURIComponent(String(id))}`);
  }

  private async request<T = void>(path: string, options: RequestInit = {}): Promise<T> {
    // Una ruta relativa funciona en web detrás del proxy; en Capacitor apuntaría a
    // capacitor://localhost, NO al Backend. Fallar explícitamente hasta configurar HTTPS.
    if (Capacitor.isNativePlatform() && !/^https:\/\//i.test(this.base)) {
      throw new Error('La URL HTTPS del Backend para Android aún no está configurada.');
    }
    const headers = new Headers(options.headers);
    headers.set('Accept', 'application/json');
    if (options.body) headers.set('Content-Type', 'application/json');
    if (this.token) headers.set('Authorization', `Bearer ${this.token}`);
    let response: Response;
    try {
      response = await fetch(`${this.base}${path}`, {
        ...options,
        headers,
        cache: 'no-store',
      });
    } catch {
      throw new Error('No se pudo conectar con el servidor. Comprueba tu conexión y vuelve a intentar.');
    }
    if (!response.ok) {
      const body = (await response.json().catch(() => ({}))) as ApiErrorBody;
      throw new TiendaApiError(
        body.error?.mensaje || `No se pudo completar la solicitud (${response.status}).`,
        response.status,
        body.error?.codigo,
      );
    }
    return (response.status === 204 ? undefined : await response.json()) as T;
  }
}
