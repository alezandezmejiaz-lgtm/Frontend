import { TestBed } from '@angular/core/testing';
import { NotificacionesService } from './notificaciones.service';
import { SesionService } from '../acceso/sesion.service';

const notificacion = { id_notificacion: '6', titulo: 'Pedido nuevo', mensaje: 'Se registró el pedido PED-0006.', tipo: 'pedido_nuevo', leida: false, fecha: '2027-01-16T09:00:00.000Z' };
const simular = (cuerpo: unknown, estado = 200, headers?: HeadersInit) =>
  new Response(JSON.stringify(cuerpo), { status: estado, headers });

describe('NotificacionesService · contrato 14.1.3', () => {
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

  it('lista con filtros válidos sin credenciales ni titular en la URL y valida la forma de la respuesta', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => simular({ datos: [notificacion], paginacion: { pagina: 2, limite: 10, total: 11 }, no_leidas: 4 }));
    const api = TestBed.inject(NotificacionesService);
    const resultado = await api.listar({ pagina: 2, limite: 10, leida: false });
    expect(resultado).toEqual({ datos: [notificacion], paginacion: { pagina: 2, limite: 10, total: 11 }, no_leidas: 4 });
    const [url, opciones] = fetchDoble.mock.calls[0];
    expect(url).toBe('/api/notificaciones?pagina=2&limite=10&leida=false');
    expect(opciones?.headers).toEqual(expect.objectContaining({ Authorization: 'Bearer jwt-en-memoria' }));
    expect(await api.listar()).toEqual({ datos: [notificacion], paginacion: { pagina: 2, limite: 10, total: 11 }, no_leidas: 4 });
    expect(fetchDoble.mock.calls[1][0]).toBe('/api/notificaciones');
  });

  it('rechaza filtros fuera de rango sin llamar a la red', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch');
    const api = TestBed.inject(NotificacionesService);
    await expect(api.listar({ pagina: 0 })).rejects.toMatchObject({ estado: 400, codigo: 'entrada_invalida' });
    await expect(api.listar({ limite: 51 })).rejects.toMatchObject({ estado: 400, codigo: 'entrada_invalida' });
    await expect(api.listar({ limite: 0 })).rejects.toMatchObject({ estado: 400, codigo: 'entrada_invalida' });
    expect(fetchDoble).not.toHaveBeenCalled();
  });

  it('descarta una respuesta con forma inválida', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(simular({ datos: [{ ...notificacion, leida: 'no' }], paginacion: { pagina: 1, limite: 20, total: 1 }, no_leidas: 0 }));
    const api = TestBed.inject(NotificacionesService);
    await expect(api.listar()).rejects.toMatchObject({ estado: 503, codigo: 'respuesta_invalida' });
  });

  it('marcarLeida valida el ID, distingue la primera vez de la idempotente y conserva 404', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(simular({ notificacion, idempotente: false }))
      .mockResolvedValueOnce(simular({ notificacion: { ...notificacion, leida: true }, idempotente: true }))
      .mockResolvedValueOnce(simular({ error: 'no_encontrado' }, 404));
    const api = TestBed.inject(NotificacionesService);
    expect(await api.marcarLeida('6')).toEqual({ notificacion, idempotente: false });
    expect(fetchDoble.mock.calls[0][0]).toBe('/api/notificaciones/6/lectura');
    expect(fetchDoble.mock.calls[0][1]?.method).toBe('POST');
    expect((await api.marcarLeida('6')).idempotente).toBe(true);
    await expect(api.marcarLeida('6')).rejects.toMatchObject({ estado: 404, codigo: 'no_encontrado' });
    await expect(api.marcarLeida('../6')).rejects.toMatchObject({ estado: 400, codigo: 'entrada_invalida' });
    expect(fetchDoble).toHaveBeenCalledTimes(3);
  });

  it('marcarTodas devuelve el conteo real sin cuerpo en la solicitud', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(simular({ actualizadas: 5 }))
      .mockResolvedValueOnce(simular({ actualizadas: 0 }));
    const api = TestBed.inject(NotificacionesService);
    expect(await api.marcarTodas()).toEqual({ actualizadas: 5 });
    expect(fetchDoble.mock.calls[0][0]).toBe('/api/notificaciones/lectura');
    expect(fetchDoble.mock.calls[0][1]?.body).toBeUndefined();
    expect(await api.marcarTodas()).toEqual({ actualizadas: 0 });
  });

  it('401 invalida la sesión y 503 se distingue de la desconexión', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(simular({ error: 'no_disponible' }, 503))
      .mockRejectedValueOnce(new TypeError('offline'));
    const api = TestBed.inject(NotificacionesService);
    await expect(api.marcarTodas()).rejects.toMatchObject({ estado: 401, codigo: 'sesion_no_valida' });
    await expect(api.marcarTodas()).rejects.toMatchObject({ estado: 503, codigo: 'no_disponible' });
    await expect(api.marcarTodas()).rejects.toMatchObject({ estado: 0, codigo: 'sin_conexion' });
    expect(sesion.invalidar).toHaveBeenCalledOnce();
    expect(fetchDoble).toHaveBeenCalledTimes(3);
  });

  it('sin credencial rechaza antes de llamar a la red', async () => {
    credencialDoble.token = '';
    sesion.capturarCredencial.mockReturnValueOnce(null);
    const fetchDoble = vi.spyOn(globalThis, 'fetch');
    await expect(TestBed.inject(NotificacionesService).listar()).rejects.toMatchObject({ estado: 401, codigo: 'sesion_no_valida' });
    expect(fetchDoble).not.toHaveBeenCalled();
  });

  it('elimina por DELETE con la credencial del titular y valida la confirmación del servidor', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(simular({ eliminada: true }))
      .mockResolvedValueOnce(simular({ eliminada: false }));
    const api = TestBed.inject(NotificacionesService);
    await expect(api.eliminar('6')).resolves.toBeUndefined();
    expect(fetchDoble.mock.calls[0][0]).toBe('/api/notificaciones/6');
    expect(fetchDoble.mock.calls[0][1]).toEqual(expect.objectContaining({ method: 'DELETE', cache: 'no-store',
      headers: { Authorization: 'Bearer jwt-en-memoria' } }));
    expect(fetchDoble.mock.calls[0][1]?.body).toBeUndefined();
    await expect(api.eliminar('6')).rejects.toMatchObject({ estado: 503, codigo: 'respuesta_invalida' });
    await expect(api.eliminar('../6')).rejects.toMatchObject({ estado: 400, codigo: 'entrada_invalida' });
    expect(fetchDoble).toHaveBeenCalledTimes(2);
  });

  it('DELETE distingue 404, 401, 503 y fallo de red sin ocultar el error', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(simular({ error: 'no_encontrado' }, 404))
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(simular({ error: 'no_disponible' }, 503))
      .mockRejectedValueOnce(new TypeError('offline'));
    const api = TestBed.inject(NotificacionesService);
    await expect(api.eliminar('6')).rejects.toMatchObject({ estado: 404, codigo: 'no_encontrado' });
    await expect(api.eliminar('6')).rejects.toMatchObject({ estado: 401, codigo: 'sesion_no_valida' });
    expect(sesion.invalidar).toHaveBeenCalledOnce();
    await expect(api.eliminar('6')).rejects.toMatchObject({ estado: 503 });
    await expect(api.eliminar('6')).rejects.toMatchObject({ estado: 0, codigo: 'sin_conexion' });
    expect(fetchDoble).toHaveBeenCalledTimes(4);
  });
});
