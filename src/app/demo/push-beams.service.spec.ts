import { TestBed } from '@angular/core/testing';
import { SesionService } from '../acceso/sesion.service';
import {
  ProveedorPushAndroid, PushBeamsService, PUSH_ANDROID_PLATAFORMA, PUSH_ANDROID_PLUGIN, PUSH_BEAMS_COMPATIBLE, PUSH_BEAMS_INSTANCE_ID,
  PUSH_BEAMS_NATIVO, PUSH_BEAMS_SDK, usuarioDeToken, type ClientePush, type PluginPushAndroid, type SdkPush,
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

  function configurar(opciones: { instanceId?: string; nativo?: boolean; compatible?: boolean; android?: boolean } = {}) {
    TestBed.configureTestingModule({
      providers: [
        { provide: SesionService, useValue: sesion },
        { provide: PUSH_BEAMS_INSTANCE_ID, useValue: opciones.instanceId ?? 'instancia-de-prueba' },
        { provide: PUSH_BEAMS_NATIVO, useValue: opciones.nativo ?? false },
        { provide: PUSH_ANDROID_PLATAFORMA, useValue: () => opciones.android ?? false },
        { provide: PUSH_ANDROID_PLUGIN, useValue: cargarPlugin },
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
    oyentes.clear();
    cargarPlugin.mockClear();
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
    const android = new ProveedorPushAndroid('  ', () => true, cargarPlugin);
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
      peticiones = vi.spyOn(globalThis, 'fetch').mockImplementation(async (entrada: RequestInfo | URL, opciones?: RequestInit) => {
        if (entrada === '/api/notificaciones/beams-token') return simular({ token: tokenBeams() });
        if (String(entrada) === `${base}/devices/fcm` && opciones?.method === 'POST') return simular({ id: 'dispositivo-1' });
        if (String(entrada) === `${base}/devices/fcm/dispositivo-1/user` && opciones?.method === 'PUT') return simular({});
        if (String(entrada) === `${base}/devices/fcm/dispositivo-1` && opciones?.method === 'DELETE') return simular({});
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
      expect(peticiones.mock.calls.map((llamada: Parameters<typeof fetch>) => llamada[0])).toEqual([
        `${base}/devices/fcm`, '/api/notificaciones/beams-token', `${base}/devices/fcm/dispositivo-1/user`,
      ]);
      expect(JSON.parse(String(peticiones.mock.calls[0][1]?.body))).toEqual({ token: 'token-fcm-de-prueba', metadata: { sdkVersion: 'capacitor-1' } });
      expect(peticiones.mock.calls[2][1]?.headers).toEqual({ Authorization: `Bearer ${tokenBeams()}` });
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
      peticiones.mockImplementation(async (url: string) => url === `${base}/devices/fcm`
        ? simular({ error: 'InvalidToken' }, 400) : simular({ token: tokenBeams() }));
      const servicio = configurar({ nativo: true, android: true });
      await servicio.activar();
      expect(servicio.estado()).toBe('error');
      expect(peticiones).toHaveBeenCalledOnce();
      expect(plugin.retiradas).toHaveBeenCalledTimes(2);
    });

    it.each([401, 403])('un %i al asociar no activa el dispositivo y permite desvincularlo', async (estado) => {
      peticiones.mockImplementation(async (url: string, opciones?: RequestInit) => {
        if (url === '/api/notificaciones/beams-token') return simular({ token: tokenBeams() });
        if (opciones?.method === 'POST') return simular({ id: 'dispositivo-1' });
        if (opciones?.method === 'PUT') return simular({}, estado);
        return simular({});
      });
      const servicio = configurar({ nativo: true, android: true });
      await servicio.activar();
      expect(servicio.estado()).toBe('error');
      await servicio.desactivar();
      expect(peticiones.mock.calls.some(([, opciones]: Parameters<typeof fetch>) => opciones?.method === 'DELETE')).toBe(true);
      expect(plugin.unregister).toHaveBeenCalledOnce();
    });

    it('503 push_no_configurado desde el Backend deja pendiente y desvincula al desactivar', async () => {
      peticiones.mockImplementation(async (url: string, opciones?: RequestInit) => {
        if (url === '/api/notificaciones/beams-token') return simular({ error: 'push_no_configurado' }, 503);
        if (opciones?.method === 'POST') return simular({ id: 'dispositivo-1' });
        return simular({});
      });
      const servicio = configurar({ nativo: true, android: true });
      await servicio.activar();
      expect(servicio.estado()).toBe('pendiente_servidor');
      expect(peticiones.mock.calls.some(([, opciones]: Parameters<typeof fetch>) => opciones?.method === 'PUT')).toBe(false);
      await servicio.desactivar();
      expect(peticiones.mock.calls.some(([, opciones]: Parameters<typeof fetch>) => opciones?.method === 'DELETE')).toBe(true);
    });

    it('cancela fetch después de 10 s y no marca el dispositivo como activo', async () => {
      vi.useFakeTimers();
      try {
        peticiones.mockImplementation((_url: string, opciones?: RequestInit) => new Promise<Response>((_resolver, rechazar) => {
          opciones?.signal?.addEventListener('abort', () => rechazar(new DOMException('Aborted', 'AbortError')));
        }));
        const servicio = configurar({ nativo: true, android: true });
        const activacion = servicio.activar();
        await vi.advanceTimersByTimeAsync(10000);
        await activacion;
        expect(servicio.estado()).toBe('error');
        expect((peticiones.mock.calls[0][1] as RequestInit).signal?.aborted).toBe(true);
      } finally { vi.useRealTimers(); }
    });

    it('rotar token FCM registra y asocia una sola vez sin multiplicar escuchas', async () => {
      let contador = 0;
      peticiones.mockImplementation(async (url: string, opciones?: RequestInit) => {
        if (url === '/api/notificaciones/beams-token') return simular({ token: tokenBeams() });
        if (opciones?.method === 'POST') return simular({ id: `dispositivo-${++contador}` });
        return simular({});
      });
      const servicio = configurar({ nativo: true, android: true });
      await servicio.activar();
      plugin.checkPermissions.mockResolvedValue({ receive: 'granted' });
      plugin.emitir('registration', { value: 'token-fcm-rotado' });
      await vi.waitFor(() => expect(peticiones.mock.calls.filter(([, opciones]: Parameters<typeof fetch>) => opciones?.method === 'PUT')).toHaveLength(2));
      const registros = peticiones.mock.calls.filter(([, opciones]: Parameters<typeof fetch>) => opciones?.method === 'POST');
      expect(registros).toHaveLength(2);
      expect(JSON.parse(String(registros[1][1]?.body)).token).toBe('token-fcm-rotado');
      expect(plugin.addListener).toHaveBeenCalledTimes(2);
      await servicio.desactivar();
      expect(peticiones.mock.calls.filter(([, opciones]: Parameters<typeof fetch>) => opciones?.method === 'DELETE')).toHaveLength(2);
    });

    it('desactivar sin id re-registra de forma idempotente y borra el dispositivo', async () => {
      const android = new ProveedorPushAndroid('instancia-de-prueba', () => true, cargarPlugin);
      const solicitud = vi.fn(async () => tokenBeams());
      let registros = 0;
      peticiones.mockImplementation(async (_url: string, opciones?: RequestInit) => {
        if (opciones?.method === 'POST') {
          if (++registros === 1) throw new Error('sin_red');
          return simular({ id: 'dispositivo-1' });
        }
        return simular({});
      });
      expect(await android.activar(solicitud)).toBe('error');
      expect(await android.desactivar()).toBe('inactivo');
      expect(registros).toBe(2);
      expect(peticiones.mock.calls.some(([, opciones]: Parameters<typeof fetch>) => opciones?.method === 'DELETE')).toBe(true);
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
      expect(peticiones.mock.calls.some(([, opciones]: Parameters<typeof fetch>) => opciones?.method === 'DELETE')).toBe(true);
    });

    it('si la sesión cambia durante la activación Android desactiva y borra el dispositivo', async () => {
      peticiones.mockImplementation(async (url: string, opciones?: RequestInit) => {
        if (url === '/api/notificaciones/beams-token') {
          credencialDoble.generacion = 2;
          return simular({ token: tokenBeams() });
        }
        if (opciones?.method === 'POST') return simular({ id: 'dispositivo-1' });
        return simular({});
      });
      const servicio = configurar({ nativo: true, android: true });
      await servicio.activar();
      expect(servicio.estado()).toBe('inactivo');
      expect(peticiones.mock.calls.some(([, opciones]: Parameters<typeof fetch>) => opciones?.method === 'PUT')).toBe(false);
      expect(peticiones.mock.calls.some(([, opciones]: Parameters<typeof fetch>) => opciones?.method === 'DELETE')).toBe(true);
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
      const otro = new ProveedorPushAndroid('instancia-de-prueba', () => true, cargarPlugin);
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
      const peticiones = vi.spyOn(globalThis, 'fetch').mockImplementation(async (entrada: RequestInfo | URL, opciones?: RequestInit) => {
        if (String(entrada).endsWith('/devices/fcm') && opciones?.method === 'POST') return simular({ id: 'dispositivo-1' });
        if (entrada === '/api/notificaciones/beams-token') return simular({ token: tokenBeams() });
        if (String(entrada).endsWith('/devices/fcm/dispositivo-1/user') && opciones?.method === 'PUT') return simular({});
        throw new Error('ruta_no_esperada');
      });
      const consola = vi.spyOn(console, 'log');
      TestBed.configureTestingModule({
        providers: [
          { provide: SesionService, useValue: sesion },
          { provide: PUSH_BEAMS_INSTANCE_ID, useValue: 'instancia-de-prueba' },
          { provide: PUSH_BEAMS_NATIVO, useValue: true },
          { provide: PUSH_ANDROID_PLATAFORMA, useValue: () => true },
        ],
      });
      const servicio = TestBed.inject(PushBeamsService);
      await servicio.activar();
      expect(servicio.estado()).toBe('activo');
      expect(pluginNativo.addListener.mock.calls.map(([evento]) => evento)).toEqual(['registration', 'registrationError']);
      expect(pluginNativo.register).toHaveBeenCalledOnce();
      expect(peticiones).toHaveBeenCalledTimes(3);
      expect(JSON.parse(String(peticiones.mock.calls[0][1]?.body)).token).toBe('token-fcm-de-prueba');
      expect(peticiones.mock.calls[2][1]?.headers).toEqual({ Authorization: `Bearer ${tokenBeams()}` });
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
