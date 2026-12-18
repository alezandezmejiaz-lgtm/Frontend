import { Capacitor } from '@capacitor/core';
import { environment } from '../../environments/environment';

/** Base única de la API: web usa /api y su proxy; Android exige HTTPS aprobado. */
function base(): string {
  const configurada = environment.apiBaseUrl.replace(/\/$/, '');
  if (configurada === '/api') {
    if (Capacitor.isNativePlatform()) throw new Error('URL HTTPS del Backend no configurada para Android.');
    return configurada;
  }
  if (!/^https:\/\//i.test(configurada)) throw new Error('La URL del Backend debe ser HTTPS.');
  const url = new URL(configurada);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || !url.pathname.endsWith('/api')) {
    throw new Error('La base de la API no es válida.');
  }
  return configurada;
}

export function apiUrl(ruta: string): string {
  if (!ruta.startsWith('/') || ruta.startsWith('//')) throw new Error('Ruta de API no válida.');
  return `${base()}${ruta}`;
}

export function imagenBackendUrl(ruta: string): string {
  if (!/^\/imagenes\/[a-zA-Z0-9._-]+$/.test(ruta)) throw new Error('Imagen de Backend no válida.');
  return `${base().slice(0, -4)}${ruta}`;
}
