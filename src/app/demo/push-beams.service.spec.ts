import { TestBed } from '@angular/core/testing';
import { SesionService } from '../acceso/sesion.service';
import {
  ProveedorPushAndroid, PushBeamsService, PUSH_ANDROID_HTTP, PUSH_ANDROID_PLATAFORMA, PUSH_ANDROID_PLUGIN, PUSH_BEAMS_COMPATIBLE, PUSH_BEAMS_ESPERAR, PUSH_BEAMS_INSTANCE_ID,
  PUSH_BEAMS_NATIVO, PUSH_BEAMS_SDK, usuarioDeToken, type ClienteHttpPush, type ClientePush, type PluginPushAndroid, type SdkPush,
} from './push-beams.service';

const pluginNativo = vi.hoisted(() => ({
  checkPermissions: vi.fn(), requestPermissions: vi.fn(), register: vi.fn(), unregister: vi.fn(), addListener: vi.fn(),
}));

vi.mock('@capacitor/push-notifications', () => ({
  PushNotifications: new Proxy(pluginNativo, {
    get(objetivo, propiedad, receptor) {
      if (propiedad === 'then') throw new Error('PushNotifications.then() is not implemented on android');
      return Reflect.get(objetivo, propiedad, receptor);
    },
  }),
}));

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
  const esperar = vi.fn<(milisegundos: number) => Promise<void>>().mockResolvedValue(undefined);
  let permiso = 'default';
  const oyentes = new Map<string, (dato: unknown) => void>();
  const plugin = {
    emitirAlRegistrar: true,
    fallaRetirada: false,
    retiradas: vi.fn(),
    checkPermissions: vi.fn(),
    requestPermissions: vi.fn(),
    register: vi.fn(),
    unregister: vi.fn(),
    addListener: vi.fn(),
    emitir: (evento: string, dato: unknown) => oyentes.get(evento)?.(dato),
  };
  const cargarPlugin = vi.fn(() => Promise.resolve(plugin as unknown as PluginPushAndroid));
  const http = { request: vi.fn<ClienteHttpPush['request']>() };

  function configurar(opciones: { instanceId?: string; nativo?: boolean; compatible?: boolean; android?: boolean } = {}) {
    TestBed.configureTestingModule({
      providers: [
        { provide: SesionService, useValue: sesion },
        { provide: PUSH_BEAMS_INSTANCE_ID, useValue: opciones.instanceId ?? 'instancia-de-prueba' },
        { provide: PUSH_BEAMS_NATIVO, useValue: opciones.nativo ?? false },
        { provide: PUSH_ANDROID_PLATAFORMA, useValue: () => opciones.android ?? false },
        { provide: PUSH_ANDROID_PLUGIN, useValue: cargarPlugin },
        { provide: PUSH_ANDROID_HTTP, useValue: http },
        { provide: PUSH_BEAMS_SDK, useValue: cargarSdk },
        { provide: PUSH_BEAMS_ESPERAR, useValue: esperar },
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
    esperar.mockReset().mockResolvedValue(undefined);
    cliente.start.mockReset().mockResolvedValue(undefined);
    cliente.setUserId.mockReset().mockResolvedValue(undefined);
    cliente.stop.mockReset().mockResolvedValue(undefined);
    cliente.getRegistrationState.mockReset().mockResolvedValue('PERMISSION_PROMPT_REQUIRED');
    oyentes.clear();
    cargarPlugin.mockClear();
    http.request.mockReset().mockResolvedValue({ status: 200, data: { id: 'dispositivo-1' } });
    plugin.emitirAlRegistrar = true;
    plugin.fallaRetirada = false;
    plugin.retiradas.mockReset();
    plugin.checkPermissions.mockReset().mockResolvedValue({ receive: 'prompt' });
    plugin.requestPermissions.mockReset().mockResolvedValue({ receive: 'granted' });
    plugin.unregister.mockReset().mockResolvedValue(undefined);
    plugin.addListener.mockReset().mockImplementation(async (evento: string, respuesta: (dato: unknown) => void) => {
      oyentes.set(evento, respuesta);
      return { remove: async () => { plugin.retiradas(evento); if (plugin.fallaRetirada) throw new Error('no_retirada'); } };
    });
    plugin.register.mockReset().mockImplementation(async () => {
      if (plugin.emitirAlRegistrar) plugin.emitir('registration', { value: 'token-fcm-de-prueba' });
    });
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

  it('en una plataforma nativa que no es Android el adaptador queda «no disponible» sin cargar el plugin ni llamar a la red', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch');
    const servicio = configurar({ nativo: true, android: false });
    await servicio.iniciar();
    await servicio.activar();
    await servicio.desactivar();
    expect(servicio.estado()).toBe('no_disponible');
    expect(cargarSdk).not.toHaveBeenCalled();
    expect(cargarPlugin).not.toHaveBeenCalled();
    expect(fetchDoble).not.toHaveBeenCalled();
  });

  it('el adaptador de Android sin instance id queda «no configurado» y no carga el plugin', async () => {
    const android = new ProveedorPushAndroid('  ', () => true, cargarPlugin, http);
    expect(android.estado()).toBe('no_configurado');
    expect(await android.iniciar()).toBe('no_configurado');
    expect(await android.activar(async () => tokenBeams())).toBe('no_configurado');
    expect(await android.desactivar()).toBe('no_configurado');
    expect(cargarPlugin).not.toHaveBeenCalled();
  });

  describe('adaptador Android con el plugin de notificaciones', () => {
    const base = 'https://instancia-de-prueba.pushnotifications.pusher.com/device_api/v1/instances/instancia-de-prueba';
    let peticiones: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
      peticiones = vi.spyOn(globalThis, 'fetch').mockImplementation(async (entrada: RequestInfo | URL) => {
        if (entrada === '/api/notificaciones/beams-token') return simular({ token: tokenBeams() });
        throw new Error('fetch_hacia_beams_prohibido');
      });
      http.request.mockImplementation(async (opciones) => {
        if (opciones.url === `${base}/devices/fcm` && opciones.method === 'POST') return { status: 200, data: { id: 'dispositivo-1' } };
        if (opciones.url === `${base}/devices/fcm/dispositivo-1/user` && opciones.method === 'PUT') return { status: 200, data: {} };
        if (opciones.url === `${base}/devices/fcm/dispositivo-1` && opciones.method === 'DELETE') return { status: 204, data: {} };
        throw new Error('ruta_no_esperada');
      });
    });

    it('iniciar solo consulta el permiso sin solicitarlo ni registrar ni usar la red', async () => {
      const fetchDoble = vi.spyOn(globalThis, 'fetch');
      const servicio = configurar({ nativo: true, android: true });
      expect(servicio.estado()).toBe('inactivo');
      await servicio.iniciar();
      expect(servicio.estado()).toBe('inactivo');
      expect(plugin.checkPermissions).toHaveBeenCalledOnce();
      expect(plugin.requestPermissions).not.toHaveBeenCalled();
      expect(plugin.register).not.toHaveBeenCalled();
      expect(fetchDoble).not.toHaveBeenCalled();
      plugin.checkPermissions.mockResolvedValue({ receive: 'denied' });
      await servicio.iniciar();
      expect(servicio.estado()).toBe('bloqueado');
    });

    it('un fallo al consultar el permiso en iniciar deja el estado inactivo', async () => {
      plugin.checkPermissions.mockRejectedValue(new Error('plugin'));
      const servicio = configurar({ nativo: true, android: true });
      await servicio.iniciar();
      expect(servicio.estado()).toBe('inactivo');
    });

    it('activar con permiso concedido registra en Beams y asocia con el token del Backend en orden', async () => {
      const consola = vi.spyOn(console, 'log');
      plugin.checkPermissions.mockResolvedValue({ receive: 'prompt' });
      const servicio = configurar({ nativo: true, android: true });
      await servicio.activar();
      expect(servicio.estado()).toBe('activo');
      expect(plugin.requestPermissions).toHaveBeenCalledOnce();
      expect(plugin.addListener.mock.calls.map((c) => c[0])).toEqual(['registration', 'registrationError']);
      expect(plugin.register).toHaveBeenCalledOnce();
      expect(plugin.addListener.mock.invocationCallOrder[1]).toBeLessThan(plugin.register.mock.invocationCallOrder[0]);
      expect(http.request.mock.calls.map(([opciones]) => opciones.url)).toEqual([`${base}/devices/fcm`, `${base}/devices/fcm/dispositivo-1/user`]);
      expect(peticiones.mock.calls.map((llamada: Parameters<typeof fetch>) => llamada[0])).toEqual(['/api/notificaciones/beams-token']);
      expect(http.request.mock.invocationCallOrder[0]).toBeLessThan(peticiones.mock.invocationCallOrder[0]);
      expect(peticiones.mock.invocationCallOrder[0]).toBeLessThan(http.request.mock.invocationCallOrder[1]);
      expect(http.request.mock.calls[0][0]).toEqual({ url: `${base}/devices/fcm`, method: 'POST', headers: { 'Content-Type': 'application/json' }, data: { token: 'token-fcm-de-prueba', metadata: { sdkVersion: 'capacitor-1' } }, connectTimeout: 10000, readTimeout: 10000 });
      expect(http.request.mock.calls[1][0]).toEqual({ url: `${base}/devices/fcm/dispositivo-1/user`, method: 'PUT', headers: { Authorization: `Bearer ${tokenBeams()}` }, connectTimeout: 10000, readTimeout: 10000 });
      expect(JSON.stringify(consola.mock.calls)).not.toContain('token-fcm-de-prueba');
      expect(JSON.stringify(consola.mock.calls)).not.toContain(tokenBeams());
      expect(cargarSdk).not.toHaveBeenCalled();
      expect(cliente.start).not.toHaveBeenCalled();
    });

    it('con el permiso ya concedido no vuelve a solicitarlo', async () => {
      plugin.checkPermissions.mockResolvedValue({ receive: 'granted' });
      const servicio = configurar({ nativo: true, android: true });
      await servicio.activar();
      expect(plugin.requestPermissions).not.toHaveBeenCalled();
      expect(servicio.estado()).toBe('activo');
    });

    it('un registro Beams 400 termina en error sin asociar el usuario', async () => {
      http.request.mockResolvedValue({ status: 400, data: { error: 'InvalidToken' } });
      const servicio = configurar({ nativo: true, android: true });
      await servicio.activar();
      expect(servicio.estado()).toBe('error');
      expect(http.request).toHaveBeenCalledOnce();
      expect(peticiones).not.toHaveBeenCalled();
      expect(plugin.retiradas).toHaveBeenCalledTimes(2);
    });

    it.each([401, 403])('un %i al asociar no activa el dispositivo y permite desvincularlo', async (estado) => {
      http.request.mockImplementation(async (opciones) => {
        if (opciones.method === 'POST') return { status: 200, data: { id: 'dispositivo-1' } };
        if (opciones.method === 'PUT') return { status: estado, data: {} };
        return { status: 204, data: {} };
      });
      const servicio = configurar({ nativo: true, android: true });
      await servicio.activar();
      expect(servicio.estado()).toBe('error');
      await servicio.desactivar();
      expect(http.request.mock.calls.some(([opciones]) => opciones.method === 'DELETE')).toBe(true);
      expect(plugin.unregister).toHaveBeenCalledOnce();
    });

    it('503 push_no_configurado desde el Backend deja pendiente y desvincula al desactivar', async () => {
      peticiones.mockImplementation(async (url: string) => {
        if (url === '/api/notificaciones/beams-token') return simular({ error: 'push_no_configurado' }, 503);
        throw new Error('fetch_hacia_beams_prohibido');
      });
      const servicio = configurar({ nativo: true, android: true });
      await servicio.activar();
      expect(servicio.estado()).toBe('pendiente_servidor');
      expect(http.request.mock.calls.some(([opciones]) => opciones.method === 'PUT')).toBe(false);
      await servicio.desactivar();
      expect(http.request.mock.calls.some(([opciones]) => opciones.method === 'DELETE')).toBe(true);
    });

    it('configura ambos tiempos a 10 s y un timeout nativo no activa el dispositivo', async () => {
      http.request.mockRejectedValueOnce(new Error('timeout'));
      const servicio = configurar({ nativo: true, android: true });
      await servicio.activar();
      expect(servicio.estado()).toBe('error');
      expect(http.request.mock.calls[0][0]).toMatchObject({ connectTimeout: 10000, readTimeout: 10000 });
      expect(peticiones).not.toHaveBeenCalled();
    });

    it('rotar token FCM registra y asocia una sola vez sin multiplicar escuchas', async () => {
      let contador = 0;
      http.request.mockImplementation(async (opciones) => {
        if (opciones.method === 'POST') return { status: 200, data: { id: `dispositivo-${++contador}` } };
        return { status: opciones.method === 'DELETE' ? 204 : 200, data: {} };
      });
      const servicio = configurar({ nativo: true, android: true });
      await servicio.activar();
      plugin.checkPermissions.mockResolvedValue({ receive: 'granted' });
      plugin.emitir('registration', { value: 'token-fcm-rotado' });
      await vi.waitFor(() => expect(http.request.mock.calls.filter(([opciones]) => opciones.method === 'PUT')).toHaveLength(2));
      const registros = http.request.mock.calls.filter(([opciones]) => opciones.method === 'POST');
      expect(registros).toHaveLength(2);
      expect(registros[1][0].data).toEqual({ token: 'token-fcm-rotado', metadata: { sdkVersion: 'capacitor-1' } });
      expect(plugin.addListener).toHaveBeenCalledTimes(2);
      await servicio.desactivar();
      expect(http.request.mock.calls.filter(([opciones]) => opciones.method === 'DELETE')).toHaveLength(2);
    });

    it('desactivar sin id re-registra de forma idempotente y borra el dispositivo', async () => {
      const android = new ProveedorPushAndroid('instancia-de-prueba', () => true, cargarPlugin, http);
      const solicitud = vi.fn(async () => tokenBeams());
      let registros = 0;
      http.request.mockImplementation(async (opciones) => {
        if (opciones.method === 'POST') {
          if (++registros === 1) throw new Error('sin_red');
          return { status: 200, data: { id: 'dispositivo-1' } };
        }
        return { status: 204, data: {} };
      });
      expect(await android.activar(solicitud)).toBe('error');
      expect(await android.desactivar()).toBe('inactivo');
      expect(registros).toBe(2);
      expect(http.request.mock.calls.some(([opciones]) => opciones.method === 'DELETE')).toBe(true);
      expect(plugin.unregister).toHaveBeenCalledOnce();
    });

    it('no persiste token FCM, token Beams ni id en almacenamiento del dispositivo', async () => {
      const local = vi.spyOn(localStorage, 'setItem');
      const sesionWeb = vi.spyOn(sessionStorage, 'setItem');
      const abrir = vi.fn();
      vi.stubGlobal('indexedDB', { open: abrir });
      const servicio = configurar({ nativo: true, android: true });
      await servicio.activar();
      await servicio.desactivar();
      expect(local).not.toHaveBeenCalled();
      expect(sesionWeb).not.toHaveBeenCalled();
      expect(abrir).not.toHaveBeenCalled();
    });

    it('con el permiso revocado al desactivar queda bloqueado y borra la asociación', async () => {
      const servicio = configurar({ nativo: true, android: true });
      await servicio.activar();
      plugin.checkPermissions.mockResolvedValue({ receive: 'denied' });
      await servicio.desactivar();
      expect(servicio.estado()).toBe('bloqueado');
      expect(http.request.mock.calls.some(([opciones]) => opciones.method === 'DELETE')).toBe(true);
    });

    it('si la sesión cambia durante la activación Android desactiva y borra el dispositivo', async () => {
      peticiones.mockImplementation(async (url: string) => {
        if (url === '/api/notificaciones/beams-token') {
          credencialDoble.generacion = 2;
          return simular({ token: tokenBeams() });
        }
        throw new Error('fetch_hacia_beams_prohibido');
      });
      const servicio = configurar({ nativo: true, android: true });
      await servicio.activar();
      expect(servicio.estado()).toBe('inactivo');
      expect(http.request.mock.calls.some(([opciones]) => opciones.method === 'PUT')).toBe(false);
      expect(http.request.mock.calls.some(([opciones]) => opciones.method === 'DELETE')).toBe(true);
      expect(plugin.unregister).toHaveBeenCalledOnce();
    });

    it('permiso denegado al solicitarlo queda bloqueado sin registrar', async () => {
      plugin.checkPermissions.mockResolvedValue({ receive: 'prompt' });
      plugin.requestPermissions.mockResolvedValue({ receive: 'denied' });
      const servicio = configurar({ nativo: true, android: true });
      await servicio.activar();
      expect(servicio.estado()).toBe('bloqueado');
      expect(plugin.register).not.toHaveBeenCalled();
      expect(plugin.addListener).not.toHaveBeenCalled();
    });

    it('permiso ya denegado queda bloqueado sin solicitarlo de nuevo', async () => {
      plugin.checkPermissions.mockResolvedValue({ receive: 'denied' });
      const servicio = configurar({ nativo: true, android: true });
      await servicio.activar();
      expect(servicio.estado()).toBe('bloqueado');
      expect(plugin.requestPermissions).not.toHaveBeenCalled();
      expect(plugin.register).not.toHaveBeenCalled();
    });

    it('un permiso sin resolver tras solicitarlo vuelve a inactivo', async () => {
      plugin.checkPermissions.mockResolvedValue({ receive: 'prompt' });
      plugin.requestPermissions.mockResolvedValue({ receive: 'prompt' });
      const servicio = configurar({ nativo: true, android: true });
      await servicio.activar();
      expect(servicio.estado()).toBe('inactivo');
      expect(plugin.register).not.toHaveBeenCalled();
    });

    it('un error de registro del plugin termina en error y retira las escuchas', async () => {
      plugin.register.mockImplementation(async () => { plugin.emitir('registrationError', { error: 'sin_firebase' }); });
      const servicio = configurar({ nativo: true, android: true });
      await servicio.activar();
      expect(servicio.estado()).toBe('error');
      expect(plugin.retiradas).toHaveBeenCalledTimes(2);
    });

    it('si register rechaza o el plugin no carga termina en error', async () => {
      plugin.register.mockRejectedValue(new Error('fallo_nativo'));
      const servicio = configurar({ nativo: true, android: true });
      await servicio.activar();
      expect(servicio.estado()).toBe('error');
      cargarPlugin.mockRejectedValueOnce(new Error('sin_plugin'));
      const otro = new ProveedorPushAndroid('instancia-de-prueba', () => true, cargarPlugin, http);
      expect(await otro.activar(async () => tokenBeams())).toBe('error');
    });

    it('si el registro no responde en 15 s termina en error', async () => {
      vi.useFakeTimers();
      try {
        plugin.register.mockResolvedValue(undefined);
        plugin.emitirAlRegistrar = false;
        const servicio = configurar({ nativo: true, android: true });
        const activacion = servicio.activar();
        await vi.advanceTimersByTimeAsync(15000);
        await activacion;
        expect(servicio.estado()).toBe('error');
      } finally { vi.useRealTimers(); }
    });

    it('desactivar y cerrar la sesión anulan el registro y retiran las escuchas; es inocuo sin activación previa', async () => {
      const servicio = configurar({ nativo: true, android: true });
      await servicio.desactivar();
      expect(plugin.unregister).not.toHaveBeenCalled();
      expect(servicio.estado()).toBe('inactivo');
      await servicio.activar();
      expect(servicio.estado()).toBe('activo');
      await servicio.desactivar();
      expect(plugin.unregister).toHaveBeenCalledOnce();
      expect(plugin.retiradas).toHaveBeenCalledTimes(2);
      expect(servicio.estado()).toBe('inactivo');
      expect(http.request.mock.calls[2][0]).toEqual({ url: 'https://instancia-de-prueba.pushnotifications.pusher.com/device_api/v1/instances/instancia-de-prueba/devices/fcm/dispositivo-1', method: 'DELETE', headers: {}, connectTimeout: 10000, readTimeout: 10000 });
      await servicio.desactivar();
      expect(plugin.unregister).toHaveBeenCalledOnce();
      await servicio.activar();
      expect(plugin.register).toHaveBeenCalledTimes(2);
    });

    it('si unregister falla informa error y conserva el registro para reintentar', async () => {
      const servicio = configurar({ nativo: true, android: true });
      await servicio.activar();
      plugin.unregister.mockRejectedValueOnce(new Error('nativo'));
      await servicio.desactivar();
      expect(servicio.estado()).toBe('error');
      await servicio.desactivar();
      expect(plugin.unregister).toHaveBeenCalledTimes(2);
      expect(servicio.estado()).toBe('inactivo');
    });

    it('un fallo al retirar una escucha no impide anular el registro', async () => {
      const servicio = configurar({ nativo: true, android: true });
      await servicio.activar();
      plugin.fallaRetirada = true;
      await servicio.desactivar();
      expect(plugin.unregister).toHaveBeenCalledOnce();
      expect(servicio.estado()).toBe('inactivo');
    });
  });

  describe('proveedor real del plugin Android con proxy de Capacitor simulado', () => {
    const escuchas = new Map<string, (dato: unknown) => void>();

    beforeEach(() => {
      escuchas.clear();
      pluginNativo.checkPermissions.mockReset().mockResolvedValue({ receive: 'prompt' });
      pluginNativo.requestPermissions.mockReset().mockResolvedValue({ receive: 'granted' });
      pluginNativo.register.mockReset().mockImplementation(async () => {
        escuchas.get('registration')?.({ value: 'token-fcm-de-prueba' });
      });
      pluginNativo.unregister.mockReset().mockResolvedValue(undefined);
      pluginNativo.addListener.mockReset().mockImplementation(async (evento: string, respuesta: (dato: unknown) => void) => {
        escuchas.set(evento, respuesta);
        return { remove: async () => { escuchas.delete(evento); } };
      });
    });

    it('resuelve un objeto plano sin then y delega permisos, registro, anulación y ambos listeners', async () => {
      const cargar = TestBed.inject(PUSH_ANDROID_PLUGIN);
      const adaptador = await cargar();
      expect(adaptador).not.toHaveProperty('then');
      expect(await adaptador.checkPermissions()).toEqual({ receive: 'prompt' });
      expect(await adaptador.requestPermissions()).toEqual({ receive: 'granted' });
      await adaptador.register();
      await adaptador.unregister();
      const registrado = vi.fn();
      const error = vi.fn();
      const escuchaRegistro = await adaptador.addListener('registration', registrado);
      const escuchaError = await adaptador.addListener('registrationError', error);
      escuchas.get('registration')?.({ value: 'token-fcm-de-prueba' });
      escuchas.get('registrationError')?.({ message: 'fallo' });
      expect(registrado).toHaveBeenCalledWith({ value: 'token-fcm-de-prueba' });
      expect(error).toHaveBeenCalledWith({ message: 'fallo' });
      await escuchaRegistro.remove();
      await escuchaError.remove();
      expect(pluginNativo.checkPermissions).toHaveBeenCalledOnce();
      expect(pluginNativo.requestPermissions).toHaveBeenCalledOnce();
      expect(pluginNativo.register).toHaveBeenCalledOnce();
      expect(pluginNativo.unregister).toHaveBeenCalledOnce();
      expect(pluginNativo.addListener.mock.calls.map(([evento]) => evento)).toEqual(['registration', 'registrationError']);
    });

    it('activa con el proxy que lanza al leer then sin tocarlo y envía el value del registro como token FCM', async () => {
      const peticiones = vi.spyOn(globalThis, 'fetch').mockImplementation(async (entrada: RequestInfo | URL) => {
        if (entrada === '/api/notificaciones/beams-token') return simular({ token: tokenBeams() });
        throw new Error('fetch_hacia_beams_prohibido');
      });
      const nativo = vi.fn<ClienteHttpPush['request']>().mockImplementation(async (opciones) => ({
        status: 200, data: opciones.method === 'POST' ? { id: 'dispositivo-1' } : {},
      }));
      const consola = vi.spyOn(console, 'log');
      TestBed.configureTestingModule({
        providers: [
          { provide: SesionService, useValue: sesion },
          { provide: PUSH_BEAMS_INSTANCE_ID, useValue: 'instancia-de-prueba' },
          { provide: PUSH_BEAMS_NATIVO, useValue: true },
          { provide: PUSH_ANDROID_PLATAFORMA, useValue: () => true },
          { provide: PUSH_ANDROID_HTTP, useValue: { request: nativo } },
        ],
      });
      const servicio = TestBed.inject(PushBeamsService);
      await servicio.activar();
      expect(servicio.estado()).toBe('activo');
      expect(pluginNativo.addListener.mock.calls.map(([evento]) => evento)).toEqual(['registration', 'registrationError']);
      expect(pluginNativo.register).toHaveBeenCalledOnce();
      expect(peticiones).toHaveBeenCalledOnce();
      expect(nativo).toHaveBeenCalledTimes(2);
      expect(nativo.mock.calls[0][0].data).toEqual({ token: 'token-fcm-de-prueba', metadata: { sdkVersion: 'capacitor-1' } });
      expect(nativo.mock.calls[1][0].headers).toEqual({ Authorization: `Bearer ${tokenBeams()}` });
      expect(JSON.stringify(consola.mock.calls)).not.toContain('token-fcm-de-prueba');
    });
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
    expect(esperar).not.toHaveBeenCalled();
  });

  it('un permiso bloqueado por el navegador no llama a la red ni al SDK', async () => {
    permiso = 'denied';
    const fetchDoble = vi.spyOn(globalThis, 'fetch');
    const servicio = configurar();
    await servicio.activar();
    expect(servicio.estado()).toBe('bloqueado');
    expect(fetchDoble).not.toHaveBeenCalled();
    expect(cliente.start).not.toHaveBeenCalled();
    expect(esperar).not.toHaveBeenCalled();
  });

  it('si el usuario rechaza el permiso durante la activación queda bloqueado sin fijar usuario', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(simular({ token: tokenBeams() }));
    cliente.start.mockImplementation(async () => { permiso = 'denied'; throw new Error('permiso_denegado'); });
    const servicio = configurar();
    await servicio.activar();
    expect(servicio.estado()).toBe('bloqueado');
    expect(cliente.setUserId).not.toHaveBeenCalled();
    expect(esperar).not.toHaveBeenCalled();
  });

  it('reintenta start tras un fallo del SDK, detiene entre tentativas y conserva activando hasta lograr el segundo intento', async () => {
    const peticiones = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => simular({ token: tokenBeams() }));
    const consola = vi.spyOn(console, 'log');
    const advertencias = vi.spyOn(console, 'warn');
    const errores = vi.spyOn(console, 'error');
    cliente.start.mockRejectedValueOnce(new Error(`suscripcion ${tokenBeams()}`));
    const servicio = configurar();
    const estados: string[] = [];
    esperar.mockImplementation(async () => { estados.push(servicio.estado()); });
    await servicio.activar();
    expect(esperar.mock.calls).toEqual([[2000]]);
    expect(estados).toEqual(['activando']);
    expect(cliente.start).toHaveBeenCalledTimes(2);
    expect(cliente.setUserId).toHaveBeenCalledOnce();
    expect(cliente.stop).not.toHaveBeenCalled();
    expect(peticiones).toHaveBeenCalledTimes(2);
    expect(servicio.estado()).toBe('activo');
    expect(JSON.stringify([consola.mock.calls, advertencias.mock.calls, errores.mock.calls])).not.toContain(tokenBeams());
  });

  it('si setUserId falla dos veces se detiene antes de reintentar todo el registro y acierta al tercero', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => simular({ token: tokenBeams() }));
    cliente.setUserId.mockRejectedValueOnce(new Error('carrera')).mockRejectedValueOnce(new Error('carrera'));
    const servicio = configurar();
    const estados: string[] = [];
    esperar.mockImplementation(async () => { estados.push(servicio.estado()); });
    await servicio.activar();
    expect(estados).toEqual(['activando', 'activando']);
    expect(cliente.start).toHaveBeenCalledTimes(3);
    expect(cliente.setUserId).toHaveBeenCalledTimes(3);
    expect(cliente.stop).toHaveBeenCalledTimes(2);
    expect(cliente.stop.mock.invocationCallOrder[0]).toBeLessThan(cliente.start.mock.invocationCallOrder[1]);
    expect(cliente.stop.mock.invocationCallOrder[1]).toBeLessThan(cliente.start.mock.invocationCallOrder[2]);
    expect(esperar.mock.calls).toEqual([[2000], [4000]]);
    expect(servicio.estado()).toBe('activo');
  });

  it('agota tres intentos y solo entonces pasa a error aunque falle stop', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => simular({ token: tokenBeams() }));
    cliente.setUserId.mockRejectedValue(new Error('carrera'));
    cliente.stop.mockRejectedValue(new Error('sin_red'));
    const servicio = configurar();
    const estados: string[] = [];
    esperar.mockImplementation(async () => { estados.push(servicio.estado()); });
    await servicio.activar();
    expect(estados).toEqual(['activando', 'activando']);
    expect(servicio.estado()).toBe('error');
    expect(cliente.start).toHaveBeenCalledTimes(3);
    expect(cliente.stop).toHaveBeenCalledTimes(3);
    expect(esperar.mock.calls).toEqual([[2000], [4000]]);
  });

  it('si se deniega el permiso durante un reintento no vuelve a registrar', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(simular({ token: tokenBeams() }));
    cliente.start.mockRejectedValueOnce(new Error('carrera'));
    const servicio = configurar();
    esperar.mockImplementation(async () => { permiso = 'denied'; });
    await servicio.activar();
    expect(servicio.estado()).toBe('bloqueado');
    expect(cliente.start).toHaveBeenCalledOnce();
    expect(esperar.mock.calls).toEqual([[2000]]);
  });

  it.each([[503, 'push_no_configurado', 'pendiente_servidor'], [401, 'sesion_no_valida', 'error'], [403, 'sin_permiso', 'error']] as const)('si el Backend deniega el token al SDK con %i no vuelve a registrar', async (estado, codigo, esperado) => {
    const peticiones = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(simular({ token: tokenBeams() })).mockResolvedValueOnce(simular({ error: codigo }, estado));
    cliente.setUserId.mockImplementationOnce(async (id: string, proveedor: { fetchToken(id: string): Promise<{ token: string }> }) => {
      await proveedor.fetchToken(id);
      await proveedor.fetchToken(id);
    });
    const servicio = configurar();
    await servicio.activar();
    expect(servicio.estado()).toBe(esperado);
    expect(cliente.start).toHaveBeenCalledOnce();
    expect(cliente.stop).toHaveBeenCalledOnce();
    expect(peticiones).toHaveBeenCalledTimes(2);
    expect(esperar).not.toHaveBeenCalled();
  });

  it('un 503 del Backend tras el primer fallo del SDK corta los siguientes intentos', async () => {
    const peticiones = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(simular({ token: tokenBeams() }))
      .mockResolvedValueOnce(simular({ error: 'push_no_configurado' }, 503));
    cliente.start.mockRejectedValueOnce(new Error('carrera'));
    const servicio = configurar();
    await servicio.activar();
    expect(servicio.estado()).toBe('pendiente_servidor');
    expect(cliente.start).toHaveBeenCalledOnce();
    expect(peticiones).toHaveBeenCalledTimes(2);
    expect(esperar.mock.calls).toEqual([[2000]]);
  });

  it('al desactivar mientras espera no reintenta con la sesión anterior', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(simular({ token: tokenBeams() }));
    cliente.setUserId.mockRejectedValueOnce(new Error('carrera'));
    let continuar: (() => void) | undefined;
    esperar.mockImplementation(() => new Promise<void>((resolver) => { continuar = resolver; }));
    const servicio = configurar();
    const activacion = servicio.activar();
    await vi.waitFor(() => expect(continuar).toBeDefined());
    expect(servicio.estado()).toBe('activando');
    await servicio.desactivar();
    continuar?.();
    await activacion;
    expect(servicio.estado()).toBe('inactivo');
    expect(cliente.start).toHaveBeenCalledOnce();
  });

  it('un error del SDK tras iniciar queda en error y deshace el registro anónimo del dispositivo', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => simular({ token: tokenBeams() }));
    cliente.setUserId.mockRejectedValue(new Error('fallo_beams'));
    const servicio = configurar();
    await servicio.activar();
    expect(servicio.estado()).toBe('error');
    expect(cliente.stop).toHaveBeenCalledTimes(3);
    expect(esperar.mock.calls).toEqual([[2000], [4000]]);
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
    expect(esperar).not.toHaveBeenCalled();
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
