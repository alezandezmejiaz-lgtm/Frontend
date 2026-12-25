import { TestBed } from '@angular/core/testing';
import { AsistentesService, AsistenteError, grabacionVozDisponible, mensajeAsistenteValido, tipoGrabacionSoportado } from './asistentes.service';
import { SesionService } from '../acceso/sesion.service';

const simular = (cuerpo: unknown, estado = 200, headers?: HeadersInit) =>
  new Response(JSON.stringify(cuerpo), { status: estado, headers });
const ok = (asistente = 'aac-001', extra: Record<string, unknown> = {}) =>
  ({ respuesta: 'Respuesta de prueba', asistente, origen: 'asistente_ia', ...extra });

describe('AsistentesService · contrato 16.1.3 (texto)', () => {
  const invalidarDoble = vi.fn();
  const credencialDoble = { token: 'jwt-en-memoria', generacion: 1 };
  const sesion = {
    sujeto: '1' as string | null,
    capturarCredencial: vi.fn((): { token: string; generacion: number } | null => ({ ...credencialDoble })),
    credencialVigente: vi.fn((c: { token: string; generacion: number }) => c.token === credencialDoble.token && c.generacion === credencialDoble.generacion),
    invalidarSiVigente: vi.fn((c: { token: string; generacion: number }) => {
      if (c.token !== credencialDoble.token || c.generacion !== credencialDoble.generacion) return false;
      invalidarDoble();
      return true;
    }),
  };
  beforeEach(() => {
    credencialDoble.token = 'jwt-en-memoria';
    credencialDoble.generacion = 1;
    sesion.sujeto = '1';
    TestBed.configureTestingModule({ providers: [{ provide: SesionService, useValue: sesion }] });
  });
  afterEach(() => { vi.restoreAllMocks(); invalidarDoble.mockClear(); sesion.invalidarSiVigente.mockClear(); });

  it('valida el mensaje: 1 a 500 caracteres, sin caracteres de control ni solo espacios', () => {
    expect(mensajeAsistenteValido('Hola')).toBe(true);
    expect(mensajeAsistenteValido('a'.repeat(500))).toBe(true);
    expect(mensajeAsistenteValido('😀'.repeat(500))).toBe(true);
    expect(mensajeAsistenteValido('a'.repeat(501))).toBe(false);
    expect(mensajeAsistenteValido('')).toBe(false);
    expect(mensajeAsistenteValido('   ')).toBe(false);
    expect(mensajeAsistenteValido('uno\ndos')).toBe(false);
    expect(mensajeAsistenteValido('uno\u0000dos')).toBe(false);
  });

  it('consultar envía POST /api/asistentes/:asistente/consultas con cuerpo cerrado y credencial en la cabecera', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch').mockResolvedValue(simular(ok()));
    const api = TestBed.inject(AsistentesService);
    const resultado = await api.consultar('aac-001', '  ¿Qué productos hay?  ');
    expect(resultado).toEqual({ respuesta: 'Respuesta de prueba', asistente: 'aac-001', origen: 'asistente_ia', derivacion: null });
    const [url, opciones] = fetchDoble.mock.calls[0];
    expect(url).toBe('/api/asistentes/aac-001/consultas');
    expect(opciones?.method).toBe('POST');
    expect(JSON.parse(opciones?.body as string)).toEqual({ mensaje: '¿Qué productos hay?' });
    expect(opciones?.headers).toEqual(expect.objectContaining({ Authorization: 'Bearer jwt-en-memoria' }));
    expect(opciones?.cache).toBe('no-store');
    expect(api.enviando()).toBeNull();
  });

  it('rechaza entrada no válida y asistente desconocido sin llamar a la red', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch');
    const api = TestBed.inject(AsistentesService);
    await expect(api.consultar('aac-001', '')).rejects.toMatchObject({ estado: 400, codigo: 'entrada_invalida' });
    await expect(api.consultar('aac-001', 'a'.repeat(501))).rejects.toMatchObject({ estado: 400, codigo: 'entrada_invalida' });
    await expect(api.consultar('aac-004' as never, 'Hola')).rejects.toMatchObject({ estado: 400, codigo: 'entrada_invalida' });
    expect(fetchDoble).not.toHaveBeenCalled();
  });

  it('sin credencial rechaza antes de llamar a la red', async () => {
    sesion.capturarCredencial.mockReturnValueOnce(null);
    const fetchDoble = vi.spyOn(globalThis, 'fetch');
    await expect(TestBed.inject(AsistentesService).consultar('aac-001', 'Hola')).rejects.toMatchObject({ estado: 401, codigo: 'sesion_no_valida' });
    expect(fetchDoble).not.toHaveBeenCalled();
  });

  it('guarda el historial solo en memoria por asistente y no usa almacenamiento local', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(simular(ok('aac-001')))
      .mockResolvedValueOnce(simular(ok('aac-002', { origen: 'sistema', respuesta: 'Sin información' })));
    const api = TestBed.inject(AsistentesService);
    await api.consultar('aac-001', 'Primera');
    await api.consultar('aac-002', 'Segunda');
    const historiales = api.historiales();
    expect(historiales['aac-001']).toEqual([
      { autor: 'usuario', texto: 'Primera', origen: null, derivacion: null },
      { autor: 'asistente', texto: 'Respuesta de prueba', origen: 'asistente_ia', derivacion: null },
    ]);
    expect(historiales['aac-002'][1]).toMatchObject({ autor: 'asistente', origen: 'sistema' });
    expect(historiales['aac-003']).toEqual([]);
    expect(setItem).not.toHaveBeenCalled();
  });

  it('conserva la derivación crear_solicitud de aac-003 y descarta una derivación con forma inválida', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(simular(ok('aac-003', { origen: 'sistema', derivacion: { tipo: 'soporte', accion: 'crear_solicitud' } })))
      .mockResolvedValueOnce(simular(ok('aac-003', { derivacion: { tipo: 'soporte', accion: 'otra' } })));
    const api = TestBed.inject(AsistentesService);
    const resultado = await api.consultar('aac-003', 'Necesito ayuda');
    expect(resultado.derivacion).toEqual({ tipo: 'soporte', accion: 'crear_solicitud' });
    expect(api.historiales()['aac-003'][1].derivacion).toEqual({ tipo: 'soporte', accion: 'crear_solicitud' });
    await expect(api.consultar('aac-003', 'Otra')).rejects.toMatchObject({ estado: 503, codigo: 'respuesta_invalida' });
    expect(api.historiales()['aac-003']).toHaveLength(2);
  });

  it.each([
    ['respuesta ausente', { asistente: 'aac-001', origen: 'asistente_ia' }],
    ['respuesta vacía', ok('aac-001', { respuesta: '  ' })],
    ['asistente distinto', ok('aac-002')],
    ['origen desconocido', ok('aac-001', { origen: 'otro' })],
    ['cuerpo no objeto', ['x']],
  ])('descarta una respuesta con forma inválida: %s', async (_nombre, cuerpo) => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(simular(cuerpo));
    const api = TestBed.inject(AsistentesService);
    await expect(api.consultar('aac-001', 'Hola')).rejects.toMatchObject({ estado: 503, codigo: 'respuesta_invalida' });
    expect(api.historiales()['aac-001']).toEqual([]);
  });

  it('conserva los códigos 409, 503 y 429 del contrato y lee Retry-After', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(simular({ error: 'fuera_de_dominio' }, 409))
      .mockResolvedValueOnce(simular({ error: 'asistente_no_configurado' }, 503))
      .mockResolvedValueOnce(simular({ error: 'asistente_no_disponible' }, 503))
      .mockResolvedValueOnce(simular({ error: 'demasiadas_solicitudes' }, 429, { 'Retry-After': '30' }))
      .mockResolvedValueOnce(simular({ error: 'presupuesto_agotado' }, 429))
      .mockResolvedValueOnce(simular({ error: 'demasiadas_solicitudes' }, 429, { 'Retry-After': 'abc' }));
    const api = TestBed.inject(AsistentesService);
    await expect(api.consultar('aac-001', 'x')).rejects.toMatchObject({ estado: 409, codigo: 'fuera_de_dominio' });
    await expect(api.consultar('aac-001', 'x')).rejects.toMatchObject({ estado: 503, codigo: 'asistente_no_configurado' });
    await expect(api.consultar('aac-001', 'x')).rejects.toMatchObject({ estado: 503, codigo: 'asistente_no_disponible' });
    await expect(api.consultar('aac-001', 'x')).rejects.toMatchObject({ estado: 429, codigo: 'demasiadas_solicitudes', esperaSegundos: 30 });
    await expect(api.consultar('aac-001', 'x')).rejects.toMatchObject({ estado: 429, codigo: 'presupuesto_agotado', esperaSegundos: null });
    await expect(api.consultar('aac-001', 'x')).rejects.toMatchObject({ estado: 429, esperaSegundos: null });
    expect(api.historiales()['aac-001']).toEqual([]);
    expect(invalidarDoble).not.toHaveBeenCalled();
  });

  it('401 invalida la sesión; 503 sin cuerpo y la desconexión se distinguen', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockRejectedValueOnce(new TypeError('offline'));
    const api = TestBed.inject(AsistentesService);
    await expect(api.consultar('aac-001', 'x')).rejects.toMatchObject({ estado: 401, codigo: 'sesion_no_valida' });
    await expect(api.consultar('aac-001', 'x')).rejects.toMatchObject({ estado: 503, codigo: 'no_disponible' });
    await expect(api.consultar('aac-001', 'x')).rejects.toMatchObject({ estado: 0, codigo: 'sin_conexion' });
    expect(invalidarDoble).toHaveBeenCalledOnce();
    expect(api.enviando()).toBeNull();
  });

  it('descarta la respuesta si la sesión cambió durante la consulta', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      credencialDoble.generacion = 2;
      return simular(ok());
    });
    const api = TestBed.inject(AsistentesService);
    await expect(api.consultar('aac-001', 'Hola')).rejects.toMatchObject({ estado: 0, codigo: 'sesion_reemplazada' });
    expect(api.historiales()['aac-001']).toEqual([]);
  });

  it('no permite dos envíos simultáneos', async () => {
    let liberar: (r: Response) => void = () => undefined;
    const fetchDoble = vi.spyOn(globalThis, 'fetch').mockImplementation(() => new Promise<Response>((resolver) => { liberar = resolver; }));
    const api = TestBed.inject(AsistentesService);
    const primera = api.consultar('aac-001', 'Uno');
    expect(api.enviando()).toBe('aac-001');
    await expect(api.consultar('aac-002', 'Dos')).rejects.toMatchObject({ estado: 0, codigo: 'envio_en_curso' });
    liberar(simular(ok()));
    await primera;
    expect(fetchDoble).toHaveBeenCalledOnce();
    expect(api.enviando()).toBeNull();
  });

  it('limpiar vacía los historiales y un cambio de titular los descarta', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => simular(ok()));
    const api = TestBed.inject(AsistentesService);
    await api.consultar('aac-001', 'Hola');
    expect(api.historiales()['aac-001']).toHaveLength(2);
    api.limpiar();
    expect(api.historiales()).toEqual({ 'aac-001': [], 'aac-002': [], 'aac-003': [] });
    await api.consultar('aac-001', 'Hola');
    sesion.sujeto = '2';
    api.sincronizarTitular();
    expect(api.historiales()['aac-001']).toEqual([]);
  });

  const audioDoble = (tipo = 'audio/webm;codecs=opus', bytes = 1024) => new Blob([new Uint8Array(bytes)], { type: tipo });

  it('enviarVoz envía multipart POST /api/asistentes/:asistente/voz/mensajes con audio y duracion_ms y sin Content-Type manual', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch').mockResolvedValue(simular(ok('aac-002')));
    const api = TestBed.inject(AsistentesService);
    const resultado = await api.enviarVoz('aac-002', audioDoble(), 12400);
    expect(resultado).toEqual({ respuesta: 'Respuesta de prueba', asistente: 'aac-002', origen: 'asistente_ia', derivacion: null });
    const [url, opciones] = fetchDoble.mock.calls[0];
    expect(url).toBe('/api/asistentes/aac-002/voz/mensajes');
    expect(opciones?.method).toBe('POST');
    expect(opciones?.headers).toEqual({ Authorization: 'Bearer jwt-en-memoria' });
    expect(opciones?.cache).toBe('no-store');
    const formulario = opciones?.body as FormData;
    expect(formulario).toBeInstanceOf(FormData);
    expect(Array.from(formulario.keys()).sort()).toEqual(['audio', 'duracion_ms']);
    expect(formulario.get('duracion_ms')).toBe('12400');
    const archivo = formulario.get('audio') as File;
    expect(archivo.size).toBe(1024);
    expect(archivo.type).toBe('audio/webm;codecs=opus');
    expect(api.enviando()).toBeNull();
    expect(api.historiales()['aac-002']).toEqual([
      { autor: 'usuario', texto: 'Mensaje de voz (12 s)', origen: null, derivacion: null },
      { autor: 'asistente', texto: 'Respuesta de prueba', origen: 'asistente_ia', derivacion: null },
    ]);
  });

  it('enviarVoz valida la respuesta igual que la de texto', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(simular(ok('aac-001', { respuesta: '  ' })))
      .mockResolvedValueOnce(simular(ok('aac-003')));
    const api = TestBed.inject(AsistentesService);
    await expect(api.enviarVoz('aac-001', audioDoble(), 3000)).rejects.toMatchObject({ estado: 503, codigo: 'respuesta_invalida' });
    await expect(api.enviarVoz('aac-001', audioDoble(), 3000)).rejects.toMatchObject({ estado: 503, codigo: 'respuesta_invalida' });
    expect(api.historiales()['aac-001']).toEqual([]);
  });

  it('enviarVoz rechaza sin llamar a la red: asistente, audio, duración, tamaño y tipo no válidos', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch');
    const api = TestBed.inject(AsistentesService);
    await expect(api.enviarVoz('aac-004' as never, audioDoble(), 1000)).rejects.toMatchObject({ estado: 400, codigo: 'entrada_invalida' });
    await expect(api.enviarVoz('aac-001', 'x' as never, 1000)).rejects.toMatchObject({ estado: 400, codigo: 'entrada_invalida' });
    await expect(api.enviarVoz('aac-001', audioDoble('audio/webm', 0), 1000)).rejects.toMatchObject({ estado: 400, codigo: 'entrada_invalida' });
    await expect(api.enviarVoz('aac-001', audioDoble(), 0)).rejects.toMatchObject({ estado: 400, codigo: 'entrada_invalida' });
    await expect(api.enviarVoz('aac-001', audioDoble(), 1.5)).rejects.toMatchObject({ estado: 400, codigo: 'entrada_invalida' });
    await expect(api.enviarVoz('aac-001', audioDoble(), 60001)).rejects.toMatchObject({ estado: 422, codigo: 'duracion_excedida' });
    await expect(api.enviarVoz('aac-001', audioDoble('audio/webm', 5 * 1024 * 1024 + 1), 1000)).rejects.toMatchObject({ estado: 413, codigo: 'audio_demasiado_grande' });
    await expect(api.enviarVoz('aac-001', audioDoble('audio/flac'), 1000)).rejects.toMatchObject({ estado: 415, codigo: 'tipo_audio_no_permitido' });
    await expect(api.enviarVoz('aac-001', audioDoble(''), 1000)).rejects.toMatchObject({ estado: 415, codigo: 'tipo_audio_no_permitido' });
    expect(fetchDoble).not.toHaveBeenCalled();
  });

  it.each(['audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/mpeg', 'audio/wav'])('enviarVoz admite el tipo %s y el límite exacto de 5 MB y 60 s', async (tipo) => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch').mockResolvedValue(simular(ok()));
    await TestBed.inject(AsistentesService).enviarVoz('aac-001', audioDoble(tipo, 5 * 1024 * 1024), 60000);
    expect(fetchDoble).toHaveBeenCalledOnce();
  });

  it('enviarVoz conserva 413, 415, 422, 409, 429 y 503 del contrato', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(simular({ error: 'audio_demasiado_grande' }, 413))
      .mockResolvedValueOnce(simular({ error: 'tipo_audio_no_permitido' }, 415))
      .mockResolvedValueOnce(simular({ error: 'duracion_excedida' }, 422))
      .mockResolvedValueOnce(simular({ error: 'transcripcion_no_valida' }, 422))
      .mockResolvedValueOnce(simular({ error: 'fuera_de_dominio' }, 409))
      .mockResolvedValueOnce(simular({ error: 'demasiadas_solicitudes' }, 429, { 'Retry-After': '20' }))
      .mockResolvedValueOnce(simular({ error: 'asistente_no_configurado' }, 503));
    const api = TestBed.inject(AsistentesService);
    await expect(api.enviarVoz('aac-001', audioDoble(), 1000)).rejects.toMatchObject({ estado: 413, codigo: 'audio_demasiado_grande' });
    await expect(api.enviarVoz('aac-001', audioDoble(), 1000)).rejects.toMatchObject({ estado: 415, codigo: 'tipo_audio_no_permitido' });
    await expect(api.enviarVoz('aac-001', audioDoble(), 1000)).rejects.toMatchObject({ estado: 422, codigo: 'duracion_excedida' });
    await expect(api.enviarVoz('aac-001', audioDoble(), 1000)).rejects.toMatchObject({ estado: 422, codigo: 'transcripcion_no_valida' });
    await expect(api.enviarVoz('aac-001', audioDoble(), 1000)).rejects.toMatchObject({ estado: 409, codigo: 'fuera_de_dominio' });
    await expect(api.enviarVoz('aac-001', audioDoble(), 1000)).rejects.toMatchObject({ estado: 429, codigo: 'demasiadas_solicitudes', esperaSegundos: 20 });
    await expect(api.enviarVoz('aac-001', audioDoble(), 1000)).rejects.toMatchObject({ estado: 503, codigo: 'asistente_no_configurado' });
    expect(api.historiales()['aac-001']).toEqual([]);
    expect(api.enviando()).toBeNull();
    expect(invalidarDoble).not.toHaveBeenCalled();
  });

  it('enviarVoz: sin credencial rechaza, 401 invalida, y no permite dos envíos simultáneos', async () => {
    sesion.capturarCredencial.mockReturnValueOnce(null);
    let liberar: (r: Response) => void = () => undefined;
    const fetchDoble = vi.spyOn(globalThis, 'fetch')
      .mockImplementationOnce(async () => new Response(null, { status: 401 }))
      .mockImplementationOnce(() => new Promise<Response>((resolver) => { liberar = resolver; }));
    const api = TestBed.inject(AsistentesService);
    await expect(api.enviarVoz('aac-001', audioDoble(), 1000)).rejects.toMatchObject({ estado: 401, codigo: 'sesion_no_valida' });
    expect(fetchDoble).not.toHaveBeenCalled();
    await expect(api.enviarVoz('aac-001', audioDoble(), 1000)).rejects.toMatchObject({ estado: 401, codigo: 'sesion_no_valida' });
    expect(invalidarDoble).toHaveBeenCalledOnce();
    const primera = api.enviarVoz('aac-001', audioDoble(), 1000);
    expect(api.enviando()).toBe('aac-001');
    await expect(api.enviarVoz('aac-002', audioDoble(), 1000)).rejects.toMatchObject({ estado: 0, codigo: 'envio_en_curso' });
    await expect(api.consultar('aac-002', 'Hola')).rejects.toMatchObject({ estado: 0, codigo: 'envio_en_curso' });
    liberar(simular(ok()));
    await primera;
    expect(fetchDoble).toHaveBeenCalledTimes(2);
  });

  it('enviarVoz descarta la respuesta si la sesión cambió y distingue la desconexión', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockImplementationOnce(async () => { credencialDoble.generacion = 2; return simular(ok()); })
      .mockRejectedValueOnce(new TypeError('offline'));
    const api = TestBed.inject(AsistentesService);
    await expect(api.enviarVoz('aac-001', audioDoble(), 1000)).rejects.toMatchObject({ estado: 0, codigo: 'sesion_reemplazada' });
    credencialDoble.generacion = 1;
    await expect(api.enviarVoz('aac-001', audioDoble(), 1000)).rejects.toMatchObject({ estado: 0, codigo: 'sin_conexion' });
    expect(api.historiales()['aac-001']).toEqual([]);
  });

  it('detecta la compatibilidad de grabación con dobles de MediaRecorder y mediaDevices', () => {
    vi.stubGlobal('MediaRecorder', undefined);
    expect(tipoGrabacionSoportado()).toBeNull();
    expect(grabacionVozDisponible()).toBe(false);
    const soporta = vi.fn((tipo: string) => tipo === 'audio/mp4');
    vi.stubGlobal('MediaRecorder', Object.assign(class {}, { isTypeSupported: soporta }));
    expect(tipoGrabacionSoportado()).toBe('audio/mp4');
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn() } });
    expect(grabacionVozDisponible()).toBe(true);
    vi.stubGlobal('navigator', { mediaDevices: undefined });
    expect(grabacionVozDisponible()).toBe(false);
    vi.stubGlobal('MediaRecorder', Object.assign(class {}, { isTypeSupported: () => false }));
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: vi.fn() } });
    expect(grabacionVozDisponible()).toBe(false);
    vi.unstubAllGlobals();
  });

  it('AsistenteError conserva estado, código y espera', () => {
    const error = new AsistenteError(429, 'demasiadas_solicitudes', 5);
    expect(error).toMatchObject({ estado: 429, codigo: 'demasiadas_solicitudes', esperaSegundos: 5 });
  });
});
