import { TestBed } from '@angular/core/testing';
import { readFileSync } from 'node:fs';
import { SesionService } from '../acceso/sesion.service';
import { VozTiempoRealService } from './voz-tiempo-real.service';

class SocketDoble {
  static readonly OPEN = 1;
  static instancias: SocketDoble[] = [];
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((evento: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  enviados: Record<string, unknown>[] = [];
  cerrado = false;
  constructor(readonly url: string, readonly protocolos: string[]) { SocketDoble.instancias.push(this); }
  abrir(): void { this.readyState = 1; this.onopen?.(); }
  enviar(evento: Record<string, unknown>): void { this.onmessage?.({ data: JSON.stringify(evento) }); }
  send(texto: string): void { this.enviados.push(JSON.parse(texto) as Record<string, unknown>); }
  close(): void { this.cerrado = true; this.readyState = 3; this.onclose?.(); }
}

class NodoDoble {
  connect = vi.fn();
  disconnect = vi.fn();
}
class FuenteDoble extends NodoDoble {
  buffer: unknown;
  start = vi.fn();
  stop = vi.fn();
  onended: (() => void) | null = null;
}
class AudioDoble {
  static instancias: AudioDoble[] = [];
  static modulo: { addModule: ReturnType<typeof vi.fn> } | undefined;
  sampleRate = 24000;
  currentTime = 0;
  destination = new NodoDoble();
  audioWorklet: { addModule: ReturnType<typeof vi.fn> } | undefined;
  procesador: (NodoDoble & { onaudioprocess: ((evento: { inputBuffer: { getChannelData: () => Float32Array } }) => void) | null }) | null = null;
  fuentes: FuenteDoble[] = [];
  close = vi.fn(async () => undefined);
  resume = vi.fn(async () => undefined);
  constructor() { this.audioWorklet = AudioDoble.modulo; AudioDoble.instancias.push(this); }
  createMediaStreamSource(): NodoDoble { return new NodoDoble(); }
  createGain(): NodoDoble & { gain: { value: number } } { return Object.assign(new NodoDoble(), { gain: { value: 1 } }); }
  createScriptProcessor(): NodoDoble {
    this.procesador = Object.assign(new NodoDoble(), { onaudioprocess: null });
    return this.procesador;
  }
  createBuffer(_canales: number, longitud: number, frecuencia: number): { duration: number; getChannelData: () => Float32Array } {
    const datos = new Float32Array(longitud);
    return { duration: longitud / frecuencia, getChannelData: () => datos };
  }
  createBufferSource(): FuenteDoble { const fuente = new FuenteDoble(); this.fuentes.push(fuente); return fuente; }
}

describe('VozTiempoRealService · relé exclusivo del Backend', () => {
  const credencial = { token: 'jwt-de-prueba', generacion: 1 };
  const sesion = {
    capturarCredencial: vi.fn((): typeof credencial | null => ({ ...credencial })),
    credencialVigente: vi.fn((valor: typeof credencial) => valor.generacion === credencial.generacion),
    invalidarSiVigente: vi.fn(() => true),
  };
  const permiso = vi.fn(async () => ({ getTracks: () => [{ stop: detenerPista }] }));
  const detenerPista = vi.fn();
  const sesionCreada = (asistente = 'aac-001') => ({ id_sesion: 'sesion-1', asistente, vigente_hasta: new Date(Date.now() + 120000).toISOString(),
    limites: { duracion_maxima_ms: 60000 }, cliente: { ruta: `/api/asistentes/${asistente}/voz/sesiones/sesion-1/conexion`, ticket: 'solo-backend' } });
  let fetchDoble: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.useFakeTimers();
    SocketDoble.instancias = [];
    AudioDoble.instancias = [];
    AudioDoble.modulo = undefined;
    credencial.generacion = 1;
    permiso.mockClear();
    detenerPista.mockClear();
    vi.stubGlobal('WebSocket', SocketDoble);
    vi.stubGlobal('AudioContext', AudioDoble);
    vi.stubGlobal('AudioWorkletNode', undefined);
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: permiso } });
    fetchDoble = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, opciones) =>
      opciones?.method === 'DELETE' ? new Response(JSON.stringify({}), { status: 200 }) :
        new Response(JSON.stringify(sesionCreada(String(url).includes('/aac-003/') ? 'aac-003' : 'aac-001')), { status: 201 }));
    TestBed.configureTestingModule({ providers: [{ provide: SesionService, useValue: sesion }] });
  });
  afterEach(async () => {
    await TestBed.inject(VozTiempoRealService).finalizar();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function abrirPendiente(): Promise<{ servicio: VozTiempoRealService; socket: SocketDoble; audio: AudioDoble }> {
    const servicio = TestBed.inject(VozTiempoRealService);
    await servicio.iniciar('aac-001');
    const socket = SocketDoble.instancias[0];
    socket.abrir();
    await vi.waitFor(() => expect(servicio.modoCaptura()).not.toBeNull());
    return { servicio, socket, audio: AudioDoble.instancias[0] };
  }

  async function abrir(): Promise<{ servicio: VozTiempoRealService; socket: SocketDoble; audio: AudioDoble }> {
    const pendiente = await abrirPendiente();
    pendiente.socket.enviar({ type: 'backend.estado', estado: 'lista' });
    expect(pendiente.servicio.estado()).toBe('escuchando');
    return pendiente;
  }

  it('mantiene conectando y descarta audio hasta recibir lista; transmite los fragmentos posteriores', async () => {
    const { servicio, socket, audio } = await abrirPendiente();
    expect(servicio.estado()).toBe('conectando');
    audio.procesador?.onaudioprocess?.({ inputBuffer: { getChannelData: () => new Float32Array(4096).fill(0.25) } });
    expect(socket.enviados).toHaveLength(0);
    socket.enviar({ type: 'backend.estado', estado: 'lista' });
    expect(servicio.estado()).toBe('escuchando');
    audio.procesador?.onaudioprocess?.({ inputBuffer: { getChannelData: () => new Float32Array(2400).fill(0.25) } });
    expect(socket.enviados[0]['type']).toBe('input_audio_buffer.append');
  });

  it('si lista no llega en 10 segundos detiene micrófono, cierra socket y elimina sesión', async () => {
    const { servicio, socket } = await abrirPendiente();
    await vi.advanceTimersByTimeAsync(10000);
    expect(servicio.estado()).toBe('error');
    expect(servicio.aviso()).toContain('10 segundos');
    expect(servicio.aviso()).toContain('continuar por texto');
    expect(detenerPista).toHaveBeenCalled();
    expect(socket.cerrado).toBe(true);
    expect(fetchDoble.mock.calls.at(-1)?.[1]?.method).toBe('DELETE');
  });

  it.each(['sesion_no_lista', 'mensaje_no_permitido'])('ignora backend.error %s sin cerrar ni adelantar el estado', async (codigo) => {
    const { servicio, socket } = await abrirPendiente();
    socket.enviar({ type: 'backend.error', codigo });
    expect(servicio.estado()).toBe('conectando');
    expect(servicio.aviso()).toBe('');
    expect(socket.cerrado).toBe(false);
    socket.enviar({ type: 'backend.estado', estado: 'lista' });
    expect(servicio.estado()).toBe('escuchando');
  });

  it('otros backend.error solo avisan y permiten continuar hasta el cierre', async () => {
    const { servicio, socket } = await abrir();
    socket.enviar({ type: 'backend.error', codigo: 'fallo_temporal' });
    expect(servicio.estado()).toBe('escuchando');
    expect(servicio.aviso()).toContain('continuar por texto');
    expect(socket.cerrado).toBe(false);
  });

  it.each([
    ['usuario', 'Terminó la conversación'],
    ['duracion', 'tiempo de conversación'],
    ['presupuesto', 'límite de uso'],
    ['proveedor', 'proveedor de voz'],
    ['conexion', 'conexión de voz'],
  ])('al cerrar por %s muestra el motivo y ofrece texto', async (motivo, mensaje) => {
    const { servicio, socket } = await abrir();
    socket.enviar({ type: 'backend.estado', estado: 'cerrada', motivo });
    expect(servicio.aviso()).toContain(mensaje);
    expect(servicio.aviso()).toContain('continuar por texto');
    expect(servicio.estado()).toBe('finalizada');
    expect(socket.cerrado).toBe(true);
  });

  it('abre sesión con JWT, conecta solo al Backend con ticket en subprotocolo y transmite PCM16 en 100 ms', async () => {
    const { servicio, socket, audio } = await abrir();
    expect(fetchDoble.mock.calls[0][0]).toBe('/api/asistentes/aac-001/voz/sesiones');
    expect(fetchDoble.mock.calls[0][1]).toMatchObject({ method: 'POST', headers: { Authorization: 'Bearer jwt-de-prueba' }, cache: 'no-store' });
    expect(socket.url).toMatch(/^ws:\/\/.*\/api\/asistentes\/aac-001\/voz\/sesiones\/sesion-1\/conexion$/);
    expect(socket.url).not.toContain('ticket');
    expect(socket.protocolos).toEqual(['ticket.solo-backend']);
    expect(permiso).toHaveBeenCalledOnce();
    expect(servicio.modoCaptura()).toBe('hilo principal');
    audio.procesador?.onaudioprocess?.({ inputBuffer: { getChannelData: () => new Float32Array(4096).fill(0.25) } });
    expect(socket.enviados).toHaveLength(1);
    expect(socket.enviados[0]['type']).toBe('input_audio_buffer.append');
    expect(atob(socket.enviados[0]['audio'] as string)).toHaveLength(4800);
    expect(servicio.segundosRestantes()).toBeGreaterThan(0);
  });

  it('usa AudioWorklet cuando está disponible y revoca el módulo temporal', async () => {
    const puerto = { onmessage: null as ((evento: { data: Float32Array }) => void) | null };
    const modulo = vi.fn(async () => undefined);
    const revocar = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:modulo-temporal');
    AudioDoble.modulo = { addModule: modulo };
    vi.stubGlobal('AudioWorkletNode', class extends NodoDoble { port = puerto; });
    const { servicio, socket } = await abrir();
    expect(servicio.modoCaptura()).toBe('worklet');
    expect(modulo).toHaveBeenCalledWith('blob:modulo-temporal');
    puerto.onmessage?.({ data: new Float32Array(2400) });
    expect(socket.enviados[0]['type']).toBe('input_audio_buffer.append');
    expect(revocar).toHaveBeenCalledWith('blob:modulo-temporal');
  });

  it('si se deniega permiso no graba, avisa, ofrece texto y elimina la sesión', async () => {
    permiso.mockRejectedValueOnce(Object.assign(new Error('denegado'), { name: 'NotAllowedError' }));
    const servicio = TestBed.inject(VozTiempoRealService);
    await servicio.iniciar('aac-001');
    SocketDoble.instancias[0].abrir();
    await vi.waitFor(() => expect(servicio.estado()).toBe('error'));
    expect(servicio.aviso()).toContain('continuar por texto');
    expect(AudioDoble.instancias).toHaveLength(0);
    expect(fetchDoble.mock.calls.some((llamada: unknown[]) => (llamada[1] as RequestInit | undefined)?.method === 'DELETE')).toBe(true);
  });

  it('503 al crear sesión no pide permiso ni abre WebSocket y conserva la alternativa de texto', async () => {
    fetchDoble.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'no_disponible' }), { status: 503 }));
    const servicio = TestBed.inject(VozTiempoRealService);
    await servicio.iniciar('aac-001');
    expect(servicio.estado()).toBe('error');
    expect(servicio.aviso()).toContain('continuar por texto');
    expect(permiso).not.toHaveBeenCalled();
    expect(SocketDoble.instancias).toHaveLength(0);
  });

  it('perder conexión detiene audio y micrófono, cierra sesión y ofrece texto', async () => {
    const { servicio, socket } = await abrir();
    socket.onclose?.();
    expect(servicio.estado()).toBe('error');
    expect(servicio.aviso()).toContain('continuar por texto');
    expect(detenerPista).toHaveBeenCalled();
    expect(socket.cerrado).toBe(true);
  });

  it('speech_started descarta cola; el botón interrumpe y envía response.cancel', async () => {
    const { servicio, socket, audio } = await abrir();
    const muestra = btoa(String.fromCharCode(1, 0, 2, 0));
    socket.enviar({ type: 'response.output_audio.delta', delta: muestra });
    expect(servicio.estado()).toBe('reproduciendo');
    socket.enviar({ type: 'input_audio_buffer.speech_started' });
    expect(audio.fuentes[0].stop).toHaveBeenCalledOnce();
    expect(servicio.estado()).toBe('escuchando');
    socket.enviar({ type: 'response.output_audio.delta', delta: muestra });
    servicio.interrumpir();
    expect(audio.fuentes[1].stop).toHaveBeenCalledOnce();
    expect(socket.enviados.at(-1)).toEqual({ type: 'response.cancel' });
  });

  it('finaliza con mensaje, cierre, micrófono detenido, AudioContext cerrado y DELETE', async () => {
    const { servicio, socket, audio } = await abrir();
    await servicio.finalizar();
    expect(socket.enviados.at(-1)).toEqual({ type: 'cliente.finalizar' });
    expect(socket.cerrado).toBe(true);
    expect(detenerPista).toHaveBeenCalled();
    expect(audio.close).toHaveBeenCalled();
    expect(fetchDoble.mock.calls.at(-1)?.[0]).toBe('/api/asistentes/aac-001/voz/sesiones/sesion-1');
    expect(fetchDoble.mock.calls.at(-1)?.[1]?.method).toBe('DELETE');
    expect(servicio.estado()).toBe('finalizada');
  });

  it('cierra automáticamente al vencer la duración máxima y muestra cuenta regresiva', async () => {
    const { servicio, socket } = await abrir();
    expect(servicio.segundosRestantes()).toBe(60);
    await vi.advanceTimersByTimeAsync(60001);
    expect(servicio.segundosRestantes()).toBe(0);
    expect(servicio.aviso()).toContain('tiempo de conversación');
    expect(socket.cerrado).toBe(true);
  });

  it('respeta vigente_hasta anterior al límite y el cierre por presupuesto avisado por Backend', async () => {
    fetchDoble.mockResolvedValueOnce(new Response(JSON.stringify({ ...sesionCreada(), vigente_hasta: new Date(Date.now() + 2000).toISOString() }), { status: 201 }));
    const { servicio, socket } = await abrir();
    expect(servicio.segundosRestantes()).toBe(2);
    socket.enviar({ type: 'backend.estado', estado: 'cerrada', motivo: 'presupuesto' });
    expect(servicio.aviso()).toContain('límite de uso');
    expect(socket.cerrado).toBe(true);
  });

  it('muestra rechazo controlado y transcripción temporal sin persistir ni divulgar ticket', async () => {
    const almacenamiento = vi.spyOn(Storage.prototype, 'setItem');
    const consola = vi.spyOn(console, 'log');
    const { servicio, socket } = await abrir();
    socket.enviar({ type: 'backend.rechazo', motivo: 'fuera_de_dominio', texto: 'Solo respondo preguntas del catálogo.' });
    socket.enviar({ type: 'response.output_audio_transcript.delta', delta: 'Respuesta temporal' });
    socket.enviar({ type: 'response.output_audio_transcript.done', transcript: 'Respuesta validada' });
    expect(servicio.mensajes()).toEqual([{ origen: 'sistema', texto: 'Solo respondo preguntas del catálogo.' }, { origen: 'asistente_ia', texto: 'Respuesta validada' }]);
    expect(JSON.stringify({ mensajes: servicio.mensajes(), aviso: servicio.aviso(), estado: servicio.estado() })).not.toContain('solo-backend');
    await servicio.finalizar();
    expect(servicio.mensajes()).toEqual([]);
    expect(almacenamiento).not.toHaveBeenCalled();
    expect(consola).not.toHaveBeenCalled();
  });

  it('Soporte inicia una sesión autorizada, muestra derivación sin contexto y conserva la alternativa de texto', async () => {
    const servicio = TestBed.inject(VozTiempoRealService);
    await servicio.iniciar('aac-003');
    expect(fetchDoble.mock.calls[0][0]).toBe('/api/asistentes/aac-003/voz/sesiones');
    const socket = SocketDoble.instancias[0];
    expect(socket.url).toMatch(/\/api\/asistentes\/aac-003\/voz\/sesiones\/sesion-1\/conexion$/);
    socket.abrir();
    await vi.waitFor(() => expect(servicio.modoCaptura()).not.toBeNull());
    socket.enviar({ type: 'backend.estado', estado: 'lista' });
    socket.enviar({ type: 'backend.rechazo', motivo: 'sin_contexto', texto: 'Puede crear una solicitud de soporte.' });
    expect(servicio.mensajes()).toEqual([{ origen: 'sistema', texto: 'Puede crear una solicitud de soporte.' }]);
    expect(servicio.estado()).toBe('escuchando');
    expect(permiso).toHaveBeenCalledOnce();
    await servicio.finalizar();
    expect(fetchDoble.mock.calls.at(-1)?.[0]).toBe('/api/asistentes/aac-003/voz/sesiones/sesion-1');
  });

  it('el código del cliente de voz no contiene URL del proveedor de IA', () => {
    for (const archivo of ['voz-tiempo-real.service.ts', 'tienda.page.ts', 'tienda.page.html']) {
      const codigo = readFileSync(`src/app/demo/${archivo}`, 'utf8');
      expect(codigo).not.toMatch(/https?:\/\/[^\s'"`]*openai/i);
      expect(codigo).not.toMatch(/wss?:\/\/[^\s'"`]*openai/i);
    }
  });
});
