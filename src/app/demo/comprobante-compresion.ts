export const UMBRAL_COMPRESION_BYTES = 1.5 * 1024 * 1024;
export const LADO_MAXIMO_PX = 2000;
export const CALIDAD_JPEG = 0.85;
export const TIPOS_COMPRIMIBLES: readonly string[] = ['image/jpeg', 'image/png'];

export interface SolicitudCompresion { id: number; archivo: Blob; nombre: string; tipo: string; }

export type RespuestaCompresion =
  | { id: number; estado: 'sin_soporte' }
  | { id: number; estado: 'sin_cambios' }
  | { id: number; estado: 'comprimido'; blob: Blob }
  | { id: number; estado: 'error' };

export interface MapaDeBitsComprobante { width: number; height: number; close?: () => void; }
export interface LienzoComprobante {
  dibujar(mapa: MapaDeBitsComprobante, ancho: number, alto: number): void;
  aBlob(tipo: string, calidad: number): Promise<Blob | null>;
}
export interface CapacidadesImagen {
  crearMapa(archivo: Blob): Promise<MapaDeBitsComprobante>;
  crearLienzo(ancho: number, alto: number): LienzoComprobante | null;
}

export function nombreJpeg(nombre: string): string {
  const limpio = nombre.trim() || 'comprobante';
  const punto = limpio.lastIndexOf('.');
  const base = punto > 0 ? limpio.slice(0, punto) : limpio;
  return `${base}.jpg`;
}

export function capacidadesGlobales(entorno: unknown = globalThis): CapacidadesImagen | null {
  const g = entorno as {
    createImageBitmap?: (archivo: Blob) => Promise<MapaDeBitsComprobante>;
    OffscreenCanvas?: new (ancho: number, alto: number) => {
      getContext(tipo: '2d'): { fillStyle: string; fillRect(x: number, y: number, ancho: number, alto: number): void; drawImage(mapa: unknown, x: number, y: number, ancho: number, alto: number): void } | null;
      convertToBlob(opciones: { type: string; quality: number }): Promise<Blob>;
    };
    document?: { createElement(etiqueta: 'canvas'): HTMLCanvasElement };
  };
  if (typeof g.createImageBitmap !== 'function') return null;
  const crearMapa = g.createImageBitmap.bind(entorno);
  if (typeof g.OffscreenCanvas === 'function') {
    const Lienzo = g.OffscreenCanvas;
    return {
      crearMapa: (archivo) => crearMapa(archivo),
      crearLienzo: (ancho, alto) => {
        const lienzo = new Lienzo(ancho, alto);
        const contexto = lienzo.getContext('2d');
        if (!contexto) return null;
        return {
          dibujar: (mapa, w, h) => { contexto.fillStyle = '#ffffff'; contexto.fillRect(0, 0, w, h); contexto.drawImage(mapa, 0, 0, w, h); },
          aBlob: (tipo, calidad) => lienzo.convertToBlob({ type: tipo, quality: calidad }),
        };
      },
    };
  }
  if (g.document && typeof g.document.createElement === 'function') {
    const documento = g.document;
    return {
      crearMapa: (archivo) => crearMapa(archivo),
      crearLienzo: (ancho, alto) => {
        const lienzo = documento.createElement('canvas');
        lienzo.width = ancho;
        lienzo.height = alto;
        const contexto = lienzo.getContext('2d');
        if (!contexto) return null;
        return {
          dibujar: (mapa, w, h) => { contexto.fillStyle = '#ffffff'; contexto.fillRect(0, 0, w, h); contexto.drawImage(mapa as unknown as CanvasImageSource, 0, 0, w, h); },
          aBlob: (tipo, calidad) => new Promise<Blob | null>((resolver) => lienzo.toBlob(resolver, tipo, calidad)),
        };
      },
    };
  }
  return null;
}

export async function comprimirImagen(solicitud: SolicitudCompresion, capacidades: CapacidadesImagen | null): Promise<RespuestaCompresion> {
  const { id, archivo, tipo } = solicitud;
  if (!TIPOS_COMPRIMIBLES.includes(tipo)) return { id, estado: 'sin_cambios' };
  if (!capacidades) return { id, estado: 'sin_soporte' };
  let mapa: MapaDeBitsComprobante | null = null;
  try {
    mapa = await capacidades.crearMapa(archivo);
    const lado = Math.max(mapa.width, mapa.height);
    if (!Number.isFinite(lado) || lado < 1) return { id, estado: 'error' };
    if (archivo.size <= UMBRAL_COMPRESION_BYTES && lado <= LADO_MAXIMO_PX) return { id, estado: 'sin_cambios' };
    const escala = lado > LADO_MAXIMO_PX ? LADO_MAXIMO_PX / lado : 1;
    const ancho = Math.max(1, Math.round(mapa.width * escala));
    const alto = Math.max(1, Math.round(mapa.height * escala));
    const lienzo = capacidades.crearLienzo(ancho, alto);
    if (!lienzo) return { id, estado: 'sin_soporte' };
    lienzo.dibujar(mapa, ancho, alto);
    const blob = await lienzo.aBlob('image/jpeg', CALIDAD_JPEG);
    if (!blob || blob.type !== 'image/jpeg' || blob.size < 1 || blob.size >= archivo.size) return { id, estado: 'sin_cambios' };
    return { id, estado: 'comprimido', blob };
  } catch {
    return { id, estado: 'error' };
  } finally {
    mapa?.close?.();
  }
}
