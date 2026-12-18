import { Capacitor } from '@capacitor/core';
import { environment } from '../../environments/environment';

/** Web usa /api detrás de su proxy; el paquete Android exige una URL HTTPS explícita. */
export function resolverBaseApi(baseConfigurada: string, nativa: boolean): string {
  const configurada = baseConfigurada.replace(/\/$/, '');
  if (configurada === '/api') {
    if (nativa) throw new Error('URL HTTPS del Backend no configurada para Android.');
    return configurada;
  }
  if (!/^https:\/\//i.test(configurada)) throw new Error('La URL del Backend debe ser HTTPS.');
  const url = new URL(configurada);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !url.pathname.endsWith('/api')) {
    throw new Error('La base de la API no es válida.');
  }
  return configurada;
}

function base(): string {
  return resolverBaseApi(environment.apiBaseUrl, Capacitor.isNativePlatform());
}

export function apiUrl(ruta: string): string {
  if (!ruta.startsWith('/') || ruta.startsWith('//')) throw new Error('Ruta de API no válida.');
  return `${base()}${ruta}`;
}

export function imagenBackendUrl(ruta: string): string {
  // El Backend entrega la ruta relativa «imagenes/<archivo>» (sin barra inicial); se admiten ambas formas y se normaliza antes de validar.
  const normal = ruta.startsWith('/') ? ruta : `/${ruta}`;
  // El nombre debe empezar por letra o cifra y no puede ser «.» ni «..» (el navegador los normalizaría fuera de /imagenes).
  if (!/^\/imagenes\/[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(normal) || normal.includes('..')) throw new Error('Imagen de Backend no válida.');
  return `${base().slice(0, -4)}${normal}`;
}
