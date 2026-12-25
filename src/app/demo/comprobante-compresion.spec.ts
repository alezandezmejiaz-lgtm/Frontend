import { TestBed } from '@angular/core/testing';
import {
  CALIDAD_JPEG, LADO_MAXIMO_PX, UMBRAL_COMPRESION_BYTES, capacidadesGlobales, comprimirImagen, nombreJpeg,
  type CapacidadesImagen, type LienzoComprobante, type SolicitudCompresion,
} from './comprobante-compresion';
import {
  COMPROBANTE_CAPACIDADES, COMPROBANTE_TIEMPO_MAXIMO_MS, COMPROBANTE_WORKER, ComprobanteCompresionService,
} from './comprobante-compresion.service';

const archivoDe = (bytes: number, nombre = 'foto.png', tipo = 'image/png') => new File([new Uint8Array(bytes)], nombre, { type: tipo });
const solicitud = (archivo: File, id = 1): SolicitudCompresion => ({ id, archivo, nombre: archivo.name, tipo: archivo.type });

function capacidadesDoble(ancho: number, alto: number, resultado: Blob | null = new Blob([new Uint8Array(100)], { type: 'image/jpeg' })) {
  const cerrar = vi.fn();
  const lienzos: { ancho: number; alto: number; aBlob: ReturnType<typeof vi.fn>; dibujar: ReturnType<typeof vi.fn> }[] = [];
  const capacidades: CapacidadesImagen = {
    crearMapa: vi.fn(async () => ({ width: ancho, height: alto, close: cerrar })),
    crearLienzo: vi.fn((w: number, h: number): LienzoComprobante => {
      const lienzo = { ancho: w, alto: h, aBlob: vi.fn(async () => resultado), dibujar: vi.fn() };
      lienzos.push(lienzo);
      return lienzo;
    }),
  };
  return { capacidades, cerrar, lienzos };
}

describe('comprimirImagen · núcleo compartido por el Worker y el hilo principal', () => {
  it('constantes del contrato: 1,5 MB, 2000 px y JPEG con calidad 0,85', () => {
    expect(UMBRAL_COMPRESION_BYTES).toBe(1.5 * 1024 * 1024);
    expect(LADO_MAXIMO_PX).toBe(2000);
    expect(CALIDAD_JPEG).toBe(0.85);
  });

  it('un PDF u otro tipo se devuelve sin cambios y sin tocar la imagen', async () => {
    const doble = capacidadesDoble(100, 100);
    for (const tipo of ['application/pdf', 'text/plain', 'image/gif']) {
      expect(await comprimirImagen(solicitud(archivoDe(3 * 1024 * 1024, 'x', tipo)), doble.capacidades)).toEqual({ id: 1, estado: 'sin_cambios' });
    }
    expect(doble.capacidades.crearMapa).not.toHaveBeenCalled();
  });

  it('sin capacidades de imagen responde sin soporte', async () => {
    expect(await comprimirImagen(solicitud(archivoDe(10)), null)).toEqual({ id: 1, estado: 'sin_soporte' });
  });

  it('una imagen pequeña y de hasta 2000 px queda sin cambios', async () => {
    const doble = capacidadesDoble(2000, 1500);
    expect(await comprimirImagen(solicitud(archivoDe(UMBRAL_COMPRESION_BYTES)), doble.capacidades)).toEqual({ id: 1, estado: 'sin_cambios' });
    expect(doble.capacidades.crearLienzo).not.toHaveBeenCalled();
    expect(doble.cerrar).toHaveBeenCalledOnce();
  });

  it('más de 1,5 MB se recodifica en JPEG 0,85 conservando las proporciones cuando no supera 2000 px', async () => {
    const doble = capacidadesDoble(1600, 1200);
    const respuesta = await comprimirImagen(solicitud(archivoDe(UMBRAL_COMPRESION_BYTES + 1)), doble.capacidades);
    expect(respuesta.estado).toBe('comprimido');
    expect(doble.lienzos[0]).toMatchObject({ ancho: 1600, alto: 1200 });
    expect(doble.lienzos[0].aBlob).toHaveBeenCalledWith('image/jpeg', 0.85);
    expect(doble.lienzos[0].dibujar).toHaveBeenCalledOnce();
    expect(doble.cerrar).toHaveBeenCalledOnce();
  });

  it('un lado mayor de 2000 px se reduce a 2000 px aunque el archivo sea pequeño', async () => {
    const doble = capacidadesDoble(4000, 3000);
    const respuesta = await comprimirImagen(solicitud(archivoDe(200 * 1024)), doble.capacidades);
    expect(respuesta.estado).toBe('comprimido');
    expect(doble.lienzos[0]).toMatchObject({ ancho: 2000, alto: 1500 });
    const vertical = capacidadesDoble(1500, 2501);
    await comprimirImagen(solicitud(archivoDe(200 * 1024)), vertical.capacidades);
    expect(vertical.lienzos[0]).toMatchObject({ ancho: 1200, alto: 2000 });
  });

  it('conserva el original si el resultado no es menor, no es JPEG o no se obtuvo', async () => {
    const tamano = 2 * 1024 * 1024;
    const mayor = capacidadesDoble(1000, 1000, new Blob([new Uint8Array(tamano)], { type: 'image/jpeg' }));
    expect((await comprimirImagen(solicitud(archivoDe(tamano)), mayor.capacidades)).estado).toBe('sin_cambios');
    const otroTipo = capacidadesDoble(1000, 1000, new Blob([new Uint8Array(10)], { type: 'image/png' }));
    expect((await comprimirImagen(solicitud(archivoDe(tamano)), otroTipo.capacidades)).estado).toBe('sin_cambios');
    const nulo = capacidadesDoble(1000, 1000, null);
    expect((await comprimirImagen(solicitud(archivoDe(tamano)), nulo.capacidades)).estado).toBe('sin_cambios');
    const vacio = capacidadesDoble(1000, 1000, new Blob([], { type: 'image/jpeg' }));
    expect((await comprimirImagen(solicitud(archivoDe(tamano)), vacio.capacidades)).estado).toBe('sin_cambios');
  });

  it('un fallo al decodificar o dibujar responde error y sin lienzo responde sin soporte', async () => {
    const roto: CapacidadesImagen = { crearMapa: async () => { throw new Error('corrupta'); }, crearLienzo: () => null };
    expect((await comprimirImagen(solicitud(archivoDe(10)), roto)).estado).toBe('error');
    const invalido: CapacidadesImagen = { crearMapa: async () => ({ width: 0, height: 0 }), crearLienzo: () => null };
    expect((await comprimirImagen(solicitud(archivoDe(10)), invalido)).estado).toBe('error');
    const sinLienzo: CapacidadesImagen = { crearMapa: async () => ({ width: 3000, height: 3000 }), crearLienzo: () => null };
    expect((await comprimirImagen(solicitud(archivoDe(10)), sinLienzo)).estado).toBe('sin_soporte');
  });

  it('nombreJpeg cambia la extensión y conserva el nombre base', () => {
    expect(nombreJpeg('foto.png')).toBe('foto.jpg');
    expect(nombreJpeg('mi.comprobante.PNG')).toBe('mi.comprobante.jpg');
    expect(nombreJpeg('sin_extension')).toBe('sin_extension.jpg');
    expect(nombreJpeg('  ')).toBe('comprobante.jpg');
    expect(nombreJpeg('.oculto')).toBe('.oculto.jpg');
  });

  it('capacidadesGlobales: sin createImageBitmap no hay capacidades', () => {
    expect(capacidadesGlobales({})).toBeNull();
    expect(capacidadesGlobales({ createImageBitmap: async () => ({ width: 1, height: 1 }) })).toBeNull();
  });

  it('capacidadesGlobales con OffscreenCanvas rellena de blanco, dibuja y convierte a JPEG', async () => {
    const llamadas: string[] = [];
    const contexto = {
      fillStyle: '',
      fillRect: vi.fn(() => llamadas.push(`relleno:${contexto.fillStyle}`)),
      drawImage: vi.fn(() => llamadas.push('dibujo')),
    };
    const convertir = vi.fn(async () => new Blob(['x'], { type: 'image/jpeg' }));
    class OffscreenDoble {
      constructor(readonly ancho: number, readonly alto: number) {}
      getContext() { return contexto; }
      convertToBlob = convertir;
    }
    const capacidades = capacidadesGlobales({ createImageBitmap: async () => ({ width: 10, height: 10 }), OffscreenCanvas: OffscreenDoble });
    expect(capacidades).not.toBeNull();
    const lienzo = capacidades!.crearLienzo(40, 30)!;
    const mapa = await capacidades!.crearMapa(new Blob(['x']));
    lienzo.dibujar(mapa, 40, 30);
    expect(llamadas).toEqual(['relleno:#ffffff', 'dibujo']);
    expect(contexto.fillRect).toHaveBeenCalledWith(0, 0, 40, 30);
    await lienzo.aBlob('image/jpeg', 0.85);
    expect(convertir).toHaveBeenCalledWith({ type: 'image/jpeg', quality: 0.85 });
  });

  it('capacidadesGlobales sin OffscreenCanvas usa un canvas del documento cuando existe', async () => {
    const contexto = { fillStyle: '', fillRect: vi.fn(), drawImage: vi.fn() };
    const canvas = { width: 0, height: 0, getContext: () => contexto, toBlob: (resolver: (b: Blob | null) => void, tipo: string, calidad: number) => resolver(new Blob([`${tipo}:${calidad}`], { type: tipo })) };
    const capacidades = capacidadesGlobales({ createImageBitmap: async () => ({ width: 1, height: 1 }), document: { createElement: () => canvas } });
    const lienzo = capacidades!.crearLienzo(20, 10)!;
    expect(canvas).toMatchObject({ width: 20, height: 10 });
    const blob = await lienzo.aBlob('image/jpeg', 0.85);
    expect(blob?.type).toBe('image/jpeg');
    expect(capacidadesGlobales({ createImageBitmap: async () => ({ width: 1, height: 1 }) })).toBeNull();
  });
});

class WorkerDoble {
  static instancias: WorkerDoble[] = [];
  mensajes: unknown[] = [];
  terminado = false;
  onmessage: ((evento: { data: unknown }) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessageerror: (() => void) | null = null;
  constructor() { WorkerDoble.instancias.push(this); }
  postMessage(mensaje: unknown) { this.mensajes.push(mensaje); }
  terminate() { this.terminado = true; }
  responder(respuesta: unknown) { this.onmessage?.({ data: respuesta }); }
}

describe('ComprobanteCompresionService · Worker y alternativa en el hilo principal', () => {
  let fabrica: () => Worker | null;
  let capacidades: CapacidadesImagen | null;
  let tiempoMaximo = 20000;

  function servicio() {
    TestBed.configureTestingModule({
      providers: [
        { provide: COMPROBANTE_WORKER, useValue: () => fabrica() },
        { provide: COMPROBANTE_CAPACIDADES, useValue: () => capacidades },
        { provide: COMPROBANTE_TIEMPO_MAXIMO_MS, useValue: tiempoMaximo },
      ],
    });
    return TestBed.inject(ComprobanteCompresionService);
  }

  beforeEach(() => {
    WorkerDoble.instancias = [];
    fabrica = () => new WorkerDoble() as unknown as Worker;
    capacidades = null;
    tiempoMaximo = 20000;
  });
  afterEach(() => { vi.useRealTimers(); });

  it('un PDF no crea Worker ni procesa y se devuelve el mismo archivo', async () => {
    const pdf = archivoDe(3 * 1024 * 1024, 'c.pdf', 'application/pdf');
    const resultado = await servicio().preparar(pdf);
    expect(resultado).toEqual({ archivo: pdf, modo: 'sin_cambios', comprimido: false, bytesAntes: pdf.size, bytesDespues: pdf.size });
    expect(WorkerDoble.instancias).toHaveLength(0);
  });

  it('con Worker disponible envía solo el archivo, el nombre y el tipo, y devuelve el JPEG con nombre y tipo correctos', async () => {
    const original = archivoDe(2 * 1024 * 1024, 'recibo.png');
    const modos: string[] = [];
    const promesa = servicio().preparar(original, { alCambiarModo: (m) => modos.push(m) });
    const worker = WorkerDoble.instancias[0];
    expect(worker.mensajes).toHaveLength(1);
    const mensaje = worker.mensajes[0] as Record<string, unknown>;
    expect(Object.keys(mensaje).sort()).toEqual(['archivo', 'id', 'nombre', 'tipo']);
    expect(mensaje['archivo']).toBe(original);
    worker.responder({ id: mensaje['id'], estado: 'comprimido', blob: new Blob([new Uint8Array(300 * 1024)], { type: 'image/jpeg' }) });
    const resultado = await promesa;
    expect(resultado).toMatchObject({ modo: 'worker', comprimido: true, bytesAntes: 2 * 1024 * 1024, bytesDespues: 300 * 1024 });
    expect(resultado.archivo.name).toBe('recibo.jpg');
    expect(resultado.archivo.type).toBe('image/jpeg');
    expect(worker.terminado).toBe(true);
    expect(modos).toEqual(['worker']);
  });

  it('ignora respuestas con otro identificador y conserva el original cuando el Worker no comprime', async () => {
    const original = archivoDe(100, 'p.png');
    const promesa = servicio().preparar(original);
    const worker = WorkerDoble.instancias[0];
    const id = (worker.mensajes[0] as { id: number }).id;
    worker.responder({ id: id + 99, estado: 'comprimido', blob: new Blob(['x']) });
    expect(worker.terminado).toBe(false);
    worker.responder({ id, estado: 'sin_cambios' });
    expect(await promesa).toEqual({ archivo: original, modo: 'worker', comprimido: false, bytesAntes: 100, bytesDespues: 100 });
  });

  it('si el Worker no tiene OffscreenCanvas o createImageBitmap usa el hilo principal', async () => {
    const doble = capacidadesDoble(3000, 2000);
    capacidades = doble.capacidades;
    const modos: string[] = [];
    const promesa = servicio().preparar(archivoDe(500 * 1024, 'a.png'), { alCambiarModo: (m) => modos.push(m) });
    const worker = WorkerDoble.instancias[0];
    worker.responder({ id: (worker.mensajes[0] as { id: number }).id, estado: 'sin_soporte' });
    const resultado = await promesa;
    expect(resultado).toMatchObject({ modo: 'hilo_principal', comprimido: true });
    expect(resultado.archivo.name).toBe('a.jpg');
    expect(modos).toEqual(['worker', 'hilo_principal']);
    expect(worker.terminado).toBe(true);
  });

  it('un error, un mensaje no clonable o el tiempo agotado del Worker pasan al hilo principal', async () => {
    capacidades = capacidadesDoble(3000, 2000).capacidades;
    for (const fallo of ['onerror', 'onmessageerror'] as const) {
      WorkerDoble.instancias = [];
      const promesa = servicio().preparar(archivoDe(500 * 1024, 'a.png'));
      WorkerDoble.instancias[0][fallo]?.();
      expect((await promesa).modo).toBe('hilo_principal');
      expect(WorkerDoble.instancias[0].terminado).toBe(true);
      TestBed.resetTestingModule();
    }
    WorkerDoble.instancias = [];
    tiempoMaximo = 50;
    vi.useFakeTimers();
    const promesa = servicio().preparar(archivoDe(500 * 1024, 'a.png'));
    await vi.advanceTimersByTimeAsync(60);
    expect((await promesa).modo).toBe('hilo_principal');
    expect(WorkerDoble.instancias[0].terminado).toBe(true);
  });

  it('si Worker no existe o su creación falla usa el hilo principal con el indicador de modo', async () => {
    capacidades = capacidadesDoble(3000, 2000).capacidades;
    fabrica = () => null;
    const modos: string[] = [];
    const resultado = await servicio().preparar(archivoDe(500 * 1024, 'a.png'), { alCambiarModo: (m) => modos.push(m) });
    expect(resultado).toMatchObject({ modo: 'hilo_principal', comprimido: true });
    expect(modos).toEqual(['hilo_principal']);
    TestBed.resetTestingModule();
    fabrica = () => { throw new Error('bloqueado'); };
    expect((await servicio().preparar(archivoDe(500 * 1024, 'a.png'))).modo).toBe('hilo_principal');
  });

  it('sin Worker ni capacidades de imagen devuelve el original con «sin_compresion» y sin tamaños distintos', async () => {
    fabrica = () => null;
    const original = archivoDe(3 * 1024 * 1024, 'grande.jpg', 'image/jpeg');
    const resultado = await servicio().preparar(original);
    expect(resultado).toEqual({ archivo: original, modo: 'sin_compresion', comprimido: false, bytesAntes: original.size, bytesDespues: original.size });
  });

  it('si fallan el Worker y el hilo principal devuelve el original sin compresión', async () => {
    capacidades = { crearMapa: async () => { throw new Error('corrupta'); }, crearLienzo: () => null };
    const original = archivoDe(3 * 1024 * 1024, 'x.png');
    const promesa = servicio().preparar(original);
    const worker = WorkerDoble.instancias[0];
    worker.responder({ id: (worker.mensajes[0] as { id: number }).id, estado: 'error' });
    expect(await promesa).toMatchObject({ archivo: original, modo: 'sin_compresion', comprimido: false });
  });

  it('una capacidad que lanza al consultarse equivale a no tenerla', async () => {
    fabrica = () => null;
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: COMPROBANTE_WORKER, useValue: () => null },
        { provide: COMPROBANTE_CAPACIDADES, useValue: () => { throw new Error('sin_api'); } },
      ],
    });
    const original = archivoDe(2 * 1024 * 1024, 'x.png');
    expect((await TestBed.inject(ComprobanteCompresionService).preparar(original)).modo).toBe('sin_compresion');
  });

  it('cancelar con la señal termina el Worker y rechaza con AbortError', async () => {
    capacidades = capacidadesDoble(3000, 2000).capacidades;
    const control = new AbortController();
    const promesa = servicio().preparar(archivoDe(2 * 1024 * 1024, 'x.png'), { signal: control.signal });
    control.abort();
    await expect(promesa).rejects.toMatchObject({ name: 'AbortError' });
    expect(WorkerDoble.instancias[0].terminado).toBe(true);
  });
});
