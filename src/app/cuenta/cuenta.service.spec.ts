import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { SesionService } from '../acceso/sesion.service';

describe('SesionService (Mi cuenta)', () => {
  beforeEach(() => TestBed.configureTestingModule({}));
  afterEach(() => vi.restoreAllMocks());

  it('consulta y modifica con Bearer sin enviar el correo', async () => {
    const fetchEspia = vi.spyOn(globalThis, 'fetch');
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ token: 'token-prueba' }), { status: 200 }));
    const sesion = TestBed.inject(SesionService);
    await sesion.iniciar('ejemplo@test.local', 'clave');
    const perfil = { id_usuario: '1', nombre_completo: 'Ana', telefono: '0999999999', correo: 'ana@test.local', rol: 'Usuario' };
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify(perfil), { status: 200 }));
    expect(await sesion.consultarCuenta()).toEqual(perfil);
    expect(fetchEspia.mock.calls[1][1]).toEqual(expect.objectContaining({ headers: { Authorization: 'Bearer token-prueba' } }));
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ id_usuario: '1', nombre_completo: 'Ana', telefono: '0999999999', rol: 'Usuario' }), { status: 200 }));
    expect(await sesion.actualizarCuenta({ telefono: '0999999999' })).toMatchObject({ nombre_completo: 'Ana', telefono: '0999999999' });
    expect(fetchEspia).toHaveBeenLastCalledWith('/api/usuarios/perfil', expect.objectContaining({ method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-prueba' }, body: JSON.stringify({ telefono: '0999999999' }) }));
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });

  it('rechaza un GET sin los datos personales autorizados y acepta teléfono nulo', async () => {
    const fetchEspia = vi.spyOn(globalThis, 'fetch');
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ token: 'token-prueba' }), { status: 200 }));
    const sesion = TestBed.inject(SesionService);
    await sesion.iniciar('ejemplo@test.local', 'clave');
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ rol: 'Usuario' }), { status: 200 }));
    await expect(sesion.consultarCuenta()).rejects.toMatchObject({ estado: 503, codigo: 'respuesta_invalida' });
    const perfil = { id_usuario: '1', rol: 'Usuario', nombre_completo: 'Ana', telefono: null, correo: 'ana@test.local' };
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify(perfil), { status: 200 }));
    expect(await sesion.consultarCuenta()).toEqual(perfil);
  });

  it('401 del perfil invalida solo la sesión que inició la solicitud', async () => {
    const fetchEspia = vi.spyOn(globalThis, 'fetch');
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ token: 'anterior' }), { status: 200 }));
    const sesion = TestBed.inject(SesionService);
    await sesion.iniciar('ejemplo@test.local', 'clave');
    let responder!: (respuesta: Response) => void;
    fetchEspia.mockImplementationOnce(() => new Promise<Response>((resolve) => { responder = resolve; }));
    const anterior = sesion.consultarCuenta();
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ token: 'nuevo' }), { status: 200 }));
    await sesion.iniciar('otro@test.local', 'clave');
    responder(new Response(JSON.stringify({ error: 'sesion_no_valida' }), { status: 401 }));
    await expect(anterior).rejects.toMatchObject({ estado: 401, codigo: 'sesion_reemplazada' });
    expect(sesion.credencial).toBe('nuevo');
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'sesion_no_valida' }), { status: 401 }));
    await expect(sesion.consultarCuenta()).rejects.toMatchObject({ estado: 401 });
    expect(sesion.credencial).toBeNull();
  });

  it('no confirma un cambio de contraseña con respuesta incompleta ni cierra la sesión', async () => {
    const fetchEspia = vi.spyOn(globalThis, 'fetch');
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ token: 'token-prueba' }), { status: 200 }));
    const sesion = TestBed.inject(SesionService);
    await sesion.iniciar('ejemplo@test.local', 'clave');
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ actualizada: false }), { status: 200 }));
    await expect(sesion.cambiarContrasena({ contrasena_actual: 'clave', contrasena_nueva: 'clave-nueva-segura' })).rejects.toMatchObject({ estado: 503, codigo: 'respuesta_invalida' });
    expect(sesion.credencial).toBe('token-prueba');
    expect(sesion.tomarAvisoCambioContrasena()).toBe(false);
  });

  it('solicita y verifica el correo con cuerpos cerrados, Bearer y perfil en memoria sin persistir secretos', async () => {
    const fetchEspia = vi.spyOn(globalThis, 'fetch');
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ token: 'token-prueba' }), { status: 200 }));
    const sesion = TestBed.inject(SesionService);
    await sesion.iniciar('ana@test.local', 'clave');
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ id_usuario: '1', rol: 'Usuario', nombre_completo: 'Ana', telefono: null, correo: 'ana@test.local' }), { status: 200 }));
    await sesion.consultarCuenta();
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ solicitud: 'solicitud-firmada', expira_en_segundos: 900 }), { status: 202 }));
    expect(await sesion.solicitarCambioCorreo({ correo_nuevo: 'nuevo@test.local', contrasena: 'clave-actual' })).toEqual({ solicitud: 'solicitud-firmada', expira_en_segundos: 900 });
    expect(fetchEspia).toHaveBeenLastCalledWith('/api/usuarios/perfil/correo/solicitud', expect.objectContaining({
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-prueba' },
      body: JSON.stringify({ correo_nuevo: 'nuevo@test.local', contrasena: 'clave-actual' }),
    }));
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ correo: 'nuevo@test.local' }), { status: 200 }));
    expect(await sesion.verificarCambioCorreo({ solicitud: 'solicitud-firmada', codigo: '123456' })).toBe('nuevo@test.local');
    expect(fetchEspia).toHaveBeenLastCalledWith('/api/usuarios/perfil/correo/verificacion', expect.objectContaining({
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-prueba' },
      body: JSON.stringify({ solicitud: 'solicitud-firmada', codigo: '123456' }),
    }));
    expect(sesion.cuentaActual()?.correo).toBe('nuevo@test.local');
    expect(sesion.credencial).toBe('token-prueba');
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });

  it('rechaza respuestas incompletas y no actualiza el correo en memoria', async () => {
    const fetchEspia = vi.spyOn(globalThis, 'fetch');
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ token: 'token-prueba' }), { status: 200 }));
    const sesion = TestBed.inject(SesionService);
    await sesion.iniciar('ana@test.local', 'clave');
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ solicitud: '' }), { status: 202 }));
    await expect(sesion.solicitarCambioCorreo({ correo_nuevo: 'nuevo@test.local', contrasena: 'clave' })).rejects.toMatchObject({ estado: 503, codigo: 'respuesta_invalida' });
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ correo: null }), { status: 200 }));
    await expect(sesion.verificarCambioCorreo({ solicitud: 's', codigo: '123456' })).rejects.toMatchObject({ estado: 503, codigo: 'respuesta_invalida' });
    expect(sesion.cuentaActual()).toBeNull();
  });

  it('respeta Retry-After y un 401 invalida solo la sesión iniciadora', async () => {
    const fetchEspia = vi.spyOn(globalThis, 'fetch');
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ token: 'token-prueba' }), { status: 200 }));
    const sesion = TestBed.inject(SesionService);
    await sesion.iniciar('ana@test.local', 'clave');
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'demasiados_intentos' }), { status: 429, headers: { 'Retry-After': '42' } }));
    await expect(sesion.solicitarCambioCorreo({ correo_nuevo: 'nuevo@test.local', contrasena: 'clave' })).rejects.toMatchObject({ estado: 429, reintentarEnSegundos: 42 });
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'sesion_no_valida' }), { status: 401 }));
    await expect(sesion.verificarCambioCorreo({ solicitud: 's', codigo: '123456' })).rejects.toMatchObject({ estado: 401 });
    expect(sesion.credencial).toBeNull();
  });
});
