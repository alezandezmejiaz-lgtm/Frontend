import { TestBed } from '@angular/core/testing';
import { SoporteService, SoporteError } from './soporte.service';
import { SesionService } from '../acceso/sesion.service';

const solicitud = { id_solicitud: '8', asunto: 'No llegó mi pedido', estado: 'pendiente', id_pedido: null, fecha: '2027-01-16T09:00:00.000Z', actualizada_en: '2027-01-16T09:00:00.000Z' };
const detalle = { ...solicitud, descripcion: 'El pedido no llegó a la hora acordada.',
  respuestas: [{ autor: 'Tú', mensaje: 'Primer mensaje', fecha: '2027-01-16T09:00:00.000Z' }] };
const simular = (cuerpo: unknown, estado = 200, headers?: HeadersInit) =>
  new Response(JSON.stringify(cuerpo), { status: estado, headers });

describe('SoporteService · contrato 15.1.3', () => {
  const invalidarDoble = vi.fn();
  const credencialDoble = { token: 'jwt-en-memoria', generacion: 1 };
  const sesion = {
    get credencial() { return credencialDoble.token; },
    invalidar: invalidarDoble,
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
    TestBed.configureTestingModule({ providers: [{ provide: SesionService, useValue: sesion }] });
  });
  afterEach(() => { vi.restoreAllMocks(); sesion.invalidar.mockClear(); sesion.invalidarSiVigente.mockClear(); });

  it('crear envía asunto, descripción y pedido opcional recortados; valida sin llamar a la red', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch').mockResolvedValue(simular({ id_solicitud: '8', estado: 'pendiente', fecha: '2027-01-16T09:00:00.000Z' }, 201));
    const api = TestBed.inject(SoporteService);
    const resultado = await api.crear('  No llegó mi pedido  ', '  El pedido no llegó.  ', '4');
    expect(resultado).toEqual({ id_solicitud: '8', estado: 'pendiente', fecha: '2027-01-16T09:00:00.000Z' });
    const [url, opciones] = fetchDoble.mock.calls[0];
    expect(url).toBe('/api/soporte/solicitudes');
    expect(JSON.parse(opciones?.body as string)).toEqual({ asunto: 'No llegó mi pedido', descripcion: 'El pedido no llegó.', id_pedido: '4' });
    expect(opciones?.headers).toEqual(expect.objectContaining({ Authorization: 'Bearer jwt-en-memoria' }));
    await expect(api.crear('', 'x')).rejects.toMatchObject({ estado: 400, codigo: 'entrada_invalida' });
    await expect(api.crear('a'.repeat(151), 'x')).rejects.toMatchObject({ estado: 400, codigo: 'entrada_invalida' });
    await expect(api.crear('x', '')).rejects.toMatchObject({ estado: 400, codigo: 'entrada_invalida' });
    await expect(api.crear('x', 'y', '../1')).rejects.toMatchObject({ estado: 400, codigo: 'entrada_invalida' });
    expect(fetchDoble).toHaveBeenCalledOnce();
  });

  it('listar envía estado, pagina y limite sin credenciales en la URL', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => simular({ datos: [solicitud], paginacion: { pagina: 2, limite: 10, total: 11 } }));
    const api = TestBed.inject(SoporteService);
    const resultado = await api.listar({ estado: 'pendiente', pagina: 2, limite: 10 });
    expect(resultado).toEqual({ datos: [solicitud], paginacion: { pagina: 2, limite: 10, total: 11 } });
    expect(fetchDoble.mock.calls[0][0]).toBe('/api/soporte/solicitudes?estado=pendiente&pagina=2&limite=10');
    expect(await api.listar()).toEqual({ datos: [solicitud], paginacion: { pagina: 2, limite: 10, total: 11 } });
    expect(fetchDoble.mock.calls[1][0]).toBe('/api/soporte/solicitudes');
    await expect(api.listar({ limite: 51 })).rejects.toMatchObject({ estado: 400, codigo: 'entrada_invalida' });
  });

  it('descarta una lista con forma inválida', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(simular({ datos: [{ ...solicitud, estado: 'otro' }], paginacion: { pagina: 1, limite: 20, total: 1 } }));
    await expect(TestBed.inject(SoporteService).listar()).rejects.toMatchObject({ estado: 503, codigo: 'respuesta_invalida' });
  });

  it('detalle consulta /api/soporte/solicitudes/:id y valida respuestas con autor Tú o Atención', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(simular({ solicitud: detalle }))
      .mockResolvedValueOnce(simular({ error: 'no_encontrado' }, 404));
    const api = TestBed.inject(SoporteService);
    expect(await api.detalle('8')).toEqual(detalle);
    expect(fetchDoble.mock.calls[0][0]).toBe('/api/soporte/solicitudes/8');
    await expect(api.detalle('9')).rejects.toMatchObject({ estado: 404, codigo: 'no_encontrado' });
    await expect(api.detalle('../8')).rejects.toMatchObject({ estado: 400, codigo: 'entrada_invalida' });
    expect(fetchDoble).toHaveBeenCalledTimes(2);
  });

  it('responder valida el mensaje, conserva 409 solicitud_resuelta y 409 transicion_no_permitida', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(simular({ id_respuesta: '3', estado: 'en_atencion', fecha: '2027-01-16T09:05:00.000Z' }, 201))
      .mockResolvedValueOnce(simular({ error: 'solicitud_resuelta' }, 409))
      .mockResolvedValueOnce(simular({ error: 'transicion_no_permitida' }, 409));
    const api = TestBed.inject(SoporteService);
    expect(await api.responder('8', '  Gracias, lo reviso  ')).toEqual({ id_respuesta: '3', estado: 'en_atencion', fecha: '2027-01-16T09:05:00.000Z' });
    expect(JSON.parse(fetchDoble.mock.calls[0][1]?.body as string)).toEqual({ mensaje: 'Gracias, lo reviso' });
    await expect(api.responder('8', '')).rejects.toMatchObject({ estado: 400, codigo: 'entrada_invalida' });
    await expect(api.responder('8', 'y')).rejects.toMatchObject({ estado: 409, codigo: 'solicitud_resuelta' });
    await expect(api.responder('8', 'y')).rejects.toMatchObject({ estado: 409, codigo: 'transicion_no_permitida' });
    expect(fetchDoble).toHaveBeenCalledTimes(3);
  });

  it('401 invalida la sesión y 503 se distingue de la desconexión', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(simular({ error: 'no_disponible' }, 503))
      .mockRejectedValueOnce(new TypeError('offline'));
    const api = TestBed.inject(SoporteService);
    await expect(api.listar()).rejects.toMatchObject({ estado: 401, codigo: 'sesion_no_valida' });
    await expect(api.listar()).rejects.toMatchObject({ estado: 503, codigo: 'no_disponible' });
    await expect(api.listar()).rejects.toMatchObject({ estado: 0, codigo: 'sin_conexion' });
    expect(sesion.invalidar).toHaveBeenCalledOnce();
    expect(fetchDoble).toHaveBeenCalledTimes(3);
  });

  it('sin credencial rechaza antes de llamar a la red', async () => {
    sesion.capturarCredencial.mockReturnValueOnce(null);
    const fetchDoble = vi.spyOn(globalThis, 'fetch');
    await expect(TestBed.inject(SoporteService).listar()).rejects.toMatchObject({ estado: 401, codigo: 'sesion_no_valida' });
    expect(fetchDoble).not.toHaveBeenCalled();
  });
});
