import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { vi } from 'vitest';
import { CuentaPage } from './cuenta.page';
import { AccesoPage } from '../acceso/acceso.page';
import { AccesoError, SesionService } from '../acceso/sesion.service';
import { routes } from '../app.routes';
import { DireccionError, DireccionesService } from './direcciones.service';
import { CARGAR_LEAFLET } from '../mapa/mapa-punto.component';

describe('CuentaPage', () => {
  const perfil = { id_usuario: '1', rol: 'Usuario' as const, nombre_completo: 'Ana', telefono: '0999999999', correo: 'ana@test.local' };
  const direcciones = { listar: vi.fn().mockResolvedValue([]), guardar: vi.fn(), eliminar: vi.fn(), marcarPrincipal: vi.fn(), cobertura: vi.fn() };
  beforeEach(() => {
    direcciones.listar.mockReset().mockResolvedValue([]);
    TestBed.configureTestingModule({ providers: [provideRouter(routes), { provide: DireccionesService, useValue: direcciones }] });
  });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  it('registra /cuenta con el guard de Usuario', () => {
    const cuenta = routes.find((ruta) => ruta.path === 'cuenta');
    const tienda = routes.find((ruta) => ruta.path === 'tienda');
    expect(cuenta?.canActivate).toEqual(tienda?.canActivate);
  });

  it('al abrir carga nombre, teléfono y correo reales, sin permitir editar el correo', async () => {
    vi.spyOn(TestBed.inject(SesionService), 'consultarCuenta').mockResolvedValue(perfil);
    const fixture = TestBed.createComponent(CuentaPage);
    fixture.detectChanges();
    await fixture.componentInstance.cargar();
    fixture.detectChanges();
    expect(fixture.componentInstance.perfil()).toEqual(perfil);
    expect(fixture.componentInstance.formularioPerfil.value).toEqual({ nombre_completo: 'Ana', telefono: '0999999999' });
    const html = fixture.nativeElement as HTMLElement;
    expect(html.textContent).toContain(perfil.correo);
    expect((html.querySelector('#cuenta-nombre') as HTMLInputElement).value).toBe('Ana');
    expect((html.querySelector('#cuenta-telefono') as HTMLInputElement).value).toBe('0999999999');
    expect(html.querySelector('input[type="email"]')).toBeNull();
    expect(html.querySelector('input[formControlName="correo"]')).toBeNull();
    expect(html.textContent).toContain('Cerrar sesión');
  });

  it('representa un teléfono nulo como no registrado, sin inventar un número', async () => {
    vi.spyOn(TestBed.inject(SesionService), 'consultarCuenta').mockResolvedValue({ ...perfil, telefono: null });
    const fixture = TestBed.createComponent(CuentaPage);
    fixture.detectChanges();
    await fixture.componentInstance.cargar();
    fixture.detectChanges();
    expect(fixture.componentInstance.formularioPerfil.controls.telefono.value).toBe('');
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('No hay teléfono registrado.');
  });

  it('valida nombre y teléfono y envía solo el dato cambiado, sin correo', async () => {
    const actualizar = vi.spyOn(TestBed.inject(SesionService), 'actualizarCuenta').mockResolvedValue({ id_usuario: '1', rol: 'Usuario', nombre_completo: 'Ana Pérez', telefono: '0999999999' });
    const pagina = TestBed.createComponent(CuentaPage).componentInstance;
    pagina.cargando.set(false);
    pagina.perfil.set(perfil);
    pagina.formularioPerfil.setValue({ nombre_completo: 'Ana', telefono: '0999999999' });
    pagina.formularioPerfil.controls.nombre_completo.setValue(' '.repeat(3));
    await pagina.guardarPerfil();
    expect(pagina.errorPerfil('nombre_completo')).not.toBeNull();
    expect(actualizar).not.toHaveBeenCalled();
    pagina.formularioPerfil.controls.nombre_completo.setValue(' Ana Pérez ');
    await pagina.guardarPerfil();
    expect(actualizar).toHaveBeenCalledWith({ nombre_completo: 'Ana Pérez' });
    expect(pagina.avisoPerfil()).toBe('Datos de la cuenta actualizados.');
    expect(pagina.perfil()?.correo).toBe(perfil.correo);
  });

  it('valida contraseña nueva distinta y confirmada sin enviar una solicitud inválida', async () => {
    const fetchEspia = vi.spyOn(globalThis, 'fetch');
    const pagina = TestBed.createComponent(CuentaPage).componentInstance;
    pagina.cargando.set(false);
    pagina.perfil.set(perfil);
    pagina.formularioContrasena.setValue({ contrasena_actual: 'actual-larga', contrasena_nueva: 'actual-larga', confirmacion: 'actual-larga' });
    await pagina.cambiarContrasena();
    expect(pagina.errorContrasena('contrasena_nueva')).toContain('distinta');
    pagina.formularioContrasena.controls.contrasena_nueva.setValue('otra-clave-segura');
    await pagina.cambiarContrasena();
    expect(pagina.errorContrasena('confirmacion')).toBe('Las contraseñas no coinciden.');
    pagina.formularioContrasena.controls.contrasena_nueva.setValue('x'.repeat(129));
    await pagina.cambiarContrasena();
    expect(pagina.errorContrasena('contrasena_nueva')).toContain('8 y 128');
    expect(fetchEspia).not.toHaveBeenCalled();
  });

  it('tras PUT confirmado cierra localmente y navega a acceso con aviso de uso único', async () => {
    const fetchEspia = vi.spyOn(globalThis, 'fetch');
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ token: 'token-prueba' }), { status: 200 }));
    const sesion = TestBed.inject(SesionService);
    await sesion.iniciar('ejemplo@test.local', 'clave-anterior');
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ actualizada: true }), { status: 200 }));
    fetchEspia.mockResolvedValueOnce(new Response(null, { status: 401 }));
    const navegar = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const pagina = TestBed.createComponent(CuentaPage).componentInstance;
    pagina.cargando.set(false);
    pagina.perfil.set(perfil);
    pagina.formularioContrasena.setValue({ contrasena_actual: 'clave-anterior', contrasena_nueva: 'clave-nueva-segura', confirmacion: 'clave-nueva-segura' });
    await pagina.cambiarContrasena();
    expect(JSON.parse(fetchEspia.mock.calls[1][1]?.body as string)).toEqual({ contrasena_actual: 'clave-anterior', contrasena_nueva: 'clave-nueva-segura' });
    expect(sesion.tieneSesion).toBe(false);
    expect(navegar).toHaveBeenCalledWith('/acceso');
    expect(sesion.tomarAvisoCambioContrasena()).toBe(true);
    expect(sesion.tomarAvisoCambioContrasena()).toBe(false);
    expect(pagina.formularioContrasena.controls.contrasena_nueva.value).toBe('');
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });

  it('presenta el aviso al entrar en acceso después del cambio', () => {
    const sesion = TestBed.inject(SesionService);
    sesion.avisarCambioContrasena();
    const fixture = TestBed.createComponent(AccesoPage);
    fixture.detectChanges();
    expect(fixture.componentInstance.aviso()).toBe('Su contraseña fue actualizada. Inicie sesión con la nueva.');
    expect(sesion.tomarAvisoCambioContrasena()).toBe(false);
  });

  it.each([
    [403, 'reautenticacion_invalida', 'La contraseña actual no es válida.'],
    [409, 'conflicto', 'La cuenta cambió durante la operación. Compruebe su estado antes de repetirla.'],
    [429, 'demasiados_intentos', 'Demasiados intentos. Espere unos minutos antes de volver a intentarlo.'],
    [503, 'no_disponible', 'El servicio no está disponible.'],
  ])('traduce el error %i %s y descarta los secretos', async (estado, codigo, mensaje) => {
    const fetchEspia = vi.spyOn(globalThis, 'fetch');
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ token: 'token-prueba' }), { status: 200 }));
    await TestBed.inject(SesionService).iniciar('ejemplo@test.local', 'clave-anterior');
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ error: codigo }), { status: estado }));
    const pagina = TestBed.createComponent(CuentaPage).componentInstance;
    pagina.cargando.set(false);
    pagina.perfil.set(perfil);
    pagina.formularioContrasena.setValue({ contrasena_actual: 'clave-anterior', contrasena_nueva: 'clave-nueva-segura', confirmacion: 'clave-nueva-segura' });
    await pagina.cambiarContrasena();
    expect(pagina.avisoContrasena()).toBe(mensaje);
    expect(pagina.formularioContrasena.controls.contrasena_actual.value).toBe('');
    expect(pagina.formularioContrasena.controls.contrasena_nueva.value).toBe('');
  });

  it('cierra sesión desde la cuenta y vuelve a acceso', async () => {
    const fetchEspia = vi.spyOn(globalThis, 'fetch');
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ token: 'token-prueba' }), { status: 200 }));
    const sesion = TestBed.inject(SesionService);
    await sesion.iniciar('ejemplo@test.local', 'clave');
    fetchEspia.mockResolvedValueOnce(new Response(null, { status: 204 }));
    const navegar = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const pagina = TestBed.createComponent(CuentaPage).componentInstance;
    await pagina.cerrarSesion();
    expect(sesion.tieneSesion).toBe(false);
    expect(fetchEspia).toHaveBeenLastCalledWith('/api/usuarios/sesion', expect.objectContaining({ method: 'DELETE' }));
    expect(navegar).toHaveBeenCalledWith('/acceso');
  });

  it('lista direcciones propias, edita, consulta E15 y permite guardar fuera de cobertura', async () => {
    const direccion = { id_direccion: '4', direccion: 'Calle Central', referencia: null, latitud: '-0.93333333', longitud: '-80.20000000', principal: true };
    direcciones.listar.mockResolvedValue([direccion]);
    direcciones.cobertura.mockResolvedValue(false);
    direcciones.guardar.mockResolvedValue(direccion);
    const pagina = TestBed.createComponent(CuentaPage).componentInstance;
    await pagina.cargarDirecciones();
    expect(pagina.direcciones()).toEqual([direccion]);
    pagina.editarDireccion(direccion);
    expect(pagina.formularioDireccion.controls.direccion.value).toBe('Calle Central');
    await pagina.guardarDireccion();
    expect(direcciones.cobertura).toHaveBeenCalledWith('-0.93333333', '-80.20000000');
    expect(direcciones.guardar).toHaveBeenCalledWith(expect.objectContaining({ direccion: 'Calle Central', latitud: '-0.93333333' }), '4');
    expect(pagina.avisoCobertura()).toContain('fuera de la cobertura');
    expect(pagina.avisoDirecciones()).toBe('Dirección guardada.');
  });

  it('rechaza coordenadas incompletas y permite guardar sin ubicación si la geolocalización no está disponible', async () => {
    const pagina = TestBed.createComponent(CuentaPage).componentInstance;
    pagina.formularioDireccion.patchValue({ direccion: 'Calle Central', latitud: '-0.9' });
    await pagina.guardarDireccion();
    expect(pagina.errorDireccion('latitud')).toContain('latitud y longitud');
    expect(direcciones.guardar).not.toHaveBeenCalled();
    pagina.formularioDireccion.patchValue({ latitud: '', longitud: '' });
    direcciones.guardar.mockResolvedValue({ id_direccion: '2', direccion: 'Calle Central', referencia: null, latitud: null, longitud: null, principal: true });
    await pagina.guardarDireccion();
    expect(direcciones.cobertura).not.toHaveBeenCalled();
    expect(direcciones.guardar).toHaveBeenCalledWith(expect.objectContaining({ latitud: null, longitud: null }), undefined);
    expect(pagina.avisoCobertura()).toContain('sin ubicación');
  });

  it('confirma eliminación, permite marcar principal y no elimina sin confirmación', async () => {
    const pagina = TestBed.createComponent(CuentaPage).componentInstance;
    const direccion = { id_direccion: '4', direccion: 'Calle Central', referencia: null, latitud: null, longitud: null, principal: false };
    direcciones.eliminar.mockResolvedValue(undefined);
    direcciones.marcarPrincipal.mockResolvedValue({ ...direccion, principal: true });
    await pagina.eliminarDireccion();
    expect(direcciones.eliminar).not.toHaveBeenCalled();
    await pagina.marcarPrincipal(direccion);
    expect(direcciones.marcarPrincipal).toHaveBeenCalledWith('4');
    pagina.idPorEliminar.set('4');
    pagina.editarDireccion(direccion);
    await pagina.eliminarDireccion();
    expect(direcciones.eliminar).toHaveBeenCalledWith('4');
    expect(pagina.idPorEliminar()).toBeNull();
    expect(pagina.idEnEdicion()).toBeNull();
    expect(pagina.formularioDireccion.controls.direccion.value).toBe('');
  });

  it('permiso de ubicación denegado y fallo síncrono dejan habilitada la alternativa manual', () => {
    const anterior = Object.getOwnPropertyDescriptor(navigator, 'geolocation');
    try {
      Object.defineProperty(navigator, 'geolocation', { configurable: true, value: {
        getCurrentPosition: (_aceptar: PositionCallback, rechazar: PositionErrorCallback) => rechazar({ code: 1 } as GeolocationPositionError),
      } });
      const pagina = TestBed.createComponent(CuentaPage).componentInstance;
      pagina.usarMiUbicacion();
      expect(pagina.localizando()).toBe(false);
      expect(pagina.avisoUbicacion()).toContain('Permiso de ubicación denegado');
      Object.defineProperty(navigator, 'geolocation', { configurable: true, value: {
        getCurrentPosition: () => { throw new Error('no_disponible'); },
      } });
      pagina.usarMiUbicacion();
      expect(pagina.localizando()).toBe(false);
      expect(pagina.avisoUbicacion()).toContain('manualmente');
    } finally {
      if (anterior) Object.defineProperty(navigator, 'geolocation', anterior);
      else Reflect.deleteProperty(navigator, 'geolocation');
    }
  });

  it('mantiene el mapa diferido y las coordenadas manuales antes de abrirlo', async () => {
    const cargar = vi.fn(() => Promise.reject(new Error('no_disponible')));
    TestBed.overrideProvider(CARGAR_LEAFLET, { useValue: cargar });
    vi.spyOn(TestBed.inject(SesionService), 'consultarCuenta').mockResolvedValue(perfil);
    const fixture = TestBed.createComponent(CuentaPage);
    fixture.detectChanges();
    await fixture.componentInstance.cargar();
    fixture.detectChanges();
    const html = fixture.nativeElement as HTMLElement;
    expect(html.querySelector('#direccion-latitud')).not.toBeNull();
    expect(html.querySelector('#direccion-longitud')).not.toBeNull();
    expect(html.textContent).toContain('Mostrar mapa de Junín');
    expect(cargar).not.toHaveBeenCalled();
    fixture.componentInstance.mostrarMapa();
    fixture.detectChanges();
    await vi.waitFor(() => expect(fixture.componentInstance.mapaFallido()).toBe(true));
    fixture.detectChanges();
    expect(fixture.componentInstance.avisoCobertura()).toContain('no permite verificar visualmente');
    expect(html.querySelector('#direccion-latitud')).not.toBeNull();
    expect(html.textContent).toContain('Usar mi ubicación actual');
  });

  const cincoDirecciones = Array.from({ length: 5 }, (_, i) => ({ id_direccion: String(i + 1), direccion: `Calle ${i + 1}`, referencia: null, latitud: '-0.93333333', longitud: '-80.20000000', principal: i === 0 }));

  it('con cinco direcciones no permite agregar otra, informa el límite y no llama al Backend; editar una existente sigue permitido', async () => {
    direcciones.listar.mockResolvedValue(cincoDirecciones);
    direcciones.guardar.mockReset().mockResolvedValue(cincoDirecciones[1]);
    vi.spyOn(TestBed.inject(SesionService), 'consultarCuenta').mockResolvedValue(perfil);
    const fixture = TestBed.createComponent(CuentaPage);
    fixture.detectChanges();
    await fixture.componentInstance.cargar();
    await vi.waitFor(() => expect(fixture.componentInstance.direcciones()).toHaveLength(5));
    fixture.detectChanges();
    const pagina = fixture.componentInstance;
    const html = fixture.nativeElement as HTMLElement;
    expect(pagina.limiteAlcanzado()).toBe(true);
    expect(html.textContent).toContain('Direcciones guardadas: 5 de 5 permitidas.');
    expect(html.textContent).toContain('Alcanzó el límite de 5 direcciones');
    const guardar = Array.from(html.querySelectorAll('button[type="submit"]')).find((b) => b.textContent?.includes('Guardar dirección')) as HTMLButtonElement;
    expect(guardar.disabled).toBe(true);
    pagina.formularioDireccion.patchValue({ direccion: 'Calle nueva' });
    await pagina.guardarDireccion();
    expect(direcciones.guardar).not.toHaveBeenCalled();
    expect(pagina.avisoDirecciones()).toContain('límite de 5 direcciones');
    pagina.editarDireccion(cincoDirecciones[1]);
    expect(pagina.limiteAlcanzado()).toBe(false);
    await pagina.guardarDireccion();
    expect(direcciones.guardar).toHaveBeenCalledWith(expect.objectContaining({ direccion: 'Calle 2' }), '2');
  });

  it.each([
    [400, 'entrada_invalida', 'Revise la dirección y las coordenadas'],
    [401, 'sesion_no_valida', 'La sesión venció'],
    [404, 'no_encontrado', 'ya no está disponible'],
    [409, 'limite_direcciones', 'límite de 5 direcciones'],
    [409, 'direccion_en_uso', 'utilizada por un pedido'],
    [422, 'fuera_de_cobertura', 'fuera de la cobertura de domicilio de Junín'],
    [422, 'direccion_sin_ubicacion', 'no tiene ubicación'],
  ])('al guardar, el error %i %s se muestra en español y conserva lo escrito', async (estado, codigo, texto) => {
    vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    direcciones.guardar.mockReset().mockRejectedValue(new DireccionError(estado, codigo));
    const pagina = TestBed.createComponent(CuentaPage).componentInstance;
    pagina.formularioDireccion.patchValue({ direccion: 'Calle Central' });
    await pagina.guardarDireccion();
    expect(pagina.avisoDirecciones()).toContain(texto);
    expect(pagina.formularioDireccion.controls.direccion.value).toBe('Calle Central');
    expect(pagina.guardandoDireccion()).toBe(false);
  });

  it('las coordenadas fuera de Ecuador solo generan una ayuda y no impiden guardar; el Backend decide', async () => {
    direcciones.cobertura.mockReset().mockResolvedValue(false);
    direcciones.guardar.mockReset().mockResolvedValue({ id_direccion: '9', direccion: 'Calle', referencia: null, latitud: '40.41680000', longitud: '-3.70380000', principal: true });
    const pagina = TestBed.createComponent(CuentaPage).componentInstance;
    pagina.formularioDireccion.patchValue({ direccion: 'Calle', latitud: '40.41680000', longitud: '-3.70380000' });
    expect(pagina.avisoRangoEcuador()).toContain('fuera de Ecuador');
    await pagina.guardarDireccion();
    expect(direcciones.guardar).toHaveBeenCalledWith(expect.objectContaining({ latitud: '40.41680000', longitud: '-3.70380000' }), undefined);
    pagina.formularioDireccion.patchValue({ latitud: '-0.93440000', longitud: '-80.21280000' });
    expect(pagina.avisoRangoEcuador()).toBe('');
    pagina.formularioDireccion.patchValue({ latitud: '', longitud: '' });
    expect(pagina.avisoRangoEcuador()).toBe('');
  });

  it('al editar una dirección con ubicación se abre el mapa y mover el marcador actualiza latitud y longitud antes de guardar', async () => {
    const direccion = { id_direccion: '4', direccion: 'Calle Central', referencia: null, latitud: '-0.93333333', longitud: '-80.20000000', principal: true };
    direcciones.cobertura.mockReset().mockResolvedValue(true);
    direcciones.guardar.mockReset().mockResolvedValue({ ...direccion, latitud: '-0.93440000', longitud: '-80.21280000' });
    direcciones.listar.mockResolvedValue([direccion]);
    const pagina = TestBed.createComponent(CuentaPage).componentInstance;
    await pagina.cargarDirecciones();
    pagina.editarDireccion(direccion);
    expect(pagina.mapaVisible()).toBe(true);
    pagina.marcarPunto({ latitud: '-0.93440000', longitud: '-80.21280000' });
    expect(pagina.formularioDireccion.controls.latitud.value).toBe('-0.93440000');
    expect(pagina.formularioDireccion.controls.longitud.value).toBe('-80.21280000');
    await pagina.guardarDireccion();
    expect(direcciones.guardar).toHaveBeenCalledWith(expect.objectContaining({ latitud: '-0.93440000', longitud: '-80.21280000' }), '4');
    pagina.editarDireccion({ ...direccion, latitud: null, longitud: null });
    expect(pagina.mapaVisible()).toBe(false);
  });

  it('anti-rebote E15 consulta solo el último punto y muestra fuera sin impedir guardar', async () => {
    const pagina = TestBed.createComponent(CuentaPage).componentInstance;
    direcciones.cobertura.mockReset().mockResolvedValue(false);
    vi.useFakeTimers();
    pagina.marcarPunto({ latitud: '-0.93000000', longitud: '-80.21000000' });
    pagina.marcarPunto({ latitud: '-0.93440000', longitud: '-80.21280000' });
    expect(pagina.formularioDireccion.controls.latitud.value).toBe('-0.93440000');
    await vi.advanceTimersByTimeAsync(400);
    expect(direcciones.cobertura).toHaveBeenCalledOnce();
    expect(direcciones.cobertura).toHaveBeenCalledWith('-0.93440000', '-80.21280000');
    expect(pagina.avisoCobertura()).toContain('fuera de la cobertura');
    pagina.formularioDireccion.controls.direccion.setValue('Calle Central');
    direcciones.guardar.mockResolvedValue({ id_direccion: '2', direccion: 'Calle Central', referencia: null, latitud: '-0.93440000', longitud: '-80.21280000', principal: true });
    await pagina.guardarDireccion();
    expect(direcciones.guardar).toHaveBeenCalledWith(expect.objectContaining({ latitud: '-0.93440000', longitud: '-80.21280000' }), undefined);
  });

  it('al editar o guardar cancela E15 pendiente; un fallo deja constancia de cobertura no verificada', async () => {
    const pagina = TestBed.createComponent(CuentaPage).componentInstance;
    direcciones.cobertura.mockReset().mockRejectedValue(new Error('red'));
    vi.useFakeTimers();
    pagina.marcarPunto({ latitud: '-0.93000000', longitud: '-80.21000000' });
    pagina.nuevaDireccion();
    await vi.advanceTimersByTimeAsync(400);
    expect(direcciones.cobertura).not.toHaveBeenCalled();
    pagina.marcarPunto({ latitud: '-0.93000000', longitud: '-80.21000000' });
    await vi.advanceTimersByTimeAsync(400);
    expect(pagina.avisoCobertura()).toContain('No se pudo verificar la cobertura');
  });

  it('solicita el código, enfoca el segundo paso, confirma y muestra el correo actualizado', async () => {
    const sesion = TestBed.inject(SesionService);
    vi.spyOn(sesion, 'consultarCuenta').mockResolvedValue(perfil);
    const solicitar = vi.spyOn(sesion, 'solicitarCambioCorreo').mockResolvedValue({ solicitud: 'firmada', expira_en_segundos: 900 });
    const verificar = vi.spyOn(sesion, 'verificarCambioCorreo').mockResolvedValue('nuevo@test.local');
    const fixture = TestBed.createComponent(CuentaPage);
    fixture.detectChanges();
    await fixture.componentInstance.cargar();
    fixture.detectChanges();
    const pagina = fixture.componentInstance;
    const html = fixture.nativeElement as HTMLElement;
    expect(html.textContent).toContain('Cambiar correo');
    pagina.abrirCambioCorreo();
    fixture.detectChanges();
    expect(html.querySelector('input#correo-nuevo')).not.toBeNull();
    expect(html.querySelector('#correo-codigo')).toBeNull();
    pagina.formularioCorreo.setValue({ correo_nuevo: 'nuevo@test.local', contrasena: 'clave-actual' });
    await pagina.solicitarCorreo();
    fixture.detectChanges();
    await vi.waitFor(() => expect(document.activeElement).toBe(html.querySelector('#correo-codigo')));
    expect(solicitar).toHaveBeenCalledWith({ correo_nuevo: 'nuevo@test.local', contrasena: 'clave-actual' });
    expect(pagina.formularioCorreo.controls.contrasena.value).toBe('');
    expect(html.querySelector('[aria-live="polite"]')?.textContent).toContain('vence en 15 minutos');
    pagina.formularioCodigo.controls.codigo.setValue('123456');
    await pagina.verificarCorreo();
    fixture.detectChanges();
    expect(verificar).toHaveBeenCalledWith({ solicitud: 'firmada', codigo: '123456' });
    expect(pagina.pasoCorreo()).toBe('cerrado');
    expect(pagina.formularioCodigo.controls.codigo.value).toBe('');
    expect(html.querySelector('.dato-correo')?.textContent).toContain('nuevo@test.local');
    expect(pagina.avisoCorreo()).toBe('Correo actualizado correctamente.');
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });

  it('valida correo nuevo y código de seis dígitos antes de solicitar o verificar', async () => {
    const sesion = TestBed.inject(SesionService);
    const solicitar = vi.spyOn(sesion, 'solicitarCambioCorreo').mockResolvedValue({ solicitud: 'firmada', expira_en_segundos: 900 });
    const verificar = vi.spyOn(sesion, 'verificarCambioCorreo').mockResolvedValue('nuevo@test.local');
    const pagina = TestBed.createComponent(CuentaPage).componentInstance;
    pagina.cargando.set(false);
    pagina.perfil.set(perfil);
    pagina.abrirCambioCorreo();
    pagina.formularioCorreo.setValue({ correo_nuevo: 'incorrecto', contrasena: 'clave' });
    await pagina.solicitarCorreo();
    expect(pagina.errorCorreo('correo_nuevo')).toContain('formato');
    pagina.formularioCorreo.controls.correo_nuevo.setValue(perfil.correo);
    await pagina.solicitarCorreo();
    expect(pagina.avisoCorreo()).toContain('diferente');
    expect(solicitar).not.toHaveBeenCalled();
    pagina.formularioCorreo.controls.correo_nuevo.setValue('nuevo@test.local');
    await pagina.solicitarCorreo();
    pagina.formularioCodigo.controls.codigo.setValue('12345a');
    await pagina.verificarCorreo();
    expect(pagina.errorCorreo('codigo')).toContain('6 dígitos');
    expect(verificar).not.toHaveBeenCalled();
  });

  it('cancelar descarta el token, el código y la contraseña; una nueva solicitud no puede reutilizarlo', async () => {
    const sesion = TestBed.inject(SesionService);
    vi.spyOn(sesion, 'solicitarCambioCorreo').mockResolvedValue({ solicitud: 'firmada', expira_en_segundos: 900 });
    const verificar = vi.spyOn(sesion, 'verificarCambioCorreo');
    const pagina = TestBed.createComponent(CuentaPage).componentInstance;
    pagina.cargando.set(false);
    pagina.perfil.set(perfil);
    pagina.abrirCambioCorreo();
    pagina.formularioCorreo.setValue({ correo_nuevo: 'nuevo@test.local', contrasena: 'clave' });
    await pagina.solicitarCorreo();
    pagina.formularioCodigo.controls.codigo.setValue('123456');
    pagina.cancelarCambioCorreo();
    expect(pagina.pasoCorreo()).toBe('cerrado');
    expect(pagina.formularioCorreo.controls.contrasena.value).toBe('');
    expect(pagina.formularioCodigo.controls.codigo.value).toBe('');
    await pagina.verificarCorreo();
    expect(verificar).not.toHaveBeenCalled();
    pagina.abrirCambioCorreo();
    expect(pagina.pasoCorreo()).toBe('solicitud');
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });

  it.each([
    [403, 'credenciales_invalidas', 'solicitud', 'contraseña actual es incorrecta'],
    [400, 'entrada_invalida', 'solicitud', 'Revise el correo nuevo'],
    [503, 'correo_no_configurado', 'solicitud', 'servicio de correo no está disponible'],
    [409, 'correo_no_disponible', 'verificacion', 'correo no está disponible'],
    [400, 'codigo_invalido', 'verificacion', 'código es incorrecto o venció'],
    [503, 'correo_no_disponible', 'verificacion', 'servicio de correo no está disponible'],
  ] as const)('muestra %i %s en %s sin revelar secretos', async (estado, codigo, paso, mensaje) => {
    const sesion = TestBed.inject(SesionService);
    vi.spyOn(sesion, 'solicitarCambioCorreo').mockImplementation(async () => {
      if (paso === 'solicitud') throw new AccesoError(estado, codigo);
      return { solicitud: 'firmada', expira_en_segundos: 900 };
    });
    vi.spyOn(sesion, 'verificarCambioCorreo').mockRejectedValue(new AccesoError(estado, codigo));
    const pagina = TestBed.createComponent(CuentaPage).componentInstance;
    pagina.cargando.set(false);
    pagina.perfil.set(perfil);
    pagina.abrirCambioCorreo();
    pagina.formularioCorreo.setValue({ correo_nuevo: 'nuevo@test.local', contrasena: 'clave' });
    await pagina.solicitarCorreo();
    if (paso === 'verificacion') {
      pagina.formularioCodigo.controls.codigo.setValue('111111');
      await pagina.verificarCorreo();
      expect(pagina.formularioCodigo.controls.codigo.value).toBe('');
    }
    expect(pagina.avisoCorreo()).toContain(mensaje);
    expect(pagina.avisoCorreo()).not.toContain('firmada');
    expect(pagina.formularioCorreo.controls.contrasena.value).toBe('');
  });

  it.each(['solicitud', 'verificacion'] as const)('429 en %s bloquea reintentos hasta Retry-After', async (paso) => {
    const sesion = TestBed.inject(SesionService);
    const solicitar = vi.spyOn(sesion, 'solicitarCambioCorreo').mockImplementation(async () => {
      if (paso === 'solicitud') throw new AccesoError(429, 'demasiados_intentos', 2);
      return { solicitud: 'firmada', expira_en_segundos: 900 };
    });
    const verificar = vi.spyOn(sesion, 'verificarCambioCorreo').mockRejectedValue(new AccesoError(429, 'demasiados_intentos', 2));
    const pagina = TestBed.createComponent(CuentaPage).componentInstance;
    pagina.cargando.set(false);
    pagina.perfil.set(perfil);
    pagina.abrirCambioCorreo();
    pagina.formularioCorreo.setValue({ correo_nuevo: 'nuevo@test.local', contrasena: 'clave' });
    await pagina.solicitarCorreo();
    if (paso === 'verificacion') {
      pagina.formularioCodigo.controls.codigo.setValue('123456');
      await pagina.verificarCorreo();
    }
    expect(pagina.esperaCorreo()).toBe(true);
    expect(pagina.avisoCorreo()).toContain('Espere 2 segundos');
    await (paso === 'solicitud' ? pagina.solicitarCorreo() : pagina.verificarCorreo());
    expect(paso === 'solicitud' ? solicitar : verificar).toHaveBeenCalledOnce();
    pagina.ngOnDestroy();
  });

  it.each(['solicitud', 'verificacion'] as const)('401 en %s descarta la solicitud y dirige a acceso', async (paso) => {
    const sesion = TestBed.inject(SesionService);
    vi.spyOn(sesion, 'solicitarCambioCorreo').mockImplementation(async () => {
      if (paso === 'solicitud') throw new AccesoError(401, 'sesion_no_valida');
      return { solicitud: 'firmada', expira_en_segundos: 900 };
    });
    vi.spyOn(sesion, 'verificarCambioCorreo').mockRejectedValue(new AccesoError(401, 'sesion_no_valida'));
    const navegar = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const pagina = TestBed.createComponent(CuentaPage).componentInstance;
    pagina.cargando.set(false);
    pagina.perfil.set(perfil);
    pagina.abrirCambioCorreo();
    pagina.formularioCorreo.setValue({ correo_nuevo: 'nuevo@test.local', contrasena: 'clave' });
    await pagina.solicitarCorreo();
    if (paso === 'verificacion') {
      pagina.formularioCodigo.controls.codigo.setValue('123456');
      await pagina.verificarCorreo();
    }
    expect(pagina.avisoCorreo()).toContain('sesión venció');
    expect(pagina.pasoCorreo()).toBe('cerrado');
    expect(navegar).toHaveBeenCalledWith('/acceso');
  });
});
