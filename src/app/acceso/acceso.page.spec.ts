import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { vi } from 'vitest';

import { AccesoPage } from './acceso.page';
import { SesionService } from './sesion.service';
import { EstadoCompra } from '../demo/compra-estado';
import { PedidosService, type Cotizacion } from '../demo/pedidos.service';
import { tiendaGuard } from '../app.routes';

const jwtDe = (sub: string) => `cabecera.${btoa(JSON.stringify({ sub }))}.firma`;

describe('AccesoPage (identidad)', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
  });

  afterEach(() => vi.restoreAllMocks());

  function registro(pagina: AccesoPage): void {
    pagina.cambiarModo('registro');
    pagina.formulario.patchValue({
      nombre: 'Ejemplo', nacimiento: '1990-01-01', correo: 'ejemplo@test.local',
      telefono: '0999999999', contrasena: 'clave-segura', terminos: true,
    });
  }

  it('no aplica la reserva de barras Android al anfitrión web', () => {
    const fixture = TestBed.createComponent(AccesoPage);
    fixture.detectChanges();
    expect(fixture.componentInstance.nativo).toBe(false);
    expect((fixture.nativeElement as HTMLElement).classList.contains('acceso-nativo')).toBe(false);
  });

  it('no precarga credenciales ni envía formularios incompletos', async () => {
    const fetchEspia = vi.spyOn(globalThis, 'fetch');
    const pagina = TestBed.createComponent(AccesoPage).componentInstance;
    expect(pagina.formulario.controls.correo.value).toBe('');
    expect(pagina.formulario.controls.contrasena.value).toBe('');
    await pagina.enviar();
    expect(pagina.error('correo')).toBe('Este campo es obligatorio.');
    expect(fetchEspia).not.toHaveBeenCalled();
  });

  it('valida el formato del correo y la contraseña', () => {
    const pagina = TestBed.createComponent(AccesoPage).componentInstance;
    pagina.formulario.patchValue({ correo: 'no-es-correo', contrasena: '123' });
    pagina.enviar();
    expect(pagina.error('correo')).toBe('Revisa el formato del correo.');
    expect(pagina.error('contrasena')).toBe('La contraseña debe tener al menos 8 caracteres.');
  });

  it('impide continuar con fecha de menor o sin aceptar términos', () => {
    const pagina = TestBed.createComponent(AccesoPage).componentInstance;
    pagina.cambiarModo('registro');
    const menor = new Date();
    menor.setFullYear(menor.getFullYear() - 17);
    const fecha = `${menor.getFullYear()}-${String(menor.getMonth() + 1).padStart(2, '0')}-${String(menor.getDate()).padStart(2, '0')}`;
    pagina.formulario.patchValue({ nombre: 'Ejemplo', nacimiento: fecha, correo: 'ejemplo@test.local', telefono: '0999999999', contrasena: 'clave-segura' });
    pagina.enviar();
    expect(pagina.error('nacimiento')).toBe('Debes tener al menos 18 años para registrarte.');
    expect(pagina.error('terminos')).toBe('Debes aceptar los términos y condiciones.');
    expect(pagina.procesando()).toBe(false);
  });

  it('registra por contrato y vuelve a inicio sin conservar la contraseña', async () => {
    const fetchEspia = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 201 }));
    const pagina = TestBed.createComponent(AccesoPage).componentInstance;
    registro(pagina);
    await pagina.enviar();
    expect(fetchEspia).toHaveBeenCalledWith('/api/usuarios/registro', expect.objectContaining({
      method: 'POST',
    }));
    expect(JSON.parse(fetchEspia.mock.calls[0][1]?.body as string)).toEqual({
      nombre_completo: 'Ejemplo', fecha_nacimiento: '1990-01-01', correo: 'ejemplo@test.local',
      telefono: '0999999999', contrasena: 'clave-segura', acepta_terminos: true,
    });
    expect(pagina.modo()).toBe('inicio');
    expect(pagina.aviso()).toBe('Cuenta creada. Ya puedes iniciar sesión.');
    expect(pagina.formulario.controls.contrasena.value).toBe('');
  });

  it('muestra un aviso genérico ante el 409 sin confirmar el correo', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ error: 'correo_duplicado' }), { status: 409 }));
    const pagina = TestBed.createComponent(AccesoPage).componentInstance;
    registro(pagina);
    await pagina.enviar();
    expect(pagina.aviso()).toBe('No se pudo completar el registro con esos datos. Revise la información o inicie sesión si ya tiene una cuenta.');
    expect(pagina.aviso()).not.toContain('existe');
    expect(pagina.aviso()).not.toContain('ese correo');
    expect(pagina.formulario.controls.contrasena.value).toBe('');
  });

  it('inicia sesión, solo mantiene el token en memoria y navega a tienda', async () => {
    const fetchEspia = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ token: 'token-de-prueba' }), { status: 200 }));
    const navegar = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const pagina = TestBed.createComponent(AccesoPage).componentInstance;
    pagina.formulario.patchValue({ correo: 'ejemplo@test.local', contrasena: 'clave-segura' });
    await pagina.enviar();
    expect(fetchEspia).toHaveBeenCalledWith('/api/usuarios/sesion', expect.objectContaining({ method: 'POST' }));
    expect(TestBed.inject(SesionService).tieneSesion).toBe(true);
    expect(navegar).toHaveBeenCalledWith('/tienda');
    expect(pagina.formulario.controls.contrasena.value).toBe('');
  });

  it('informa credenciales inválidas (401)', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ error: 'credenciales_no_validas' }), { status: 401 }));
    const pagina = TestBed.createComponent(AccesoPage).componentInstance;
    pagina.formulario.patchValue({ correo: 'ejemplo@test.local', contrasena: 'clave-segura' });
    await pagina.enviar();
    expect(pagina.aviso()).toBe('Correo o contraseña no válidos.');
    expect(TestBed.inject(SesionService).tieneSesion).toBe(false);
  });

  it('muestra alternativa de reintento al fallar la red', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('network'));
    const fixture = TestBed.createComponent(AccesoPage);
    const pagina = fixture.componentInstance;
    pagina.formulario.patchValue({ correo: 'ejemplo@test.local', contrasena: 'clave-segura' });
    await pagina.enviar();
    fixture.detectChanges();
    expect(pagina.aviso()).toBe('No se puede conectar');
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Reintentar');
    pagina.reintentar();
    expect(pagina.aviso()).toBeNull();
  });

  it('ofrece dos pasos por correo y la alternativa presencial dentro de acceso', () => {
    const fixture = TestBed.createComponent(AccesoPage);
    fixture.detectChanges();
    const texto = (fixture.nativeElement as HTMLElement).textContent;
    expect(texto).toContain('¿Olvidó su contraseña?');
    expect(texto).toContain('verificar presencialmente su identidad');
    expect(texto).toContain('Enviar código');
    expect(texto).toContain('Ya tengo un código');
    expect((fixture.nativeElement as HTMLElement).querySelector('#recuperacion-codigo')).toBeNull();
    fixture.componentInstance.formularioRecuperacion.controls.correo.setValue('cuenta@test.local');
    fixture.componentInstance.usarCodigoAdministrador();
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('#recuperacion-codigo')).not.toBeNull();
    expect(texto).not.toContain('r1.codigo');
  });

  it('solicita código con respuesta neutral y no lo guarda en almacenamiento', async () => {
    const fetchEspia = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ solicitud: 'aceptada' }), { status: 202 }));
    const pagina = TestBed.createComponent(AccesoPage).componentInstance;
    pagina.formularioRecuperacion.controls.correo.setValue('cuenta@test.local');
    await pagina.solicitarCodigo();
    expect(fetchEspia).toHaveBeenCalledWith('/api/usuarios/recuperacion/solicitud', expect.objectContaining({ method: 'POST' }));
    expect(JSON.parse(fetchEspia.mock.calls[0][1]?.body as string)).toEqual({ correo: 'cuenta@test.local' });
    expect(pagina.pasoRecuperacion()).toBe(2);
    expect(pagina.avisoRecuperacion()).toBe('Si el correo está registrado, recibirá un código en unos minutos. Vigencia: 15 minutos.');
    expect(pagina.esperaReenvio()).toBe(60);
    await pagina.solicitarCodigo();
    expect(fetchEspia).toHaveBeenCalledTimes(1);
    expect(localStorage.length + sessionStorage.length).toBe(0);
    pagina.ngOnDestroy();
  });

  it('aplica Retry-After del límite y mantiene un mensaje neutral', async () => {
    const fetchEspia = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ error: 'demasiadas_solicitudes' }), { status: 429, headers: { 'Retry-After': '90' } }));
    const pagina = TestBed.createComponent(AccesoPage).componentInstance;
    pagina.formularioRecuperacion.controls.correo.setValue('cuenta@test.local');
    await pagina.solicitarCodigo();
    expect(pagina.pasoRecuperacion()).toBe(1);
    expect(pagina.esperaReenvio()).toBe(90);
    expect(pagina.avisoRecuperacion()).toContain('90 segundos');
    await pagina.solicitarCodigo();
    expect(fetchEspia).toHaveBeenCalledTimes(1);
    pagina.ngOnDestroy();
  });

  it('permite reenviar después de 60 segundos y conserva la espera si se cierra el diálogo', async () => {
    vi.useFakeTimers();
    try {
      const fetchEspia = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ solicitud: 'aceptada' }), { status: 202 }));
      const pagina = TestBed.createComponent(AccesoPage).componentInstance;
      pagina.formularioRecuperacion.controls.correo.setValue('cuenta@test.local');
      await pagina.solicitarCodigo();
      pagina.formularioRecuperacion.patchValue({ codigo: 'codigo', contrasena_nueva: 'nueva-clave-segura', confirmar_contrasena: 'nueva-clave-segura' });
      pagina.restaurarFoco();
      expect(pagina.formularioRecuperacion.getRawValue()).toEqual({ correo: '', codigo: '', contrasena_nueva: '', confirmar_contrasena: '' });
      expect(pagina.esperaReenvio()).toBe(60);
      vi.advanceTimersByTime(60_000);
      expect(pagina.esperaReenvio()).toBe(0);
      pagina.formularioRecuperacion.controls.correo.setValue('cuenta@test.local');
      await pagina.solicitarCodigo();
      expect(fetchEspia).toHaveBeenCalledTimes(2);
      pagina.ngOnDestroy();
    } finally {
      vi.useRealTimers();
    }
  });

  it('valida ambos pasos, las mismas reglas del registro y la coincidencia antes del canje', async () => {
    const fetchEspia = vi.spyOn(globalThis, 'fetch');
    const pagina = TestBed.createComponent(AccesoPage).componentInstance;
    await pagina.enviarRecuperacion();
    await pagina.solicitarCodigo();
    expect(pagina.errorRecuperacion('correo')).toBe('Este campo es obligatorio.');
    pagina.formularioRecuperacion.patchValue({ correo: 'cuenta@test.local', codigo: 'r1.codigo', contrasena_nueva: '1234567', confirmar_contrasena: '1234567' });
    pagina.usarCodigoAdministrador();
    await pagina.enviarRecuperacion();
    expect(pagina.errorRecuperacion('contrasena_nueva')).toBe('La contraseña debe tener al menos 8 caracteres.');
    pagina.formularioRecuperacion.controls.contrasena_nueva.setValue('x'.repeat(129));
    await pagina.enviarRecuperacion();
    expect(pagina.errorRecuperacion('contrasena_nueva')).toBe('Máximo 128 caracteres.');
    pagina.formularioRecuperacion.controls.contrasena_nueva.setValue('nueva-clave-segura');
    pagina.formularioRecuperacion.controls.confirmar_contrasena.setValue('clave-distinta');
    await pagina.enviarRecuperacion();
    expect(pagina.errorRecuperacion('confirmar_contrasena')).toBe('Las contraseñas no coinciden.');
    expect(fetchEspia).not.toHaveBeenCalled();
  });

  it('muestra el código corto pegado en mayúsculas con guion y conserva intacto el largo del Administrador', () => {
    const fixture = TestBed.createComponent(AccesoPage);
    const pagina = fixture.componentInstance;
    pagina.formularioRecuperacion.controls.correo.setValue('cuenta@test.local');
    pagina.usarCodigoAdministrador();
    fixture.detectChanges();
    const input = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('#recuperacion-codigo')!;
    expect(input.getAttribute('autocapitalize')).toBe('characters');
    expect(input.getAttribute('autocomplete')).toBe('one-time-code');
    expect(input.getAttribute('spellcheck')).toBe('false');
    expect(input.getAttribute('aria-describedby')).toContain('recuperacion-ayuda-codigo');
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Código de 8 caracteres del correo (XXXX-XXXX) o el código largo entregado por el Administrador.');
    input.value = ' abcd - o i l 2 ';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(input.value).toBe('ABCD-OIL2');
    expect(pagina.formularioRecuperacion.controls.codigo.value).toBe('ABCD-OIL2');
    const largo = `r1.${'aBcDef0123'.repeat(11)}`;
    input.value = largo;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(input.value).toBe(largo);
    expect(pagina.formularioRecuperacion.controls.codigo.value).toBe(largo);
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });

  it.each([
    ['abcd-efgh', 'ABCDEFGH'],
    [' aBcD - OiL2 ', 'ABCD0112'],
  ])('normaliza solo el código corto %s al enviarlo', async (codigo, esperado) => {
    const fetchEspia = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ error: 'codigo_no_valido' }), { status: 400 }));
    const pagina = TestBed.createComponent(AccesoPage).componentInstance;
    pagina.formularioRecuperacion.patchValue({ correo: 'cuenta@test.local', codigo, contrasena_nueva: 'nueva-clave-segura', confirmar_contrasena: 'nueva-clave-segura' });
    pagina.usarCodigoAdministrador();
    await pagina.enviarRecuperacion();
    expect(JSON.parse(fetchEspia.mock.calls[0][1]?.body as string).codigo).toBe(esperado);
    expect(pagina.avisoRecuperacion()).toBe('Código incorrecto o vencido. Solicite uno nuevo.');
    expect(pagina.formularioRecuperacion.controls.codigo.value).toBe('');
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });

  it('envía el código presencial largo sin cambios de mayúsculas, guiones ni separadores internos', async () => {
    const fetchEspia = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ error: 'codigo_no_valido' }), { status: 400 }));
    const pagina = TestBed.createComponent(AccesoPage).componentInstance;
    const codigo = `r1.${'aB-09.Cd'.repeat(13)}`;
    pagina.formularioRecuperacion.patchValue({ correo: 'cuenta@test.local', codigo, contrasena_nueva: 'nueva-clave-segura', confirmar_contrasena: 'nueva-clave-segura' });
    pagina.usarCodigoAdministrador();
    await pagina.enviarRecuperacion();
    expect(JSON.parse(fetchEspia.mock.calls[0][1]?.body as string).codigo).toBe(codigo);
    expect(pagina.avisoRecuperacion()).toBe('Código incorrecto o vencido. Solicite uno nuevo.');
  });

  it('canjea el código por contrato, inicia sesión automáticamente y limpia los campos', async () => {
    const fetchEspia = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ restablecido: true }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ token: 'token-de-prueba' }), { status: 200 }));
    const navegar = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const fixture = TestBed.createComponent(AccesoPage);
    const pagina = fixture.componentInstance;
    pagina.cambiarModo('registro');
    pagina.formularioRecuperacion.patchValue({ correo: 'cuenta@test.local', codigo: '  r1.codigo  ', contrasena_nueva: 'nueva-clave-segura', confirmar_contrasena: 'nueva-clave-segura' });
    pagina.usarCodigoAdministrador();
    await pagina.enviarRecuperacion();
    expect(fetchEspia).toHaveBeenCalledWith('/api/usuarios/restablecimiento', expect.objectContaining({ method: 'POST' }));
    expect(JSON.parse(fetchEspia.mock.calls[0][1]?.body as string)).toEqual({ correo: 'cuenta@test.local', codigo: 'r1.codigo', contrasena_nueva: 'nueva-clave-segura' });
    expect(pagina.modo()).toBe('inicio');
    expect(fetchEspia).toHaveBeenCalledWith('/api/usuarios/sesion', expect.objectContaining({ method: 'POST' }));
    expect(JSON.parse(fetchEspia.mock.calls[1][1]?.body as string)).toEqual({ correo: 'cuenta@test.local', contrasena: 'nueva-clave-segura' });
    expect(navegar).toHaveBeenCalledWith('/tienda');
    expect(pagina.formularioRecuperacion.controls.codigo.value).toBe('');
    expect(pagina.formularioRecuperacion.controls.contrasena_nueva.value).toBe('');
    expect(pagina.formularioRecuperacion.controls.confirmar_contrasena.value).toBe('');
    expect(pagina.formularioRecuperacion.controls.correo.value).toBe('');
    expect(pagina.formulario.controls.correo.value).toBe('');
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });

  it('si falla el inicio automático vuelve al acceso con el correo y sin secretos', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ restablecido: true }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'credenciales_no_validas' }), { status: 401 }));
    const pagina = TestBed.createComponent(AccesoPage).componentInstance;
    pagina.formularioRecuperacion.patchValue({ correo: 'cuenta@test.local', codigo: 'codigo', contrasena_nueva: 'nueva-clave-segura', confirmar_contrasena: 'nueva-clave-segura' });
    pagina.usarCodigoAdministrador();
    await pagina.enviarRecuperacion();
    expect(pagina.formulario.controls.correo.value).toBe('cuenta@test.local');
    expect(pagina.formulario.controls.contrasena.value).toBe('');
    expect(pagina.formularioRecuperacion.controls.codigo.value).toBe('');
    expect(pagina.aviso()).toContain('no se pudo iniciar sesión automáticamente');
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });

  it.each([
    [400, 'codigo_no_valido', 'Código incorrecto o vencido. Solicite uno nuevo.'],
    [400, 'contrasena_debil', 'Código incorrecto o vencido. Solicite uno nuevo.'],
    [400, 'entrada_invalida', 'Código incorrecto o vencido. Solicite uno nuevo.'],
    [429, 'demasiados_intentos', 'Demasiados intentos. Espere unos minutos antes de volver a intentarlo.'],
    [503, 'no_disponible', 'El servicio no está disponible.'],
  ])('recovery %i %s da un aviso sin revelar cuentas ni conservar secretos', async (estado, codigo, mensaje) => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ error: codigo }), { status: estado }));
    const pagina = TestBed.createComponent(AccesoPage).componentInstance;
    pagina.formularioRecuperacion.patchValue({ correo: 'cuenta@test.local', codigo: 'r1.codigo', contrasena_nueva: 'nueva-clave-segura', confirmar_contrasena: 'nueva-clave-segura' });
    pagina.usarCodigoAdministrador();
    await pagina.enviarRecuperacion();
    expect(pagina.avisoRecuperacion()).toBe(mensaje);
    expect(pagina.avisoRecuperacion()).not.toContain('cuenta@test.local');
    expect(pagina.formularioRecuperacion.controls.codigo.value).toBe('');
    expect(pagina.formularioRecuperacion.controls.contrasena_nueva.value).toBe('');
    expect(pagina.formularioRecuperacion.controls.confirmar_contrasena.value).toBe('');
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });

  it('servicio: exige 202 y confirmación neutra en la solicitud', async () => {
    const sesion = TestBed.inject(SesionService);
    const fetchEspia = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ solicitud: 'aceptada' }), { status: 202 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ solicitud: 'otra' }), { status: 202 }));
    await sesion.solicitarRecuperacion('cuenta@test.local');
    expect(fetchEspia.mock.calls[0][1]).toEqual(expect.objectContaining({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ correo: 'cuenta@test.local' }) }));
    await expect(sesion.solicitarRecuperacion('otro@test.local')).rejects.toMatchObject({ estado: 503, codigo: 'respuesta_invalida' });
  });

  it('servicio: no autentica ni guarda credenciales al restablecer y rechaza respuestas sin confirmación', async () => {
    const sesion = TestBed.inject(SesionService);
    const fetchEspia = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({ restablecido: true }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ restablecido: false }), { status: 200 }));
    const datos = { correo: 'cuenta@test.local', codigo: 'r1.codigo', contrasena_nueva: 'nueva-clave-segura' };
    await sesion.restablecer(datos);
    expect(fetchEspia.mock.calls[0][1]).toEqual(expect.objectContaining({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(datos) }));
    expect(sesion.tieneSesion).toBe(false);
    expect(localStorage.length + sessionStorage.length).toBe(0);
    await expect(sesion.restablecer(datos)).rejects.toMatchObject({ estado: 503, codigo: 'respuesta_invalida' });
  });

  it('guard: redirige sin sesión y consulta el perfil Usuario con Bearer', async () => {
    const router = TestBed.inject(Router);
    const sesion = TestBed.inject(SesionService);
    const comprobar = () => TestBed.runInInjectionContext(() => tiendaGuard({} as never, {} as never));
    expect(await comprobar()).toEqual(router.parseUrl('/acceso'));
    const fetchEspia = vi.spyOn(globalThis, 'fetch');
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ token: jwtDe('1') }), { status: 200 }));
    await sesion.iniciar('ejemplo@test.local', 'clave-segura');
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ rol: 'Usuario' }), { status: 200 }));
    expect(await comprobar()).toBe(true);
    expect(fetchEspia).toHaveBeenLastCalledWith('/api/usuarios/perfil', expect.objectContaining({
      headers: { Authorization: `Bearer ${jwtDe('1')}` },
    }));
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'no_autorizado' }), { status: 401 }));
    expect(await comprobar()).toEqual(router.parseUrl('/acceso'));
    expect(sesion.tieneSesion).toBe(false);
  });

  it.each(['401', 'error de red'])('al fallar perfil (%s) reduce compra del titular verificado antes de borrar el JWT', async (fallo) => {
    const fetchEspia = vi.spyOn(globalThis, 'fetch');
    const sesion = TestBed.inject(SesionService);
    const compra = TestBed.inject(EstadoCompra);
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ token: jwtDe('1') }), { status: 200 }));
    await sesion.iniciar('cuenta@test.local', 'contraseña');
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ rol: 'Usuario' }), { status: 200 }));
    expect(await sesion.perfilUsuario()).toBe(true);
    compra.guardar('1', { fase: 'enviando', cotizacion: { token: 'cotizacion.firma', detalles: [] } as unknown as Cotizacion, observaciones: 'Privado' });
    if (fallo === '401') fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'sesion_no_valida' }), { status: 401 }));
    else fetchEspia.mockRejectedValueOnce(new TypeError('red caída'));
    expect(await sesion.perfilUsuario()).toBe(false);
    expect(sesion.credencial).toBeNull();
    expect(compra.leer('1')).toEqual({ token: 'cotizacion.firma', fase: 'resultado_desconocido' });
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });

  it('tras fallo del perfil el mismo titular recupera marcador; otro perfil verificado lo borra', async () => {
    const fetchEspia = vi.spyOn(globalThis, 'fetch');
    const sesion = TestBed.inject(SesionService);
    const compra = TestBed.inject(EstadoCompra);
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ token: jwtDe('1') }), { status: 200 }));
    await sesion.iniciar('cuenta@test.local', 'contraseña');
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ rol: 'Usuario' }), { status: 200 }));
    expect(await sesion.perfilUsuario()).toBe(true);
    compra.guardar('1', { fase: 'resultado_desconocido', cotizacion: { token: 'compra.firma' } as Cotizacion, observaciones: 'Privado' });
    fetchEspia.mockRejectedValueOnce(new TypeError('red caída'));
    expect(await sesion.perfilUsuario()).toBe(false);
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ token: jwtDe('1') }), { status: 200 }));
    await sesion.iniciar('cuenta@test.local', 'contraseña');
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ rol: 'Usuario' }), { status: 200 }));
    expect(await sesion.perfilUsuario()).toBe(true);
    expect(compra.leer('1')).toEqual({ token: 'compra.firma', fase: 'resultado_desconocido' });
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ token: jwtDe('2') }), { status: 200 }));
    await sesion.iniciar('otra@test.local', 'contraseña');
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ rol: 'Usuario' }), { status: 200 }));
    expect(await sesion.perfilUsuario()).toBe(true);
    expect(compra.leer('2')).toBeNull();
    expect(compra.leer('1')).toBeNull();
  });

  it('invalidación directa reduce y cierre voluntario elimina incluso el marcador incierto', async () => {
    const fetchEspia = vi.spyOn(globalThis, 'fetch');
    const sesion = TestBed.inject(SesionService);
    const compra = TestBed.inject(EstadoCompra);
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ token: jwtDe('1') }), { status: 200 }));
    await sesion.iniciar('cuenta@test.local', 'contraseña');
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ rol: 'Usuario' }), { status: 200 }));
    expect(await sesion.perfilUsuario()).toBe(true);
    compra.guardar('1', { fase: 'enviando', token: 'compra.firma', observaciones: 'Privado' });
    sesion.invalidar();
    expect(compra.leer('1')).toEqual({ token: 'compra.firma', fase: 'resultado_desconocido' });
    await sesion.cerrar();
    expect(compra.leer('1')).toBeNull();
    expect(sesion.credencial).toBeNull();
  });

  it.each([
    ['E17', (pedidos: PedidosService) => pedidos.cotizar([{ id_producto: '1', cantidad: 1 }])],
    ['E1', (pedidos: PedidosService) => pedidos.registrar({ token: 'firma', total_cotizado: '1.00' } as Cotizacion, '')],
    ['E2', (pedidos: PedidosService) => pedidos.listar()],
    ['E3', (pedidos: PedidosService) => pedidos.detalle('1')],
  ] as const)('401 tardío de %s no invalida sesión nueva con JWT idéntico; 401 vigente sí', async (_ruta, llamar) => {
    const fetchEspia = vi.spyOn(globalThis, 'fetch');
    const sesion = TestBed.inject(SesionService);
    const compra = TestBed.inject(EstadoCompra);
    const pedidos = TestBed.inject(PedidosService);
    const token = jwtDe('1');
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ token }), { status: 200 }));
    await sesion.iniciar('usuario@test.local', 'contraseña');
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ rol: 'Usuario' }), { status: 200 }));
    expect(await sesion.perfilUsuario()).toBe(true);
    let responder!: (respuesta: Response) => void;
    fetchEspia.mockImplementationOnce(() => new Promise<Response>((resolve) => { responder = resolve; }));
    const anterior = llamar(pedidos);
    fetchEspia.mockResolvedValueOnce(new Response(null, { status: 204 })); // DELETE de sesión anterior.
    await sesion.cerrar();
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ token }), { status: 200 }));
    await sesion.iniciar('usuario@test.local', 'contraseña');
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ rol: 'Usuario' }), { status: 200 }));
    expect(await sesion.perfilUsuario()).toBe(true);
    compra.guardar('1', { fase: 'enviando', token: 'compra-nueva.firma', observaciones: 'De la sesión nueva' });
    responder(new Response(null, { status: 401 }));
    await expect(anterior).rejects.toMatchObject({ codigo: 'sesion_reemplazada' });
    expect(sesion.credencial).toBe(token);
    expect(compra.leer('1')?.observaciones).toBe('De la sesión nueva');
    fetchEspia.mockResolvedValueOnce(new Response(null, { status: 401 }));
    await expect(llamar(pedidos)).rejects.toMatchObject({ estado: 401, codigo: 'sesion_no_valida' });
    expect(sesion.credencial).toBeNull();
    expect(compra.leer('1')).toEqual({ fase: 'resultado_desconocido', token: 'compra-nueva.firma' });
  });

  it('401 tardío del perfil no invalida ni verifica sobre la nueva sesión', async () => {
    const fetchEspia = vi.spyOn(globalThis, 'fetch');
    const sesion = TestBed.inject(SesionService);
    const token = jwtDe('1');
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ token }), { status: 200 }));
    await sesion.iniciar('usuario@test.local', 'contraseña');
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ rol: 'Usuario' }), { status: 200 }));
    expect(await sesion.perfilUsuario()).toBe(true);
    let responder!: (respuesta: Response) => void;
    fetchEspia.mockImplementationOnce(() => new Promise<Response>((resolve) => { responder = resolve; }));
    const anterior = sesion.perfilUsuario();
    fetchEspia.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await sesion.cerrar();
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ token }), { status: 200 }));
    await sesion.iniciar('usuario@test.local', 'contraseña');
    fetchEspia.mockResolvedValueOnce(new Response(JSON.stringify({ rol: 'Usuario' }), { status: 200 }));
    expect(await sesion.perfilUsuario()).toBe(true);
    responder(new Response(JSON.stringify({ error: 'sesion_no_valida' }), { status: 401 }));
    expect(await anterior).toBe(false);
    expect(sesion.credencial).toBe(token);
    expect(sesion.sujeto).toBe('1');
  });
});
