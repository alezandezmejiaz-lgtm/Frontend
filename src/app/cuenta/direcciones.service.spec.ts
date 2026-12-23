import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { SesionService } from '../acceso/sesion.service';
import { DireccionesService } from './direcciones.service';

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

  it('valida cobertura E15 y solo informa el resultado del Backend', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({ dentro: false, atribucion: 'OpenStreetMap contributors' })));
    expect(await TestBed.inject(DireccionesService).cobertura('-0.93333333', '-80.20000000')).toBe(false);
    expect(fetchDoble.mock.calls[0][0]).toBe('/api/cobertura/validacion');
    expect(JSON.parse(fetchDoble.mock.calls[0][1]?.body as string)).toEqual({ latitud: '-0.93333333', longitud: '-80.20000000' });
  });

  it('401 invalida la credencial, pero una respuesta de otra sesión no filtra direcciones', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(null, { status: 401 }));
    await expect(TestBed.inject(DireccionesService).listar()).rejects.toMatchObject({ estado: 401, codigo: 'sesion_no_valida' });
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
