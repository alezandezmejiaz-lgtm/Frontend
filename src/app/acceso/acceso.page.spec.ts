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
