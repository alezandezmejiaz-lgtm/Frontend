import { TestBed } from '@angular/core/testing';
import { SesionService } from '../acceso/sesion.service';
import {
  ProveedorPushAndroidPendienteFirebase, PushBeamsService, PUSH_BEAMS_COMPATIBLE, PUSH_BEAMS_INSTANCE_ID,
  PUSH_BEAMS_NATIVO, PUSH_BEAMS_SDK, usuarioDeToken, type ClientePush, type SdkPush,
} from './push-beams.service';

const codificar = (objeto: unknown) => btoa(JSON.stringify(objeto)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
const tokenBeams = (sub: unknown = 'usuario-opaco-7') => `${codificar({ alg: 'HS256' })}.${codificar({ sub })}.firma`;
const simular = (cuerpo: unknown, estado = 200) => new Response(JSON.stringify(cuerpo), { status: estado });

describe('PushBeamsService · avisos del dispositivo', () => {
  const credencialDoble = { token: 'jwt-en-memoria', generacion: 1 };
  const sesion = {
    capturarCredencial: vi.fn((): { token: string; generacion: number } | null => ({ ...credencialDoble })),
    credencialVigente: vi.fn((c: { token: string; generacion: number }) => c.token === credencialDoble.token && c.generacion === credencialDoble.generacion),
    invalidarSiVigente: vi.fn(() => true),
  };
  const cliente = {
    start: vi.fn(), setUserId: vi.fn(), stop: vi.fn(), getRegistrationState: vi.fn(),
  };
  const constructor = vi.fn();
  const sdk: SdkPush = {
    Client: class implements ClientePush {
      constructor(opciones: { instanceId: string }) { constructor(opciones); }
      start() { return cliente.start(); }
      setUserId(id: string, proveedor: { fetchToken(id: string): Promise<{ token: string }> }) { return cliente.setUserId(id, proveedor); }
      stop() { return cliente.stop(); }
      getRegistrationState() { return cliente.getRegistrationState(); }
    },
  };
  const cargarSdk = vi.fn(() => Promise.resolve(sdk));
  let permiso = 'default';

  function configurar(opciones: { instanceId?: string; nativo?: boolean; compatible?: boolean } = {}) {
    TestBed.configureTestingModule({
      providers: [
        { provide: SesionService, useValue: sesion },
        { provide: PUSH_BEAMS_INSTANCE_ID, useValue: opciones.instanceId ?? 'instancia-de-prueba' },
        { provide: PUSH_BEAMS_NATIVO, useValue: opciones.nativo ?? false },
        { provide: PUSH_BEAMS_SDK, useValue: cargarSdk },
        { provide: PUSH_BEAMS_COMPATIBLE, useValue: () => opciones.compatible ?? true },
      ],
    });
    return TestBed.inject(PushBeamsService);
  }

  beforeEach(() => {
    permiso = 'default';
    vi.stubGlobal('Notification', { get permission() { return permiso; } });
    credencialDoble.token = 'jwt-en-memoria';
    credencialDoble.generacion = 1;
    sesion.capturarCredencial.mockClear();
    sesion.invalidarSiVigente.mockClear().mockReturnValue(true);
    constructor.mockClear();
    cargarSdk.mockClear();
    cliente.start.mockReset().mockResolvedValue(undefined);
    cliente.setUserId.mockReset().mockResolvedValue(undefined);
    cliente.stop.mockReset().mockResolvedValue(undefined);
    cliente.getRegistrationState.mockReset().mockResolvedValue('PERMISSION_PROMPT_REQUIRED');
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it('sin instance id informa «no configurado» y no toca el SDK, el navegador ni la red', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch');
    const servicio = configurar({ instanceId: '' });
    expect(servicio.estado()).toBe('no_configurado');
    await servicio.iniciar();
    await servicio.activar();
    await servicio.desactivar();
    expect(servicio.estado()).toBe('no_configurado');
    expect(cargarSdk).not.toHaveBeenCalled();
    expect(fetchDoble).not.toHaveBeenCalled();
  });

  it('con instance id solo de espacios también queda desactivado', async () => {
    const servicio = configurar({ instanceId: '   ' });
    await servicio.activar();
    expect(servicio.estado()).toBe('no_configurado');
    expect(cargarSdk).not.toHaveBeenCalled();
  });

  it('un navegador no compatible queda «no disponible» sin cargar el SDK ni llamar a la red', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch');
    const servicio = configurar({ compatible: false });
    await servicio.iniciar();
    await servicio.activar();
    expect(servicio.estado()).toBe('no_disponible');
    expect(cargarSdk).not.toHaveBeenCalled();
    expect(fetchDoble).not.toHaveBeenCalled();
  });

  it('el adaptador de Android devuelve «no disponible» hasta que existan Firebase y el plugin nativo', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch');
    const servicio = configurar({ nativo: true });
    await servicio.iniciar();
    await servicio.activar();
    await servicio.desactivar();
    expect(servicio.estado()).toBe('no_disponible');
    expect(cargarSdk).not.toHaveBeenCalled();
    expect(fetchDoble).not.toHaveBeenCalled();
    const android = new ProveedorPushAndroidPendienteFirebase();
    expect(await android.iniciar()).toBe('no_disponible');
    expect(await android.activar()).toBe('no_disponible');
    expect(await android.desactivar()).toBe('no_disponible');
    expect(android.estado()).toBe('no_disponible');
  });

  it('iniciar no solicita permiso ni carga el SDK si el permiso aún no fue concedido', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch');
    const servicio = configurar();
    await servicio.iniciar();
    expect(servicio.estado()).toBe('inactivo');
    expect(cargarSdk).not.toHaveBeenCalled();
    expect(cliente.start).not.toHaveBeenCalled();
    expect(fetchDoble).not.toHaveBeenCalled();
  });

  it('iniciar con permiso ya concedido recupera el estado registrado sin pedir permiso', async () => {
    permiso = 'granted';
    cliente.getRegistrationState.mockResolvedValue('PERMISSION_GRANTED_REGISTERED_WITH_BEAMS');
    const servicio = configurar();
    await servicio.iniciar();
    expect(servicio.estado()).toBe('activo');
    expect(cliente.start).not.toHaveBeenCalled();
    permiso = 'denied';
    await servicio.iniciar();
    expect(servicio.estado()).toBe('bloqueado');
  });

  it('activar pide el token al Backend con el Bearer vigente, inicia el SDK y fija el usuario opaco del Backend', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch').mockResolvedValue(simular({ token: tokenBeams() }));
    const servicio = configurar();
    await servicio.iniciar();
    expect(cliente.start).not.toHaveBeenCalled();
    await servicio.activar();
    expect(servicio.estado()).toBe('activo');
    const [url, opciones] = fetchDoble.mock.calls[0];
    expect(url).toBe('/api/notificaciones/beams-token');
    expect(opciones?.headers).toEqual({ Authorization: 'Bearer jwt-en-memoria' });
    expect(constructor).toHaveBeenCalledWith({ instanceId: 'instancia-de-prueba' });
    expect(cliente.start).toHaveBeenCalledOnce();
    expect(fetchDoble.mock.invocationCallOrder[0]).toBeLessThan(cliente.start.mock.invocationCallOrder[0]);
    expect(cliente.setUserId).toHaveBeenCalledOnce();
    expect(cliente.setUserId.mock.calls[0][0]).toBe('usuario-opaco-7');
    const proveedor = cliente.setUserId.mock.calls[0][1] as { fetchToken(id: string): Promise<{ token: string }> };
    expect(await proveedor.fetchToken('usuario-opaco-7')).toEqual({ token: tokenBeams() });
    expect(fetchDoble).toHaveBeenCalledTimes(1);
    fetchDoble.mockResolvedValueOnce(simular({ token: tokenBeams() }));
    expect(await proveedor.fetchToken('usuario-opaco-7')).toEqual({ token: tokenBeams() });
    expect(fetchDoble).toHaveBeenCalledTimes(2);
  });

  it('503 push_no_configurado deja los avisos sin habilitar y nunca solicita el permiso del navegador', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(simular({ error: 'push_no_configurado' }, 503));
    const servicio = configurar();
    await servicio.activar();
    expect(servicio.estado()).toBe('pendiente_servidor');
    expect(cliente.start).not.toHaveBeenCalled();
    expect(cliente.setUserId).not.toHaveBeenCalled();
  });

  it('un permiso bloqueado por el navegador no llama a la red ni al SDK', async () => {
    permiso = 'denied';
    const fetchDoble = vi.spyOn(globalThis, 'fetch');
    const servicio = configurar();
    await servicio.activar();
    expect(servicio.estado()).toBe('bloqueado');
    expect(fetchDoble).not.toHaveBeenCalled();
    expect(cliente.start).not.toHaveBeenCalled();
  });

  it('si el usuario rechaza el permiso durante la activación queda bloqueado sin fijar usuario', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(simular({ token: tokenBeams() }));
    cliente.start.mockImplementation(async () => { permiso = 'denied'; throw new Error('permiso_denegado'); });
    const servicio = configurar();
    await servicio.activar();
    expect(servicio.estado()).toBe('bloqueado');
    expect(cliente.setUserId).not.toHaveBeenCalled();
  });

  it('un error del SDK tras iniciar queda en error y deshace el registro anónimo del dispositivo', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(simular({ token: tokenBeams() }));
    cliente.setUserId.mockRejectedValue(new Error('fallo_beams'));
    const servicio = configurar();
    await servicio.activar();
    expect(servicio.estado()).toBe('error');
    expect(cliente.stop).toHaveBeenCalledOnce();
  });

  it('errores de red, respuestas inválidas y tokens sin usuario terminan en error sin iniciar el SDK', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce(simular({ token: 7 }))
      .mockResolvedValueOnce(simular({ token: 'no-es-jwt' }))
      .mockResolvedValueOnce(simular({ error: 'otro' }, 500));
    const servicio = configurar();
    for (let intento = 0; intento < 4; intento++) {
      await servicio.activar();
      expect(servicio.estado()).toBe('error');
    }
    expect(fetchDoble).toHaveBeenCalledTimes(4);
    expect(cliente.start).not.toHaveBeenCalled();
  });

  it('401 invalida la sesión y no inicia el SDK', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 401 }));
    const servicio = configurar();
    await servicio.activar();
    expect(sesion.invalidarSiVigente).toHaveBeenCalledOnce();
    expect(servicio.estado()).toBe('error');
    expect(cliente.start).not.toHaveBeenCalled();
  });

  it('sin credencial no llama a la red', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch');
    sesion.capturarCredencial.mockReturnValueOnce(null);
    const servicio = configurar();
    await servicio.activar();
    expect(servicio.estado()).toBe('error');
    expect(fetchDoble).not.toHaveBeenCalled();
  });

  it('desactivar detiene el dispositivo en Beams y permite volver a activar; es inocuo sin activación previa', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => simular({ token: tokenBeams() }));
    const servicio = configurar();
    await servicio.desactivar();
    expect(cliente.stop).not.toHaveBeenCalled();
    expect(servicio.estado()).toBe('inactivo');
    await servicio.activar();
    expect(servicio.estado()).toBe('activo');
    await servicio.desactivar();
    expect(cliente.stop).toHaveBeenCalledOnce();
    expect(servicio.estado()).toBe('inactivo');
    await servicio.activar();
    expect(servicio.estado()).toBe('activo');
    expect(constructor).toHaveBeenCalledTimes(2);
  });

  it('si desactivar falla informa error y conserva el cliente para reintentar', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => simular({ token: tokenBeams() }));
    const servicio = configurar();
    await servicio.activar();
    cliente.stop.mockRejectedValueOnce(new Error('sin_red'));
    await servicio.desactivar();
    expect(servicio.estado()).toBe('error');
    await servicio.desactivar();
    expect(cliente.stop).toHaveBeenCalledTimes(2);
    expect(servicio.estado()).toBe('inactivo');
  });

  it('si la sesión cambia durante la activación se limpia el dispositivo', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => simular({ token: tokenBeams() }));
    cliente.setUserId.mockImplementation(async () => { credencialDoble.generacion = 2; });
    const servicio = configurar();
    await servicio.activar();
    expect(cliente.stop).toHaveBeenCalledOnce();
    expect(servicio.estado()).toBe('inactivo');
  });

  it('usuarioDeToken solo acepta un JWT con sub textual y acotado', () => {
    expect(usuarioDeToken(tokenBeams('abc-1'))).toBe('abc-1');
    expect(() => usuarioDeToken('a.b')).toThrow();
    expect(() => usuarioDeToken(tokenBeams(12))).toThrow();
    expect(() => usuarioDeToken(tokenBeams(''))).toThrow();
    expect(() => usuarioDeToken(tokenBeams('a b'))).toThrow();
    expect(() => usuarioDeToken('a.%%%.c')).toThrow();
  });
});
