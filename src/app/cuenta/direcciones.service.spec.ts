import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { SesionService } from '../acceso/sesion.service';
import { DireccionError, DireccionesService, LIMITE_DIRECCIONES, coordenadaValida, fueraDeRangoEcuador, mensajeErrorDireccion } from './direcciones.service';

describe('DireccionesService', () => {
  const credencial = { token: 'token-prueba', generacion: 1 };
  const sesion = {
    capturarCredencial: vi.fn(() => credencial), credencialVigente: vi.fn(() => true), invalidarSiVigente: vi.fn(() => true),
  };
  const direccion = { id_direccion: '4', direccion: 'Calle Central', referencia: null, latitud: '-0.93333333', longitud: '-80.20000000', principal: true };
  beforeEach(() => TestBed.configureTestingModule({ providers: [{ provide: SesionService, useValue: sesion }] }));
  afterEach(() => { vi.restoreAllMocks(); sesion.invalidarSiVigente.mockClear(); sesion.credencialVigente.mockReturnValue(true); });

  it('consulta solo direcciones de la sesión y realiza POST/PATCH/DELETE, sin token en URL', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({ direcciones: [direccion], total: 1 })))
      .mockResolvedValueOnce(new Response(JSON.stringify(direccion), { status: 201 }))
      .mockResolvedValueOnce(new Response(JSON.stringify(direccion)))
      .mockResolvedValueOnce(new Response(JSON.stringify({ ...direccion, principal: true })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ eliminada: true })));
    const api = TestBed.inject(DireccionesService);
    expect(await api.listar()).toEqual([direccion]);
    await api.guardar({ direccion: direccion.direccion, referencia: null, latitud: direccion.latitud, longitud: direccion.longitud, principal: false });
    await api.guardar({ direccion: direccion.direccion, referencia: null, latitud: direccion.latitud, longitud: direccion.longitud, principal: false }, '4');
    await api.marcarPrincipal('4');
    await api.eliminar('4');
    expect(fetchDoble.mock.calls.map(([url]) => url)).toEqual([
      '/api/usuarios/direcciones', '/api/usuarios/direcciones', '/api/usuarios/direcciones/4',
      '/api/usuarios/direcciones/4', '/api/usuarios/direcciones/4',
    ]);
    expect(fetchDoble.mock.calls.map(([, opciones]) => opciones?.method)).toEqual([undefined, 'POST', 'PATCH', 'PATCH', 'DELETE']);
    expect(fetchDoble.mock.calls[0][1]?.headers).toEqual({ Authorization: 'Bearer token-prueba' });
    expect(JSON.parse(fetchDoble.mock.calls[3][1]?.body as string)).toEqual({ principal: true });
  });

  it('el límite de direcciones es el del Backend: cinco', () => {
    expect(LIMITE_DIRECCIONES).toBe(5);
  });

  it('valida el formato y los límites de las coordenadas', () => {
    expect(coordenadaValida('-0.93333333', 90)).toBe(true);
    expect(coordenadaValida('-80.2', 180)).toBe(true);
    for (const valor of ['', 'abc', '91', '-90.5', '1.123456789', '1e3', ' 1']) expect(coordenadaValida(valor, 90)).toBe(false);
    expect(coordenadaValida('181', 180)).toBe(false);
  });

  it('el rango de Ecuador es solo una ayuda: Junín y Galápagos están dentro; Madrid, Bogotá y valores inválidos no avisan o sí según corresponda', () => {
    expect(fueraDeRangoEcuador('-0.93440000', '-80.21280000')).toBe(false);
    expect(fueraDeRangoEcuador('-0.74', '-90.31')).toBe(false);
    expect(fueraDeRangoEcuador('40.41680000', '-3.70380000')).toBe(true);
    expect(fueraDeRangoEcuador('4.71100000', '-74.07210000')).toBe(true);
    expect(fueraDeRangoEcuador('-0.9', '10')).toBe(true);
    expect(fueraDeRangoEcuador('', '')).toBe(false);
    expect(fueraDeRangoEcuador('abc', '-80')).toBe(false);
    expect(fueraDeRangoEcuador('95', '-80')).toBe(false);
  });

  it.each([
    [400, 'entrada_invalida', 'Revise la dirección y las coordenadas'],
    [401, 'sesion_no_valida', 'La sesión venció'],
    [403, 'sin_permiso', 'no tiene permiso'],
    [404, 'no_encontrado', 'ya no está disponible'],
    [409, 'limite_direcciones', 'límite de 5 direcciones'],
    [409, 'direccion_en_uso', 'utilizada por un pedido'],
    [409, 'conflicto', 'La dirección cambió'],
    [409, 'otro_conflicto', 'La dirección cambió'],
    [422, 'fuera_de_cobertura', 'fuera de la cobertura de domicilio de Junín'],
    [422, 'direccion_sin_ubicacion', 'no tiene ubicación'],
    [409, 'cobertura_no_configurada', 'aún no está configurada'],
    [429, 'demasiados_intentos', 'Demasiadas solicitudes'],
    [429, 'otro', 'Demasiadas solicitudes'],
    [0, 'sin_conexion', 'Sin conexión'],
    [0, 'sesion_reemplazada', 'La sesión cambió'],
    [503, 'no_disponible', 'no está disponible'],
    [422, 'otro_422', 'fuera de la cobertura'],
  ])('traduce el error %i %s a un mensaje en español', (estado, codigo, texto) => {
    expect(mensajeErrorDireccion(new DireccionError(estado, codigo))).toContain(texto);
  });

  it('un error que no es de direcciones usa el mensaje genérico', () => {
    expect(mensajeErrorDireccion(new Error('x'))).toBe('No se pudo gestionar la dirección. Vuelva a intentarlo.');
  });

  it('valida cobertura E15 y solo informa el resultado del Backend', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({ dentro: false, atribucion: 'OpenStreetMap contributors' })));
    expect(await TestBed.inject(DireccionesService).cobertura('-0.93333333', '-80.20000000')).toBe(false);
    expect(fetchDoble.mock.calls[0][0]).toBe('/api/cobertura/validacion');
    expect(JSON.parse(fetchDoble.mock.calls[0][1]?.body as string)).toEqual({ latitud: '-0.93333333', longitud: '-80.20000000' });
  });

  it('acepta un DELETE 204 sin cuerpo como eliminación exitosa', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(null, { status: 204 }));
    await expect(TestBed.inject(DireccionesService).eliminar('4')).resolves.toBeUndefined();
    expect(fetchDoble.mock.calls[0][1]?.method).toBe('DELETE');
  });

  it('rechaza respuestas 200 sin objeto en las demás operaciones y en DELETE', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(null, { status: 200 }));
    const api = TestBed.inject(DireccionesService);
    const datos = { direccion: direccion.direccion, referencia: null, latitud: direccion.latitud, longitud: direccion.longitud, principal: false };
    for (const operacion of [() => api.listar(), () => api.guardar(datos), () => api.marcarPrincipal('4'), () => api.cobertura('-0.93333333', '-80.20000000'), () => api.eliminar('4')]) {
      await expect(operacion()).rejects.toMatchObject({ estado: 503, codigo: 'respuesta_invalida' });
    }
  });

  it('401 invalida la credencial, pero una respuesta de otra sesión no filtra direcciones', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(null, { status: 401 }));
    await expect(TestBed.inject(DireccionesService).listar()).rejects.toMatchObject({ estado: 401, codigo: 'sesion_no_valida' });
    expect(sesion.invalidarSiVigente).toHaveBeenCalledOnce();
  });

  it('un DELETE 401 sigue invalidando la credencial', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(null, { status: 401 }));
    await expect(TestBed.inject(DireccionesService).eliminar('4')).rejects.toMatchObject({ estado: 401, codigo: 'sesion_no_valida' });
    expect(sesion.invalidarSiVigente).toHaveBeenCalledOnce();
  });

  it('rechaza IDs no válidos, errores 409 y listas mal formadas', async () => {
    const api = TestBed.inject(DireccionesService);
    await expect(api.eliminar('../4')).rejects.toMatchObject({ estado: 400 });
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({ error: 'direccion_en_uso' }), { status: 409 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ direcciones: [direccion], total: 2 })));
    await expect(api.eliminar('4')).rejects.toMatchObject({ estado: 409, codigo: 'direccion_en_uso' });
    await expect(api.listar()).rejects.toMatchObject({ estado: 503, codigo: 'respuesta_invalida' });
  });
});
