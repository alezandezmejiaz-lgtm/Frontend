import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { TiendaPage } from './tienda.page';
import { PedidosService, PedidoError, type Cotizacion } from './pedidos.service';
import { SesionService } from '../acceso/sesion.service';
import { EstadoCompra } from './compra-estado';
import { DireccionesService } from '../cuenta/direcciones.service';
import { CarritoService } from './carrito.service';
import { NotificacionesService, NotificacionError } from './notificaciones.service';
import { CatalogoPublicoService, CatalogoError, type ProductoPublico } from './catalogo-publico.service';
import { EventosCatalogoService, type AvisoCatalogo } from './eventos-catalogo.service';
import { PushBeamsService, type EstadoPush } from './push-beams.service';
import { SoporteService, SoporteError } from './soporte.service';
import { By } from '@angular/platform-browser';
import { DireccionRapidaComponent } from '../cuenta/direccion-rapida.component';
import { COMPROBANTE_CAPACIDADES, COMPROBANTE_WORKER } from './comprobante-compresion.service';
import type { CapacidadesImagen } from './comprobante-compresion';
import { AsistentesService, AsistenteError, type AsistenteId, type HistorialesAsistentes } from './asistentes.service';

// DOBLES DECLARADOS de E17/E1 y sesión. Las pruebas NO comprueban una integración Backend real.
const cotizacion = {
  token: `${btoa(JSON.stringify({ id_cotizacion: 'cotizacion', lineas: [{ id_producto: '1', cantidad: 1 }] })).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')}.firma`,
  id_cotizacion: 'cotizacion', emitida_en: '2026-12-17T10:00:00.000Z',
  vigente_hasta: '2026-12-17T10:10:00.000Z', hora_servidor: '2026-12-17T10:00:00.000Z',
  vigencia_segundos: 600, modalidad_entrega: 'retiro', detalles: [{ id_producto: '1', nombre: 'Producto ficticio', cantidad: 1, precio_unitario: '12.50', subtotal: '12.50' }],
  subtotal: '12.50', costo_entrega: '0.00', total_cotizado: '12.50', avisos: [],
} as Cotizacion;
const pedido = { id_pedido: '1', codigo: 'PED-PRUEBA', estado: 'pendiente', total: '12.50', fecha_pedido: '2026-12-17T10:00:00.000Z' };

describe('TiendaPage · retiro y efectivo', () => {
  const sesion = { credencial: 'jwt-doble', sujeto: '1' as string | null, cerrar: vi.fn().mockResolvedValue(undefined) };
  const servicio = { cotizar: vi.fn(), registrar: vi.fn(), listar: vi.fn(), detalle: vi.fn(), cancelar: vi.fn(),
    datosBancarios: vi.fn(), registrarBancaMovil: vi.fn(), contactoNegocio: vi.fn(), informacionNegocio: vi.fn() };
  const direccionesApi = { listar: vi.fn(), guardar: vi.fn(), cobertura: vi.fn() };
  const notificacionesApi = { listar: vi.fn(), marcarLeida: vi.fn(), marcarTodas: vi.fn(), eliminar: vi.fn() };
  const catalogoApi = { listarCategorias: vi.fn(), listarProductos: vi.fn(), listarDestacados: vi.fn(), obtenerProducto: vi.fn() };
  let recibirEvento: (aviso: AvisoCatalogo) => void = () => undefined;
  const eventosApi = { suscribir: vi.fn((recibir: (aviso: AvisoCatalogo) => void) => {
    recibirEvento = recibir;
    return () => undefined;
  }), activar: vi.fn() };
  const estadoPushDoble = signal<EstadoPush>('no_configurado');
  const pushApi = { estado: estadoPushDoble.asReadonly(), iniciar: vi.fn(), activar: vi.fn(), desactivar: vi.fn() };
  const soporteApi = { crear: vi.fn(), listar: vi.fn(), detalle: vi.fn(), responder: vi.fn() };
  const historialesVacios = (): HistorialesAsistentes => ({ 'aac-001': [], 'aac-002': [], 'aac-003': [] });
  const historialesDoble = signal<HistorialesAsistentes>(historialesVacios());
  const enviandoDoble = signal<AsistenteId | null>(null);
  const asistentesApi = { historiales: historialesDoble.asReadonly(), enviando: enviandoDoble.asReadonly(),
    consultar: vi.fn(), enviarVoz: vi.fn(), limpiar: vi.fn(), sincronizarTitular: vi.fn() };
  const responderAsistente = (respuesta: { origen: 'asistente_ia' | 'sistema'; texto: string; derivacion?: { tipo: 'soporte'; accion: 'crear_solicitud' } }) =>
    async (asistente: AsistenteId, mensaje: string) => {
      const derivacion = respuesta.derivacion ?? null;
      historialesDoble.update((h) => ({ ...h, [asistente]: [...h[asistente],
        { autor: 'usuario' as const, texto: mensaje.trim(), origen: null, derivacion: null },
        { autor: 'asistente' as const, texto: respuesta.texto, origen: respuesta.origen, derivacion }] }));
      return { respuesta: respuesta.texto, asistente, origen: respuesta.origen, derivacion };
    };
  let workerFabrica: () => Worker | null = () => null;
  let capacidadesDoble: CapacidadesImagen | null = null;
  const solicitudSoporte = { id_solicitud: '8', asunto: 'No llegó mi pedido', estado: 'pendiente' as const, id_pedido: null, fecha: '2027-01-16T09:00:00.000Z', actualizada_en: '2027-01-16T09:00:00.000Z' };
  const detalleSoporte = { ...solicitudSoporte, descripcion: 'El pedido no llegó a la hora acordada.', respuestas: [] as { autor: 'Tú' | 'Atención'; mensaje: string; fecha: string }[] };
  const notificacion = { id_notificacion: '6', titulo: 'Pedido nuevo', mensaje: 'Se registró el pedido PED-0006.', tipo: 'pedido_nuevo', leida: false, fecha: '2027-01-16T09:00:00.000Z' };
  const direccion = { id_direccion: '4', direccion: 'Calle Central', referencia: null, latitud: '-0.93333333', longitud: '-80.20000000', principal: true };
  const producto = { id: 1, nombre: 'Producto reciente', marca: null, descripcion: null, categoria: 'Prueba', idCategoria: '9', presentacion: 'Unidad', precio: 0.1, disponible: true, stock: 2, imagenUrl: null };
  const productoPublico: ProductoPublico = { id_producto: '1', nombre: 'Producto reciente', marca: null, descripcion: null,
    categoria: 'Prueba', id_categoria: '9', presentacion: 'Unidad', precio: '0.10', imagen_url: null, disponible: true, stock_maximo_compra: 2 };
  const detallePropio = { ...pedido, modalidad_entrega: 'retiro', subtotal: '12.50', costo_entrega: '0.00', observaciones: null,
    detalles: [{ id_producto: '1', nombre: 'Producto ficticio', cantidad: 1, precio_unitario: '12.50', subtotal: '12.50' }],
    pago: { metodo: 'efectivo', estado: 'pendiente', monto: '12.50' },
    historial: [{ estado_anterior: null, estado_nuevo: 'pendiente', fecha_cambio: pedido.fecha_pedido }] };
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    sesion.credencial = 'jwt-doble';
    sesion.sujeto = '1';
    servicio.cotizar.mockReset().mockResolvedValue({ cotizacion });
    servicio.registrar.mockReset().mockResolvedValue({ pedido, idempotente: false });
    sesion.cerrar.mockClear();
    servicio.listar.mockReset().mockResolvedValue({ datos: [], paginacion: { pagina: 1, limite: 20, total: 0 } });
    servicio.detalle.mockReset().mockResolvedValue({ ...pedido, pago: { metodo: 'efectivo', estado: 'pendiente', monto: '12.50' } });
    servicio.contactoNegocio.mockReset().mockResolvedValue({ direccion: null, telefono: null });
    servicio.informacionNegocio.mockReset().mockResolvedValue({ direccion: null, telefono: null, horarios: null });
    servicio.cancelar.mockReset().mockResolvedValue({ pedido: { ...pedido, estado: 'cancelado' }, idempotente: false });
    servicio.datosBancarios.mockReset().mockResolvedValue({ banco: 'Banco Ficticio', titular: 'Beneficiario Ficticio', tipo_cuenta: null, numero_cuenta: '1234567890' });
    servicio.registrarBancaMovil.mockReset().mockResolvedValue({ pedido: { ...pedido, pago: { metodo: 'banca_movil', estado: 'en_verificacion', monto: '12.50' } }, idempotente: false });
    direccionesApi.listar.mockReset().mockResolvedValue([direccion]);
    direccionesApi.guardar.mockReset();
    direccionesApi.cobertura.mockReset().mockResolvedValue(true);
    notificacionesApi.listar.mockReset().mockResolvedValue({ datos: [], paginacion: { pagina: 1, limite: 20, total: 0 }, no_leidas: 0 });
    notificacionesApi.marcarLeida.mockReset().mockResolvedValue({ notificacion: { ...notificacion, leida: true }, idempotente: false });
    notificacionesApi.marcarTodas.mockReset().mockResolvedValue({ actualizadas: 1 });
    notificacionesApi.eliminar.mockReset().mockResolvedValue(undefined);
    catalogoApi.listarCategorias.mockReset().mockResolvedValue([]);
    catalogoApi.listarProductos.mockReset().mockResolvedValue({ datos: [], paginacion: { pagina: 1, limite: 20, total: 0 } });
    catalogoApi.listarDestacados.mockReset().mockResolvedValue([]);
    catalogoApi.obtenerProducto.mockReset().mockResolvedValue(productoPublico);
    eventosApi.suscribir.mockClear();
    eventosApi.activar.mockClear();
    estadoPushDoble.set('no_configurado');
    pushApi.iniciar.mockReset().mockResolvedValue(undefined);
    pushApi.activar.mockReset().mockResolvedValue(undefined);
    pushApi.desactivar.mockReset().mockResolvedValue(undefined);
    soporteApi.crear.mockReset().mockResolvedValue({ id_solicitud: '8', estado: 'pendiente', fecha: '2027-01-16T09:00:00.000Z' });
    soporteApi.listar.mockReset().mockResolvedValue({ datos: [solicitudSoporte], paginacion: { pagina: 1, limite: 20, total: 1 } });
    soporteApi.detalle.mockReset().mockResolvedValue(detalleSoporte);
    soporteApi.responder.mockReset().mockResolvedValue({ id_respuesta: '3', estado: 'pendiente', fecha: '2027-01-16T09:05:00.000Z' });
    historialesDoble.set(historialesVacios());
    enviandoDoble.set(null);
    asistentesApi.consultar.mockReset().mockImplementation(responderAsistente({ origen: 'asistente_ia', texto: 'Respuesta de prueba' }));
    asistentesApi.enviarVoz.mockReset().mockImplementation((asistente: AsistenteId) => responderAsistente({ origen: 'asistente_ia', texto: 'Respuesta a la voz' })(asistente, 'Mensaje de voz'));
    asistentesApi.limpiar.mockReset().mockImplementation(() => { historialesDoble.set(historialesVacios()); enviandoDoble.set(null); });
    asistentesApi.sincronizarTitular.mockReset();
    workerFabrica = () => null;
    capacidadesDoble = null;
    TestBed.configureTestingModule({ providers: [{ provide: COMPROBANTE_WORKER, useValue: () => workerFabrica() }, { provide: COMPROBANTE_CAPACIDADES, useValue: () => capacidadesDoble }, provideRouter([]), { provide: PedidosService, useValue: servicio }, { provide: SesionService, useValue: sesion }, { provide: DireccionesService, useValue: direccionesApi }, { provide: NotificacionesService, useValue: notificacionesApi }, { provide: CatalogoPublicoService, useValue: catalogoApi }, { provide: EventosCatalogoService, useValue: eventosApi }, { provide: PushBeamsService, useValue: pushApi }, { provide: SoporteService, useValue: soporteApi }, { provide: AsistentesService, useValue: asistentesApi }] });
  });
  afterEach(() => { vi.restoreAllMocks(); localStorage.clear(); sessionStorage.clear(); });

  async function abrir() {
    const fixture = TestBed.createComponent(TiendaPage);
    fixture.detectChanges();
    const pagina = fixture.componentInstance;
    await vi.waitFor(() => expect(pagina.comprobandoReciente()).toBe(false));
    pagina.carrito.set([{ producto: { id: 1, nombre: 'Producto ficticio', marca: null, descripcion: null, categoria: 'Prueba', idCategoria: '9', presentacion: 'Unidad', precio: 12.5, disponible: true, stock: 2, imagenUrl: null }, cantidad: 1 }]);
    await pagina.cotizar();
    pagina.continuar('retiro');
    pagina.continuar('pago');
    pagina.continuar('revision');
    fixture.detectChanges();
    return { fixture, pagina };
  }

  async function hastaPago() {
    const fixture = TestBed.createComponent(TiendaPage);
    fixture.detectChanges();
    const pagina = fixture.componentInstance;
    await vi.waitFor(() => expect(pagina.comprobandoReciente()).toBe(false));
    pagina.carrito.set([{ producto: { id: 1, nombre: 'Producto ficticio', marca: null, descripcion: null, categoria: 'Prueba', idCategoria: '9', presentacion: 'Unidad', precio: 12.5, disponible: true, stock: 2, imagenUrl: null }, cantidad: 1 }]);
    await pagina.cotizar();
    pagina.continuar('retiro');
    pagina.continuar('pago');
    fixture.detectChanges();
    return { fixture, pagina };
  }

  async function seguimiento() {
    const fixture = TestBed.createComponent(TiendaPage);
    fixture.detectChanges();
    const pagina = fixture.componentInstance;
    await vi.waitFor(() => expect(pagina.comprobandoReciente()).toBe(false));
    pagina.verSeguimiento();
    await vi.waitFor(() => expect(pagina.cargandoPedidos()).toBe(false));
    fixture.detectChanges();
    return { fixture, pagina };
  }

  it('banca móvil consulta y muestra los datos bancarios, copia la cuenta y ofrece la alternativa manual si falla', async () => {
    const { fixture, pagina } = await hastaPago();
    const anterior = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    try {
      const portapapeles = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: portapapeles } });
      pagina.seleccionarMetodoPago('banca_movil');
      await vi.waitFor(() => expect(pagina.cargandoDatosBancarios()).toBe(false));
      expect(servicio.datosBancarios).toHaveBeenCalledOnce();
      expect(pagina.datosBancarios()).toEqual({ banco: 'Banco Ficticio', titular: 'Beneficiario Ficticio', tipo_cuenta: null, numero_cuenta: '1234567890' });
      fixture.detectChanges();
      expect((fixture.nativeElement as HTMLElement).textContent).toContain('Banco Ficticio');
      await pagina.copiarNumeroCuenta();
      expect(portapapeles).toHaveBeenCalledWith('1234567890');
      expect(pagina.avisoCopiado()).toBe('Número de cuenta copiado.');
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn().mockRejectedValue(new Error('fallo')) } });
      await pagina.copiarNumeroCuenta();
      expect(pagina.avisoCopiado()).toContain('Selecciónelo y cópielo manualmente');
    } finally {
      if (anterior) Object.defineProperty(navigator, 'clipboard', anterior);
      else Reflect.deleteProperty(navigator, 'clipboard');
    }
  });

  it('si no hay datos bancarios configurados, informa el error y permite seguir con efectivo', async () => {
    const { pagina } = await hastaPago();
    servicio.datosBancarios.mockRejectedValueOnce(new PedidoError(404, 'no_encontrado'));
    pagina.seleccionarMetodoPago('banca_movil');
    await vi.waitFor(() => expect(pagina.cargandoDatosBancarios()).toBe(false));
    expect(pagina.avisoDatosBancarios()).toContain('No hay una cuenta de banca móvil configurada');
    expect(pagina.datosBancarios()).toBeNull();
    pagina.seleccionarMetodoPago('efectivo');
    expect(pagina.bancaMovilLista()).toBe(false);
  });

  it('selecciona un comprobante válido con vista previa, rechaza tipo o tamaño inválido, y Reemplazar/Quitar liberan la URL anterior', async () => {
    const { pagina } = await hastaPago();
    pagina.seleccionarMetodoPago('banca_movil');
    await vi.waitFor(() => expect(pagina.cargandoDatosBancarios()).toBe(false));
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:imagen-1');
    const revocar = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    pagina.seleccionarComprobante({ target: { files: [new File(['x'], 'comprobante.txt', { type: 'text/plain' })], value: 'x' } } as unknown as Event);
    expect(pagina.comprobante()).toBeNull();
    expect(pagina.avisoComprobante()).toContain('JPEG, PNG o PDF');
    pagina.seleccionarComprobante({ target: { files: [new File([new Uint8Array(6 * 1024 * 1024)], 'grande.png', { type: 'image/png' })], value: 'x' } } as unknown as Event);
    expect(pagina.comprobante()).toBeNull();
    pagina.seleccionarComprobante({ target: { files: [new File(['x'], 'comprobante.jpg', { type: 'image/jpeg' })], value: 'x' } } as unknown as Event);
    await vi.waitFor(() => expect(pagina.comprobante()?.name).toBe('comprobante.jpg'));
    expect(pagina.previsualizacionComprobante()).toBe('blob:imagen-1');
    expect(pagina.avisoComprobante()).toBe('');
    pagina.seleccionarComprobante({ target: { files: [new File(['x'], 'comprobante.pdf', { type: 'application/pdf' })], value: 'x' } } as unknown as Event);
    expect(revocar).toHaveBeenCalledWith('blob:imagen-1');
    expect(pagina.previsualizacionComprobante()).toBeNull();
    expect(pagina.comprobante()?.type).toBe('application/pdf');
    pagina.quitarComprobante();
    expect(pagina.comprobante()).toBeNull();
    expect(pagina.previsualizacionComprobante()).toBeNull();
  });

  it('Ampliar abre un diálogo accesible con foco y Escape lo cierra devolviendo el foco', async () => {
    const { fixture, pagina } = await hastaPago();
    pagina.seleccionarMetodoPago('banca_movil');
    await vi.waitFor(() => expect(pagina.cargandoDatosBancarios()).toBe(false));
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:imagen-2');
    pagina.seleccionarComprobante({ target: { files: [new File(['x'], 'c.jpg', { type: 'image/jpeg' })], value: 'x' } } as unknown as Event);
    await vi.waitFor(() => expect(pagina.comprobante()).not.toBeNull());
    fixture.detectChanges();
    const origen = (fixture.nativeElement as HTMLElement).querySelector('button') as HTMLButtonElement;
    origen.focus();
    pagina.verAmpliado();
    fixture.detectChanges();
    const cerrar = (fixture.nativeElement as HTMLElement).querySelector('[role="dialog"] button') as HTMLButtonElement;
    await vi.waitFor(() => expect(document.activeElement).toBe(cerrar));
    cerrar.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    fixture.detectChanges();
    await vi.waitFor(() => expect(pagina.mostrarAmpliado()).toBe(false));
    await vi.waitFor(() => expect(document.activeElement).toBe(origen));
  });

  it('Comprar productos permanece deshabilitado hasta reunir referencia y comprobante, y registrar() no envía nada si faltan', async () => {
    const { fixture, pagina } = await hastaPago();
    pagina.seleccionarMetodoPago('banca_movil');
    await vi.waitFor(() => expect(pagina.cargandoDatosBancarios()).toBe(false));
    pagina.continuar('revision');
    await pagina.registrar();
    expect(servicio.registrarBancaMovil).not.toHaveBeenCalled();
    expect(servicio.registrar).not.toHaveBeenCalled();
    expect(pagina.vista()).toBe('revision');
    fixture.detectChanges();
    const boton = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button')).find((b) => b.textContent?.includes('Comprar productos')) as HTMLButtonElement;
    expect(boton.disabled).toBe(true);
  });

  it('con referencia y comprobante, Comprar productos envía FormData con registrarBancaMovil, muestra pago en verificación y limpia el estado tras el éxito', async () => {
    const { fixture, pagina } = await hastaPago();
    pagina.seleccionarMetodoPago('banca_movil');
    await vi.waitFor(() => expect(pagina.cargandoDatosBancarios()).toBe(false));
    pagina.referenciaPago.set('REF-200');
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:imagen-3');
    const archivo = new File(['x'], 'c.jpg', { type: 'image/jpeg' });
    pagina.seleccionarComprobante({ target: { files: [archivo], value: 'x' } } as unknown as Event);
    await vi.waitFor(() => expect(pagina.comprobante()).toBe(archivo));
    pagina.continuar('revision');
    fixture.detectChanges();
    let boton = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button')).find((b) => b.textContent?.includes('Comprar productos')) as HTMLButtonElement;
    expect(boton.disabled).toBe(false);
    servicio.detalle.mockResolvedValueOnce({ ...detallePropio, pago: { metodo: 'banca_movil', estado: 'en_verificacion', monto: '12.50' } });
    await pagina.registrar();
    expect(servicio.registrarBancaMovil).toHaveBeenCalledWith(cotizacion, '', 'REF-200', archivo);
    expect(pagina.vista()).toBe('exito');
    expect(pagina.pedido()?.pago?.estado).toBe('en_verificacion');
    expect(pagina.metodoPago()).toBe('efectivo');
    expect(pagina.comprobante()).toBeNull();
    expect(pagina.referenciaPago()).toBe('');
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('en verificación administrativa');
  });

  it('413 de banca móvil es rechazo definitivo sin perder carrito ni comprobante seleccionado', async () => {
    const { pagina } = await hastaPago();
    pagina.seleccionarMetodoPago('banca_movil');
    await vi.waitFor(() => expect(pagina.cargandoDatosBancarios()).toBe(false));
    pagina.referenciaPago.set('REF-300');
    const archivo = new File(['x'], 'c.png', { type: 'image/png' });
    pagina.seleccionarComprobante({ target: { files: [archivo], value: 'x' } } as unknown as Event);
    await vi.waitFor(() => expect(pagina.comprobante()).toBe(archivo));
    pagina.continuar('revision');
    servicio.registrarBancaMovil.mockRejectedValueOnce(new PedidoError(413, 'archivo_demasiado_grande'));
    await pagina.registrar();
    expect(pagina.vista()).toBe('error');
    expect(pagina.accionError()).toBe('carrito');
    expect(pagina.avisoCompra()).toContain('comprobante supera');
    expect(pagina.guardada?.fase).toBe('sin_enviar');
    expect(pagina.carrito().length).toBe(1);
    expect(pagina.comprobante()).toBe(archivo);
    expect(pagina.referenciaPago()).toBe('REF-300');
  });

  it('401 en banca móvil reduce la sesión y exige iniciar sesión de nuevo', async () => {
    const { pagina } = await hastaPago();
    pagina.seleccionarMetodoPago('banca_movil');
    await vi.waitFor(() => expect(pagina.cargandoDatosBancarios()).toBe(false));
    pagina.referenciaPago.set('REF-400');
    pagina.seleccionarComprobante({ target: { files: [new File(['x'], 'c.png', { type: 'image/png' })], value: 'x' } } as unknown as Event);
    await vi.waitFor(() => expect(pagina.comprobante()).not.toBeNull());
    pagina.continuar('revision');
    servicio.registrarBancaMovil.mockRejectedValueOnce(new PedidoError(401, 'sesion_no_valida'));
    await pagina.registrar();
    expect(pagina.accionError()).toBe('acceso');
    expect(pagina.vista()).toBe('error');
  });

  it('una nueva cotización reinicia el método de pago, la referencia y el comprobante previamente seleccionados', async () => {
    const { pagina } = await hastaPago();
    pagina.seleccionarMetodoPago('banca_movil');
    await vi.waitFor(() => expect(pagina.cargandoDatosBancarios()).toBe(false));
    pagina.referenciaPago.set('REF-500');
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:imagen-4');
    pagina.seleccionarComprobante({ target: { files: [new File(['x'], 'c.png', { type: 'image/png' })], value: 'x' } } as unknown as Event);
    await vi.waitFor(() => expect(pagina.comprobante()).not.toBeNull());
    pagina.vista.set('carrito');
    await pagina.cotizar();
    expect(pagina.metodoPago()).toBe('efectivo');
    expect(pagina.referenciaPago()).toBe('');
    expect(pagina.comprobante()).toBeNull();
  });

  class WorkerComprobanteDoble {
    static instancias: WorkerComprobanteDoble[] = [];
    mensajes: unknown[] = [];
    terminado = false;
    onmessage: ((evento: { data: unknown }) => void) | null = null;
    onerror: (() => void) | null = null;
    onmessageerror: (() => void) | null = null;
    constructor() { WorkerComprobanteDoble.instancias.push(this); }
    postMessage(mensaje: unknown) { this.mensajes.push(mensaje); }
    terminate() { this.terminado = true; }
    responder(respuesta: unknown) { this.onmessage?.({ data: respuesta }); }
  }

  async function hastaComprobante() {
    const contexto = await hastaPago();
    contexto.pagina.seleccionarMetodoPago('banca_movil');
    await vi.waitFor(() => expect(contexto.pagina.cargandoDatosBancarios()).toBe(false));
    contexto.pagina.referenciaPago.set('REF-600');
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:imagen-5');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    const elegir = (archivo: File) => contexto.pagina.seleccionarComprobante({ target: { files: [archivo], value: 'x' } } as unknown as Event);
    return { ...contexto, elegir };
  }

  it('comprobante: con Worker muestra «Preparando comprobante…», bloquea el envío y entrega el JPEG comprimido con tamaños reales', async () => {
    WorkerComprobanteDoble.instancias = [];
    workerFabrica = () => new WorkerComprobanteDoble() as unknown as Worker;
    const { fixture, pagina, elegir } = await hastaComprobante();
    elegir(new File([new Uint8Array(2 * 1024 * 1024)], 'foto.png', { type: 'image/png' }));
    fixture.detectChanges();
    expect(pagina.preparandoComprobante()).toBe(true);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Preparando comprobante…');
    expect(pagina.bancaMovilLista()).toBe(false);
    pagina.continuar('revision');
    await pagina.registrar();
    expect(servicio.registrarBancaMovil).not.toHaveBeenCalled();
    const worker = WorkerComprobanteDoble.instancias[0];
    expect(worker.mensajes).toHaveLength(1);
    const enviado = worker.mensajes[0] as Record<string, unknown>;
    expect(Object.keys(enviado).sort()).toEqual(['archivo', 'id', 'nombre', 'tipo']);
    worker.responder({ id: enviado['id'], estado: 'comprimido', blob: new Blob([new Uint8Array(500 * 1024)], { type: 'image/jpeg' }) });
    await vi.waitFor(() => expect(pagina.preparandoComprobante()).toBe(false));
    fixture.detectChanges();
    expect(pagina.comprobante()?.name).toBe('foto.jpg');
    expect(pagina.comprobante()?.type).toBe('image/jpeg');
    expect(pagina.bancaMovilLista()).toBe(true);
    expect(worker.terminado).toBe(true);
    pagina.vista.set('pago');
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Tamaño antes: 2.00 MB · después: 0.49 MB');
    expect((fixture.nativeElement as HTMLElement).textContent).not.toContain('Procesamiento en el hilo principal');
  });

  it('comprobante: sin Worker usa el hilo principal con el indicador y conserva el original si no mejora', async () => {
    capacidadesDoble = {
      crearMapa: async () => ({ width: 1000, height: 800 }),
      crearLienzo: () => ({ dibujar: () => undefined, aBlob: async () => new Blob(['x'], { type: 'image/jpeg' }) }),
    };
    const { fixture, pagina, elegir } = await hastaComprobante();
    const grande = new File([new Uint8Array(1600 * 1024)], 'ticket.jpg', { type: 'image/jpeg' });
    elegir(grande);
    await vi.waitFor(() => expect(pagina.preparandoComprobante()).toBe(false));
    fixture.detectChanges();
    expect(pagina.comprobante()?.name).toBe('ticket.jpg');
    expect(pagina.comprobante()?.size).toBeLessThan(grande.size);
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Procesamiento en el hilo principal');
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Tamaño antes: 1.56 MB');
    const pequeno = new File(['x'], 'pequeno.jpg', { type: 'image/jpeg' });
    elegir(pequeno);
    await vi.waitFor(() => expect(pagina.comprobante()).toBe(pequeno));
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).not.toContain('Tamaño antes');
  });

  it('comprobante: sin Worker ni capacidades de imagen conserva el original e indica «Sin compresión disponible»', async () => {
    const { fixture, pagina, elegir } = await hastaComprobante();
    const original = new File([new Uint8Array(1700 * 1024)], 'ticket.png', { type: 'image/png' });
    elegir(original);
    await vi.waitFor(() => expect(pagina.preparandoComprobante()).toBe(false));
    fixture.detectChanges();
    expect(pagina.comprobante()).toBe(original);
    expect(pagina.modoPreparacion()).toBe('sin_compresion');
    const texto = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(texto).toContain('Sin compresión disponible');
    expect(texto).not.toContain('Tamaño antes');
    expect(pagina.bancaMovilLista()).toBe(true);
  });

  it('comprobante: un error del Worker pasa al hilo principal y un PDF se acepta al instante sin preparación', async () => {
    WorkerComprobanteDoble.instancias = [];
    workerFabrica = () => new WorkerComprobanteDoble() as unknown as Worker;
    capacidadesDoble = {
      crearMapa: async () => ({ width: 3000, height: 2000 }),
      crearLienzo: () => ({ dibujar: () => undefined, aBlob: async () => new Blob([new Uint8Array(1024)], { type: 'image/jpeg' }) }),
    };
    const { pagina, elegir } = await hastaComprobante();
    elegir(new File([new Uint8Array(100 * 1024)], 'ancha.png', { type: 'image/png' }));
    WorkerComprobanteDoble.instancias[0].onerror?.();
    await vi.waitFor(() => expect(pagina.preparandoComprobante()).toBe(false));
    expect(pagina.comprobante()?.name).toBe('ancha.jpg');
    expect(pagina.modoPreparacion()).toBe('hilo_principal');
    const pdf = new File(['x'], 'comprobante.pdf', { type: 'application/pdf' });
    elegir(pdf);
    expect(pagina.preparandoComprobante()).toBe(false);
    expect(pagina.comprobante()).toBe(pdf);
    expect(pagina.modoPreparacion()).toBeNull();
    expect(WorkerComprobanteDoble.instancias).toHaveLength(1);
  });

  it('comprobante: quitar durante la preparación la cancela, termina el Worker y descarta la respuesta tardía', async () => {
    WorkerComprobanteDoble.instancias = [];
    workerFabrica = () => new WorkerComprobanteDoble() as unknown as Worker;
    const { pagina, elegir } = await hastaComprobante();
    elegir(new File([new Uint8Array(2 * 1024 * 1024)], 'foto.png', { type: 'image/png' }));
    const worker = WorkerComprobanteDoble.instancias[0];
    const id = (worker.mensajes[0] as { id: number }).id;
    pagina.quitarComprobante();
    expect(pagina.preparandoComprobante()).toBe(false);
    await vi.waitFor(() => expect(worker.terminado).toBe(true));
    worker.responder({ id, estado: 'comprimido', blob: new Blob(['x'], { type: 'image/jpeg' }) });
    await Promise.resolve();
    expect(pagina.comprobante()).toBeNull();
  });

  it('al abrir la tienda consulta el contador de no leídas sin sondeo en segundo plano', async () => {
    notificacionesApi.listar.mockReset().mockResolvedValue({ datos: [], paginacion: { pagina: 1, limite: 1, total: 3 }, no_leidas: 3 });
    const fixture = TestBed.createComponent(TiendaPage);
    fixture.detectChanges();
    const pagina = fixture.componentInstance;
    await vi.waitFor(() => expect(pagina.noLeidas()).toBe(3));
    expect(notificacionesApi.listar).toHaveBeenCalledWith({ limite: 1 });
    expect(notificacionesApi.listar).toHaveBeenCalledOnce();
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Notificaciones (3)');
  });

  it('la bandeja lista, filtra por no leídas, pagina y muestra el estado vacío', async () => {
    const fixture = TestBed.createComponent(TiendaPage);
    fixture.detectChanges();
    const pagina = fixture.componentInstance;
    await vi.waitFor(() => expect(pagina.comprobandoReciente()).toBe(false));
    notificacionesApi.listar.mockClear().mockResolvedValue({ datos: [notificacion], paginacion: { pagina: 1, limite: 20, total: 21 }, no_leidas: 5 });
    pagina.verNotificaciones();
    await vi.waitFor(() => expect(pagina.cargandoNotificaciones()).toBe(false));
    expect(notificacionesApi.listar).toHaveBeenCalledWith({ pagina: 1, limite: 20 });
    expect(pagina.notificaciones()).toEqual([notificacion]);
    expect(pagina.noLeidas()).toBe(5);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Pedido nuevo');
    pagina.filtrarNotificaciones('no_leidas');
    await vi.waitFor(() => expect(pagina.cargandoNotificaciones()).toBe(false));
    expect(notificacionesApi.listar).toHaveBeenLastCalledWith({ pagina: 1, limite: 20, leida: false });
    await pagina.cargarNotificaciones(2);
    expect(notificacionesApi.listar).toHaveBeenLastCalledWith({ pagina: 2, limite: 20, leida: false });
    notificacionesApi.listar.mockResolvedValueOnce({ datos: [], paginacion: { pagina: 1, limite: 20, total: 0 }, no_leidas: 0 });
    await pagina.cargarNotificaciones(1);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('No hay notificaciones para mostrar.');
  });

  it('marcar una notificación como leída y marcar todas vuelven a consultar el servidor', async () => {
    const fixture = TestBed.createComponent(TiendaPage);
    fixture.detectChanges();
    const pagina = fixture.componentInstance;
    await vi.waitFor(() => expect(pagina.comprobandoReciente()).toBe(false));
    notificacionesApi.listar.mockClear()
      .mockResolvedValueOnce({ datos: [notificacion], paginacion: { pagina: 1, limite: 20, total: 1 }, no_leidas: 1 })
      .mockResolvedValueOnce({ datos: [{ ...notificacion, leida: true }], paginacion: { pagina: 1, limite: 20, total: 1 }, no_leidas: 0 });
    pagina.verNotificaciones();
    await vi.waitFor(() => expect(pagina.cargandoNotificaciones()).toBe(false));
    await pagina.marcarNotificacionLeida('6');
    expect(notificacionesApi.marcarLeida).toHaveBeenCalledWith('6');
    expect(notificacionesApi.listar).toHaveBeenCalledTimes(2);
    expect(pagina.notificaciones()[0].leida).toBe(true);
    expect(pagina.noLeidas()).toBe(0);
    notificacionesApi.listar.mockResolvedValueOnce({ datos: [], paginacion: { pagina: 1, limite: 20, total: 0 }, no_leidas: 0 });
    await pagina.marcarTodasNotificacionesLeidas();
    expect(notificacionesApi.marcarTodas).toHaveBeenCalledOnce();
    expect(notificacionesApi.listar).toHaveBeenCalledTimes(3);
  });

  it('503 al enviar banca móvil mantiene resultado incierto y el comprobante', async () => {
    const { pagina } = await hastaPago();
    pagina.seleccionarMetodoPago('banca_movil');
    await vi.waitFor(() => expect(pagina.cargandoDatosBancarios()).toBe(false));
    pagina.referenciaPago.set('REF-300');
    const archivo = new File(['x'], 'c.png', { type: 'image/png' });
    pagina.seleccionarComprobante({ target: { files: [archivo], value: 'x' } } as unknown as Event);
    await vi.waitFor(() => expect(pagina.comprobante()).toBe(archivo));
    pagina.continuar('revision');
    servicio.registrarBancaMovil.mockRejectedValueOnce(new PedidoError(503, 'no_disponible'));
    await pagina.registrar();
    expect(pagina.vista()).toBe('incierto');
    expect(pagina.guardada?.fase).toBe('resultado_desconocido');
    expect(pagina.comprobante()).toBe(archivo);
  });

  it('pide confirmación en línea, permite cancelar y elimina solo tras confirmar actualizando el contador', async () => {
    const fixture = TestBed.createComponent(TiendaPage);
    fixture.detectChanges();
    const pagina = fixture.componentInstance;
    await vi.waitFor(() => expect(pagina.comprobandoReciente()).toBe(false));
    notificacionesApi.listar.mockClear().mockResolvedValue({ datos: [notificacion, { ...notificacion, id_notificacion: '7', titulo: 'Aviso leído', leida: true }],
      paginacion: { pagina: 1, limite: 20, total: 2 }, no_leidas: 1 });
    pagina.verNotificaciones();
    await vi.waitFor(() => expect(pagina.cargandoNotificaciones()).toBe(false));
    fixture.detectChanges();
    const raiz = fixture.nativeElement as HTMLElement;
    const boton = raiz.querySelector<HTMLButtonElement>('button[aria-label="Eliminar notificacion Pedido nuevo"]');
    expect(boton?.textContent).toBe('Eliminar');
    boton?.click();
    fixture.detectChanges();
    expect(raiz.textContent).toContain('¿Eliminar esta notificación?');
    expect(notificacionesApi.eliminar).not.toHaveBeenCalled();
    const cancelar = Array.from(raiz.querySelectorAll<HTMLButtonElement>('article.linea [role="group"] button'))
      .find((elemento) => elemento.textContent === 'Cancelar');
    cancelar?.click();
    expect(pagina.confirmandoEliminarNotificacion()).toBeNull();
    expect(pagina.notificaciones()).toHaveLength(2);
    fixture.detectChanges();
    raiz.querySelector<HTMLButtonElement>('button[aria-label="Eliminar notificacion Pedido nuevo"]')?.click();
    fixture.detectChanges();
    raiz.querySelector<HTMLButtonElement>('article.linea [role="group"] button[aria-label="Eliminar notificacion Pedido nuevo"]')?.click();
    await vi.waitFor(() => expect(notificacionesApi.eliminar).toHaveBeenCalledExactlyOnceWith('6'));
    fixture.detectChanges();
    expect(notificacionesApi.eliminar).toHaveBeenCalledExactlyOnceWith('6');
    expect(notificacionesApi.listar).toHaveBeenCalledOnce();
    expect(pagina.notificaciones().map((item) => item.id_notificacion)).toEqual(['7']);
    expect(pagina.noLeidas()).toBe(0);
    expect(pagina.paginaNotificaciones().total).toBe(1);
    expect(raiz.textContent).not.toContain('Pedido nuevo');
  });

  it('404 retira la notificación, mientras red y 503 la conservan para reintentar', async () => {
    const fixture = TestBed.createComponent(TiendaPage);
    fixture.detectChanges();
    const pagina = fixture.componentInstance;
    await vi.waitFor(() => expect(pagina.comprobandoReciente()).toBe(false));
    notificacionesApi.listar.mockClear().mockResolvedValue({ datos: [notificacion], paginacion: { pagina: 1, limite: 20, total: 1 }, no_leidas: 1 });
    pagina.verNotificaciones();
    await vi.waitFor(() => expect(pagina.cargandoNotificaciones()).toBe(false));
    pagina.pedirEliminarNotificacion('6');
    notificacionesApi.eliminar.mockRejectedValueOnce(new NotificacionError(0, 'sin_conexion'));
    await pagina.eliminarNotificacion('6');
    expect(pagina.notificaciones()).toEqual([notificacion]);
    expect(pagina.noLeidas()).toBe(1);
    expect(pagina.avisoNotificaciones()).toContain('No se pudo eliminar');
    notificacionesApi.eliminar.mockRejectedValueOnce(new NotificacionError(503, 'no_disponible'));
    await pagina.eliminarNotificacion('6');
    expect(pagina.notificaciones()).toEqual([notificacion]);
    expect(pagina.avisoNotificaciones()).toContain('no está disponible');
    notificacionesApi.eliminar.mockRejectedValueOnce(new NotificacionError(404, 'no_encontrado'));
    await pagina.eliminarNotificacion('6');
    expect(pagina.notificaciones()).toEqual([]);
    expect(pagina.noLeidas()).toBe(0);
    expect(pagina.paginaNotificaciones().total).toBe(0);
  });

  it('401 al eliminar invalida la sesión por el servicio y limpia la bandeja', async () => {
    const fixture = TestBed.createComponent(TiendaPage);
    fixture.detectChanges();
    const pagina = fixture.componentInstance;
    await vi.waitFor(() => expect(pagina.comprobandoReciente()).toBe(false));
    const navegar = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    notificacionesApi.listar.mockClear().mockResolvedValue({ datos: [notificacion], paginacion: { pagina: 1, limite: 20, total: 1 }, no_leidas: 1 });
    pagina.verNotificaciones();
    await vi.waitFor(() => expect(pagina.cargandoNotificaciones()).toBe(false));
    pagina.pedirEliminarNotificacion('6');
    notificacionesApi.eliminar.mockImplementationOnce(async () => {
      sesion.sujeto = null;
      throw new NotificacionError(401, 'sesion_no_valida');
    });
    await pagina.eliminarNotificacion('6');
    expect(pagina.notificaciones()).toEqual([]);
    expect(pagina.noLeidas()).toBe(0);
    expect(pagina.confirmandoEliminarNotificacion()).toBeNull();
    expect(navegar).toHaveBeenCalledWith('/acceso');
  });

  it('401 en la bandeja limpia el estado y envía a acceso; 503 ofrece reintentar', async () => {
    const fixture = TestBed.createComponent(TiendaPage);
    fixture.detectChanges();
    const pagina = fixture.componentInstance;
    await vi.waitFor(() => expect(pagina.comprobandoReciente()).toBe(false));
    const navegar = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    notificacionesApi.listar.mockClear().mockRejectedValueOnce(new NotificacionError(401, 'sesion_no_valida'));
    pagina.verNotificaciones();
    await vi.waitFor(() => expect(pagina.cargandoNotificaciones()).toBe(false));
    expect(pagina.notificaciones()).toEqual([]);
    expect(pagina.noLeidas()).toBe(0);
    expect(navegar).toHaveBeenCalledWith('/acceso');
    notificacionesApi.listar.mockRejectedValueOnce(new NotificacionError(503, 'no_disponible'));
    pagina.verNotificaciones();
    await vi.waitFor(() => expect(pagina.cargandoNotificaciones()).toBe(false));
    expect(pagina.avisoNotificaciones()).toContain('no está disponible');
    fixture.detectChanges();
    const reintentar = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button')).find((b) => b.textContent === 'Reintentar');
    expect(reintentar).toBeDefined();
    notificacionesApi.listar.mockResolvedValueOnce({ datos: [notificacion], paginacion: { pagina: 1, limite: 20, total: 1 }, no_leidas: 1 });
    reintentar?.click();
    await vi.waitFor(() => expect(pagina.cargandoNotificaciones()).toBe(false));
    expect(pagina.notificaciones()).toEqual([notificacion]);
  });

  it('cerrar sesión limpia el estado de la bandeja', async () => {
    const fixture = TestBed.createComponent(TiendaPage);
    fixture.detectChanges();
    const pagina = fixture.componentInstance;
    await vi.waitFor(() => expect(pagina.comprobandoReciente()).toBe(false));
    vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    notificacionesApi.listar.mockClear().mockResolvedValue({ datos: [notificacion], paginacion: { pagina: 1, limite: 20, total: 1 }, no_leidas: 1 });
    pagina.verNotificaciones();
    await vi.waitFor(() => expect(pagina.cargandoNotificaciones()).toBe(false));
    expect(pagina.noLeidas()).toBe(1);
    await pagina.cerrarSesion();
    expect(pagina.notificaciones()).toEqual([]);
    expect(pagina.noLeidas()).toBe(0);
    expect(pagina.filtroNotificaciones()).toBe('todas');
    expect(pushApi.desactivar).toHaveBeenCalled();
  });

  it('Ayuda lista Mis solicitudes con etiquetas de estado en español, filtro y paginación', async () => {
    const fixture = TestBed.createComponent(TiendaPage);
    fixture.detectChanges();
    const pagina = fixture.componentInstance;
    await vi.waitFor(() => expect(pagina.comprobandoReciente()).toBe(false));
    pagina.verAyuda();
    await vi.waitFor(() => expect(pagina.cargandoSoporte()).toBe(false));
    expect(soporteApi.listar).toHaveBeenCalledWith({ pagina: 1, limite: 20 });
    expect(pagina.solicitudesSoporte()).toEqual([solicitudSoporte]);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Pendiente');
    soporteApi.listar.mockClear().mockResolvedValue({ datos: [{ ...solicitudSoporte, estado: 'en_atencion' }], paginacion: { pagina: 1, limite: 20, total: 21 } });
    pagina.filtrarSoporte('en_atencion');
    await vi.waitFor(() => expect(pagina.cargandoSoporte()).toBe(false));
    expect(soporteApi.listar).toHaveBeenCalledWith({ pagina: 1, limite: 20, estado: 'en_atencion' });
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('En atención');
    await pagina.cargarSoporte(2);
    expect(soporteApi.listar).toHaveBeenLastCalledWith({ pagina: 2, limite: 20, estado: 'en_atencion' });
  });

  it('Nueva solicitud toma los pedidos del seguimiento existente, valida y confirma el envío', async () => {
    const fixture = TestBed.createComponent(TiendaPage);
    fixture.detectChanges();
    const pagina = fixture.componentInstance;
    await vi.waitFor(() => expect(pagina.comprobandoReciente()).toBe(false));
    servicio.listar.mockClear().mockResolvedValue({ datos: [pedido], paginacion: { pagina: 1, limite: 20, total: 1 } });
    pagina.verAyuda();
    await vi.waitFor(() => expect(pagina.cargandoSoporte()).toBe(false));
    pagina.abrirNuevaSolicitud();
    await vi.waitFor(() => expect(pagina.cargandoPedidos()).toBe(false));
    expect(servicio.listar).toHaveBeenCalled();
    expect(pagina.listaPedidos()).toEqual([pedido]);
    await pagina.enviarNuevaSolicitud();
    expect(soporteApi.crear).not.toHaveBeenCalled();
    expect(pagina.avisoNuevaSoporte()).toContain('asunto');
    pagina.nuevoAsuntoSoporte.set('No llegó mi pedido');
    pagina.nuevaDescripcionSoporte.set('El pedido no llegó a la hora acordada.');
    pagina.nuevoPedidoSoporte.set('1');
    await pagina.enviarNuevaSolicitud();
    expect(soporteApi.crear).toHaveBeenCalledWith('No llegó mi pedido', 'El pedido no llegó a la hora acordada.', '1');
    expect(pagina.resultadoNuevaSoporte()?.id_solicitud).toBe('8');
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Solicitud enviada');
    pagina.verSolicitudCreada();
    await vi.waitFor(() => expect(pagina.cargandoDetalleSoporte()).toBe(false));
    expect(pagina.vistaAyuda()).toBe('detalle');
    expect(soporteApi.detalle).toHaveBeenCalledWith('8');
  });

  it('el detalle muestra las respuestas en orden cronológico, permite responder y recarga', async () => {
    const fixture = TestBed.createComponent(TiendaPage);
    fixture.detectChanges();
    const pagina = fixture.componentInstance;
    await vi.waitFor(() => expect(pagina.comprobandoReciente()).toBe(false));
    soporteApi.detalle.mockReset().mockResolvedValueOnce({ ...detalleSoporte, estado: 'en_atencion',
      respuestas: [{ autor: 'Tú', mensaje: 'Primer mensaje', fecha: '2027-01-16T09:00:00.000Z' },
        { autor: 'Atención', mensaje: 'Respuesta del equipo', fecha: '2027-01-16T09:10:00.000Z' }] })
      .mockResolvedValueOnce({ ...detalleSoporte, estado: 'en_atencion',
        respuestas: [{ autor: 'Tú', mensaje: 'Primer mensaje', fecha: '2027-01-16T09:00:00.000Z' },
          { autor: 'Atención', mensaje: 'Respuesta del equipo', fecha: '2027-01-16T09:10:00.000Z' },
          { autor: 'Tú', mensaje: 'Gracias, lo reviso', fecha: '2027-01-16T09:15:00.000Z' }] });
    pagina.vista.set('ayuda');
    pagina.abrirDetalleSoporte('8');
    await vi.waitFor(() => expect(pagina.cargandoDetalleSoporte()).toBe(false));
    fixture.detectChanges();
    const texto = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(texto.indexOf('Primer mensaje')).toBeLessThan(texto.indexOf('Respuesta del equipo'));
    pagina.nuevoMensajeSoporte.set('Gracias, lo reviso');
    await pagina.enviarRespuestaSoporte();
    expect(soporteApi.responder).toHaveBeenCalledWith('8', 'Gracias, lo reviso');
    expect(soporteApi.detalle).toHaveBeenCalledTimes(2);
    expect(pagina.detalleSoporte()?.respuestas).toHaveLength(3);
    expect(pagina.nuevoMensajeSoporte()).toBe('');
  });

  it('una solicitud resuelta deshabilita responder con el aviso correspondiente', async () => {
    const fixture = TestBed.createComponent(TiendaPage);
    fixture.detectChanges();
    const pagina = fixture.componentInstance;
    await vi.waitFor(() => expect(pagina.comprobandoReciente()).toBe(false));
    soporteApi.detalle.mockReset().mockResolvedValue({ ...detalleSoporte, estado: 'resuelta' });
    pagina.vista.set('ayuda');
    pagina.abrirDetalleSoporte('8');
    await vi.waitFor(() => expect(pagina.cargandoDetalleSoporte()).toBe(false));
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Esta solicitud está resuelta');
    expect((fixture.nativeElement as HTMLElement).querySelector('#soporte-mensaje')).toBeNull();
    pagina.nuevoMensajeSoporte.set('Quiero responder');
    await pagina.enviarRespuestaSoporte();
    expect(soporteApi.responder).not.toHaveBeenCalled();
  });

  it('errores de soporte: 401 vuelve a acceso, 404 informa la solicitud inexistente y 503 ofrece Reintentar', async () => {
    const fixture = TestBed.createComponent(TiendaPage);
    fixture.detectChanges();
    const pagina = fixture.componentInstance;
    await vi.waitFor(() => expect(pagina.comprobandoReciente()).toBe(false));
    const navegar = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    soporteApi.listar.mockClear().mockRejectedValueOnce(new SoporteError(401, 'sesion_no_valida'));
    pagina.verAyuda();
    await vi.waitFor(() => expect(pagina.cargandoSoporte()).toBe(false));
    expect(pagina.solicitudesSoporte()).toEqual([]);
    expect(navegar).toHaveBeenCalledWith('/acceso');
    soporteApi.detalle.mockReset().mockRejectedValueOnce(new SoporteError(404, 'no_encontrado'));
    pagina.abrirDetalleSoporte('99');
    await vi.waitFor(() => expect(pagina.cargandoDetalleSoporte()).toBe(false));
    expect(pagina.avisoDetalleSoporte()).toBe('No se encontró la solicitud.');
    soporteApi.listar.mockRejectedValueOnce(new SoporteError(503, 'no_disponible'));
    pagina.verAyuda();
    await vi.waitFor(() => expect(pagina.cargandoSoporte()).toBe(false));
    expect(pagina.avisoSoporte()).toContain('no está disponible');
    fixture.detectChanges();
    const reintentar = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button')).find((b) => b.textContent === 'Reintentar');
    expect(reintentar).toBeDefined();
    soporteApi.listar.mockResolvedValueOnce({ datos: [solicitudSoporte], paginacion: { pagina: 1, limite: 20, total: 1 } });
    reintentar?.click();
    await vi.waitFor(() => expect(pagina.cargandoSoporte()).toBe(false));
    expect(pagina.solicitudesSoporte()).toEqual([solicitudSoporte]);
  });

  it('un 409 al responder informa que la solicitud ya cambió de estado', async () => {
    const fixture = TestBed.createComponent(TiendaPage);
    fixture.detectChanges();
    const pagina = fixture.componentInstance;
    await vi.waitFor(() => expect(pagina.comprobandoReciente()).toBe(false));
    pagina.abrirDetalleSoporte('8');
    await vi.waitFor(() => expect(pagina.cargandoDetalleSoporte()).toBe(false));
    soporteApi.responder.mockRejectedValueOnce(new SoporteError(409, 'solicitud_resuelta'));
    pagina.nuevoMensajeSoporte.set('Otro mensaje');
    await pagina.enviarRespuestaSoporte();
    expect(pagina.avisoDetalleSoporte()).toBe('Esta solicitud está resuelta.');
  });

  it('cerrar sesión limpia el estado de ayuda y soporte', async () => {
    const fixture = TestBed.createComponent(TiendaPage);
    fixture.detectChanges();
    const pagina = fixture.componentInstance;
    await vi.waitFor(() => expect(pagina.comprobandoReciente()).toBe(false));
    vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    pagina.verAyuda();
    await vi.waitFor(() => expect(pagina.cargandoSoporte()).toBe(false));
    expect(pagina.solicitudesSoporte()).toEqual([solicitudSoporte]);
    await pagina.cerrarSesion();
    expect(pagina.solicitudesSoporte()).toEqual([]);
    expect(pagina.vistaAyuda()).toBe('lista');
    expect(pagina.filtroSoporte()).toBe('');
  });

  async function abrirAsistentes() {
    const fixture = TestBed.createComponent(TiendaPage);
    fixture.detectChanges();
    const pagina = fixture.componentInstance;
    await vi.waitFor(() => expect(pagina.comprobandoReciente()).toBe(false));
    vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    pagina.verAsistentes();
    fixture.detectChanges();
    const raiz = fixture.nativeElement as HTMLElement;
    const boton = (texto: string) => Array.from(raiz.querySelectorAll('button')).find((b) => b.textContent?.trim() === texto);
    return { fixture, pagina, raiz, boton };
  }

  it('el encabezado ofrece «Asistentes» y la vista muestra Catálogo, Seguimiento y Soporte con identificación de IA', async () => {
    const { fixture, pagina, raiz, boton } = await abrirAsistentes();
    expect(pagina.vista()).toBe('asistentes');
    expect(asistentesApi.sincronizarTitular).toHaveBeenCalled();
    expect(raiz.querySelector('header')?.textContent).toContain('Asistentes');
    expect(boton('Catálogo')).toBeDefined();
    expect(boton('Seguimiento')).toBeDefined();
    expect(boton('Soporte')).toBeDefined();
    expect(raiz.textContent).toContain('asistente de IA');
    expect(raiz.textContent).toContain('Todavía no hay mensajes con este asistente.');
    expect((raiz.querySelector('#asistente-mensaje') as HTMLInputElement).getAttribute('maxlength')).toBe('500');
    pagina.seleccionarAsistente('aac-002');
    fixture.detectChanges();
    expect(pagina.asistenteActivo()).toBe('aac-002');
    expect(raiz.querySelector('label[for="asistente-mensaje"]')?.textContent).toContain('Seguimiento');
  });

  async function ayudaInformativa() {
    const fixture = TestBed.createComponent(TiendaPage);
    fixture.detectChanges();
    const pagina = fixture.componentInstance;
    await vi.waitFor(() => expect(pagina.comprobandoReciente()).toBe(false));
    pagina.verAyuda();
    await vi.waitFor(() => expect(pagina.cargandoInformacionAyuda()).toBe(false));
    fixture.detectChanges();
    return { fixture, pagina, raiz: fixture.nativeElement as HTMLElement };
  }

  it('Ayuda muestra contacto del API, domingo cerrado y enlace de WhatsApp ecuatoriano sin transmitir datos de la cuenta', async () => {
    servicio.informacionNegocio.mockResolvedValue({ direccion: 'Calle Central, Junín', telefono: '0991234567',
      horarios: { zona: 'America/Guayaquil', dias: [
        { dia: 1, abre: '00:00', cierra: '24:00' }, { dia: 2, abre: '00:00', cierra: '24:00' },
        { dia: 3, abre: '00:00', cierra: '24:00' }, { dia: 4, abre: '00:00', cierra: '24:00' },
        { dia: 5, abre: '00:00', cierra: '24:00' }, { dia: 6, abre: '00:00', cierra: '24:00' },
      ] } });
    const { raiz } = await ayudaInformativa();
    expect(servicio.informacionNegocio).toHaveBeenCalledOnce();
    expect(raiz.textContent).toContain('Calle Central, Junín');
    expect(raiz.textContent).toContain('0991234567');
    expect(raiz.textContent).toContain('America/Guayaquil');
    const horarios = raiz.querySelector('.ayuda-horarios');
    expect([...horarios!.querySelectorAll('dt')].map((dia) => dia.textContent?.trim())).toEqual([
      'Lunes:', 'Martes:', 'Miércoles:', 'Jueves:', 'Viernes:', 'Sábado:', 'Domingo:',
    ]);
    expect([...horarios!.querySelectorAll('dd')].map((dia) => dia.textContent)).toEqual([
      '00:00 a 24:00', '00:00 a 24:00', '00:00 a 24:00', '00:00 a 24:00', '00:00 a 24:00', '00:00 a 24:00', 'cerrado',
    ]);
    expect(horarios?.textContent).toContain('Domingo: cerrado');
    const enlace = raiz.querySelector('.ayuda-whatsapp') as HTMLAnchorElement;
    expect(enlace.getAttribute('href')).toBe('https://wa.me/593991234567');
    expect(enlace.getAttribute('target')).toBe('_blank');
    expect(enlace.getAttribute('rel')).toBe('noopener noreferrer');
    expect(raiz.textContent).toContain('No se envían datos de su cuenta');
  });

  it('Ayuda marca Cerrado también para un día laborable ausente en horarios.dias', async () => {
    servicio.informacionNegocio.mockResolvedValue({ direccion: null, telefono: null,
      horarios: { zona: 'America/Guayaquil', dias: [1, 2, 3, 5, 6].map((dia) => ({ dia, abre: '00:00', cierra: '24:00' })) } });
    const { raiz } = await ayudaInformativa();
    const horarios = raiz.querySelector('.ayuda-horarios')!;
    expect(horarios.querySelectorAll('dt')).toHaveLength(7);
    expect(horarios.textContent).toContain('Jueves: Cerrado');
    expect(horarios.textContent).toContain('Domingo: cerrado');
  });

  it('Ayuda no inventa teléfono, dirección, correo ni WhatsApp cuando no están configurados', async () => {
    const { raiz } = await ayudaInformativa();
    expect(raiz.textContent?.match(/No configurado por el negocio todavía/g)?.length).toBe(3);
    expect(raiz.querySelector('.ayuda-whatsapp')).toBeNull();
    expect(raiz.querySelector('.ayuda-contacto')?.textContent).not.toMatch(/correo/i);
    expect(raiz.textContent).toContain('No hay horarios publicados todavía');
    expect(raiz.querySelector('.ayuda-horarios')).toBeNull();
  });

  it('Ayuda muestra políticas aprobadas y 9 preguntas con acordeón controlable por teclado', async () => {
    const { fixture, raiz, pagina } = await ayudaInformativa();
    expect(raiz.querySelectorAll('.ayuda-politicas li')).toHaveLength(5);
    expect(raiz.textContent).toContain('USD 5.00');
    expect(raiz.textContent).toContain('no confirma el pago');
    expect(raiz.textContent).toContain('mayores de 18 años');
    expect(raiz.textContent).toContain('no se entrega');
    expect(raiz.querySelectorAll('.ayuda-acordeon')).toHaveLength(9);
    expect(raiz.textContent).toContain('no sustituyen estas políticas');
    const boton = raiz.querySelector('.ayuda-acordeon') as HTMLButtonElement;
    expect(boton.getAttribute('aria-expanded')).toBe('false');
    const respuesta = raiz.querySelector(`#${boton.getAttribute('aria-controls')}`) as HTMLElement;
    expect(respuesta.hidden).toBe(true);
    boton.click();
    fixture.detectChanges();
    expect(pagina.preguntaAbierta()).toBe(0);
    expect(boton.getAttribute('aria-expanded')).toBe('true');
    expect(respuesta.hidden).toBe(false);
    boton.click();
    fixture.detectChanges();
    expect(boton.getAttribute('aria-expanded')).toBe('false');
  });

  it('el buscador de preguntas ignora tildes y mayúsculas e informa cuando no hay resultados', async () => {
    const { fixture, raiz } = await ayudaInformativa();
    const buscar = raiz.querySelector('#buscar-preguntas-ayuda') as HTMLInputElement;
    buscar.value = 'MAYORIA EDAD';
    buscar.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(raiz.querySelectorAll('.ayuda-acordeon')).toHaveLength(1);
    expect(raiz.textContent).toContain('¿Se verifica la mayoría de edad al recibir?');
    buscar.value = 'sincoincidencia';
    buscar.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(raiz.querySelectorAll('.ayuda-acordeon')).toHaveLength(0);
    expect(raiz.textContent).toContain('No se encontraron preguntas frecuentes');
  });

  it('Catálogo, Seguimiento y Soporte ofrecen las tres modalidades con texto siempre disponible', async () => {
    prepararVoz();
    const { fixture, pagina, raiz, boton } = await abrirAsistentes();
    expect(boton('Iniciar conversación por voz')).toBeDefined();
    pagina.seleccionarAsistente('aac-002');
    fixture.detectChanges();
    expect(boton('Iniciar conversación por voz')).toBeDefined();
    pagina.seleccionarAsistente('aac-003');
    fixture.detectChanges();
    expect(boton('Iniciar conversación por voz')).toBeDefined();
    expect(boton('Grabar mensaje de voz')).toBeDefined();
    expect(raiz.querySelector('#titulo-voz-asistente')).not.toBeNull();
    expect(raiz.querySelector('#titulo-conversacion-voz')).not.toBeNull();
    expect(raiz.querySelector('#asistente-mensaje')).not.toBeNull();
  });

  it('Soporte exige confirmación antes de enviar voz grabada y muestra la respuesta validada en texto', async () => {
    prepararVoz();
    asistentesApi.enviarVoz.mockImplementation((asistente: AsistenteId) => responderAsistente({ origen: 'sistema', texto: 'Consulte horarios publicados en Contacto y ubicación.' })(asistente, 'Mensaje de voz'));
    const { fixture, pagina, raiz, boton } = await abrirAsistentes();
    pagina.seleccionarAsistente('aac-003');
    await grabarVoz(pagina, fixture);
    boton('Enviar mensaje de voz')?.click();
    fixture.detectChanges();
    expect(asistentesApi.enviarVoz).not.toHaveBeenCalled();
    expect(raiz.textContent).toContain('al asistente Soporte');
    boton('Confirmar y enviar')?.click();
    await vi.waitFor(() => expect(pagina.estadoVoz()).toBe('inactivo'));
    fixture.detectChanges();
    expect(asistentesApi.enviarVoz).toHaveBeenCalledOnce();
    expect(asistentesApi.enviarVoz.mock.calls[0][0]).toBe('aac-003');
    expect(raiz.querySelector('[role="log"]')?.textContent).toContain('Consulte horarios publicados');
  });

  it('envía el mensaje al asistente activo, muestra el historial y limpia el campo', async () => {
    const { fixture, pagina, raiz } = await abrirAsistentes();
    pagina.mensajeAsistente.set('  ¿Qué productos hay?  ');
    await pagina.enviarAsistente();
    fixture.detectChanges();
    expect(asistentesApi.consultar).toHaveBeenCalledWith('aac-001', '  ¿Qué productos hay?  ');
    expect(pagina.mensajeAsistente()).toBe('');
    expect(pagina.avisoAsistente()).toBe('');
    expect(raiz.querySelector('[role="log"]')?.textContent).toContain('¿Qué productos hay?');
    expect(raiz.querySelector('[role="log"]')?.textContent).toContain('Respuesta de prueba');
    expect(raiz.querySelector('[role="log"]')?.textContent).toContain('Asistente de IA · Catálogo');
    expect(raiz.textContent).not.toContain('Crear solicitud de soporte');
  });

  it('un mensaje de sistema se identifica como tal y no se llama al servicio con entrada no válida', async () => {
    asistentesApi.consultar.mockImplementation(responderAsistente({ origen: 'sistema', texto: 'Texto controlado' }));
    const { fixture, pagina, raiz } = await abrirAsistentes();
    pagina.mensajeAsistente.set('   ');
    await pagina.enviarAsistente();
    pagina.mensajeAsistente.set('a'.repeat(501));
    await pagina.enviarAsistente();
    pagina.mensajeAsistente.set('uno\ndos');
    await pagina.enviarAsistente();
    expect(asistentesApi.consultar).not.toHaveBeenCalled();
    expect(pagina.avisoAsistente()).toContain('entre 1 y 500 caracteres');
    pagina.mensajeAsistente.set('Hola');
    await pagina.enviarAsistente();
    fixture.detectChanges();
    expect(raiz.querySelector('[role="log"]')?.textContent).toContain('Mensaje del sistema');
  });

  it('muestra la espera, bloquea el envío y el cambio de asistente mientras consulta', async () => {
    let liberar: () => void = () => undefined;
    asistentesApi.consultar.mockImplementation(() => new Promise((resolver) => { enviandoDoble.set('aac-001'); liberar = () => { enviandoDoble.set(null); resolver({}); }; }));
    const { fixture, pagina, raiz, boton } = await abrirAsistentes();
    pagina.mensajeAsistente.set('Hola');
    const envio = pagina.enviarAsistente();
    fixture.detectChanges();
    expect(raiz.querySelector('[role="status"]')?.textContent).toContain('Esperando la respuesta del asistente de IA');
    expect((boton('Enviando…') as HTMLButtonElement).disabled).toBe(true);
    expect((boton('Soporte') as HTMLButtonElement).disabled).toBe(true);
    await pagina.enviarAsistente();
    pagina.seleccionarAsistente('aac-003');
    expect(asistentesApi.consultar).toHaveBeenCalledOnce();
    expect(pagina.asistenteActivo()).toBe('aac-001');
    liberar();
    await envio;
  });

  it.each([
    ['409 fuera de dominio', new AsistenteError(409, 'fuera_de_dominio'), 'fuera del ámbito de este asistente'],
    ['429 demasiadas solicitudes con espera', new AsistenteError(429, 'demasiadas_solicitudes', 30), 'Podrá volver a intentarlo en 30 segundos.'],
    ['429 demasiadas solicitudes con 1 segundo', new AsistenteError(429, 'demasiadas_solicitudes', 1), 'en 1 segundo.'],
    ['429 demasiadas solicitudes sin cabecera', new AsistenteError(429, 'demasiadas_solicitudes'), 'Espere un momento'],
    ['429 presupuesto agotado', new AsistenteError(429, 'presupuesto_agotado'), 'límite de uso'],
    ['503 asistente no configurado', new AsistenteError(503, 'asistente_no_configurado'), 'El asistente aún no está disponible.'],
    ['503 genérico', new AsistenteError(503, 'asistente_no_disponible'), 'El servicio no está disponible. Reintente la consulta.'],
    ['503 sin cuerpo', new AsistenteError(503, 'no_disponible'), 'El servicio no está disponible.'],
    ['403 sin permiso', new AsistenteError(403, 'sin_permiso'), 'no tiene permiso'],
    ['sin conexión', new AsistenteError(0, 'sin_conexion'), 'No hay conexión'],
  ])('error %s: mensaje en español, conserva el texto escrito y no cierra la sesión', async (_nombre, error, texto) => {
    asistentesApi.consultar.mockRejectedValueOnce(error);
    const { fixture, pagina, raiz } = await abrirAsistentes();
    const navegar = TestBed.inject(Router).navigateByUrl as unknown as ReturnType<typeof vi.fn>;
    pagina.mensajeAsistente.set('Hola');
    await pagina.enviarAsistente();
    fixture.detectChanges();
    expect(pagina.avisoAsistente()).toContain(texto);
    expect(raiz.querySelector('[role="alert"]')?.textContent).toContain(texto);
    expect(pagina.mensajeAsistente()).toBe('Hola');
    expect(asistentesApi.limpiar).not.toHaveBeenCalled();
    expect(navegar).not.toHaveBeenCalled();
    expect(sesion.cerrar).not.toHaveBeenCalled();
  });

  it('401 limpia los asistentes, avisa y vuelve a acceso', async () => {
    asistentesApi.consultar.mockRejectedValueOnce(new AsistenteError(401, 'sesion_no_valida'));
    const { pagina } = await abrirAsistentes();
    pagina.mensajeAsistente.set('Hola');
    await pagina.enviarAsistente();
    expect(asistentesApi.limpiar).toHaveBeenCalled();
    expect(pagina.avisoAsistente()).toContain('sesión cambió o caducó');
    expect(pagina.mensajeAsistente()).toBe('');
    expect(TestBed.inject(Router).navigateByUrl).toHaveBeenCalledWith('/acceso');
  });

  it('la derivación de AAC-003 muestra «Crear solicitud de soporte» y abre la nueva solicitud sin crearla', async () => {
    asistentesApi.consultar.mockImplementation(responderAsistente({ origen: 'sistema', texto: 'Texto de derivación', derivacion: { tipo: 'soporte', accion: 'crear_solicitud' } }));
    const { fixture, pagina, raiz, boton } = await abrirAsistentes();
    pagina.seleccionarAsistente('aac-003');
    pagina.mensajeAsistente.set('Necesito hablar con alguien');
    await pagina.enviarAsistente();
    fixture.detectChanges();
    expect(asistentesApi.consultar).toHaveBeenCalledWith('aac-003', 'Necesito hablar con alguien');
    const crear = boton('Crear solicitud de soporte');
    expect(crear).toBeDefined();
    crear?.click();
    fixture.detectChanges();
    expect(pagina.vista()).toBe('ayuda');
    expect(pagina.vistaAyuda()).toBe('nueva');
    expect(raiz.querySelector('#soporte-asunto')).not.toBeNull();
    expect(soporteApi.crear).not.toHaveBeenCalled();
  });

  it('cerrar sesión limpia los asistentes', async () => {
    const { pagina } = await abrirAsistentes();
    pagina.mensajeAsistente.set('Hola');
    await pagina.enviarAsistente();
    expect(asistentesApi.historiales()['aac-001']).toHaveLength(2);
    pagina.seleccionarAsistente('aac-002');
    pagina.mensajeAsistente.set('Pendiente de enviar');
    await pagina.cerrarSesion();
    expect(asistentesApi.limpiar).toHaveBeenCalled();
    expect(asistentesApi.historiales()['aac-001']).toEqual([]);
    expect(pagina.asistenteActivo()).toBe('aac-001');
    expect(pagina.mensajeAsistente()).toBe('');
    expect(sesion.cerrar).toHaveBeenCalled();
  });

  class GrabadorDoble {
    static instancias: GrabadorDoble[] = [];
    static isTypeSupported = (tipo: string) => tipo === 'audio/webm;codecs=opus';
    state: 'inactive' | 'recording' = 'inactive';
    mimeType: string;
    bytes = 2048;
    ondataavailable: ((evento: { data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor(readonly flujo: unknown, opciones?: { mimeType?: string }) {
      this.mimeType = opciones?.mimeType ?? '';
      GrabadorDoble.instancias.push(this);
    }
    start() { this.state = 'recording'; }
    stop() {
      this.state = 'inactive';
      this.ondataavailable?.({ data: new Blob([new Uint8Array(this.bytes)], { type: this.mimeType }) });
      this.onstop?.();
    }
  }
  const pistaVoz = { stop: vi.fn() };
  const flujoVoz = { getTracks: () => [pistaVoz] };
  const getUserMediaDoble = vi.fn();

  function prepararVoz(disponible = true) {
    GrabadorDoble.instancias = [];
    pistaVoz.stop.mockClear();
    getUserMediaDoble.mockReset().mockResolvedValue(flujoVoz);
    if (disponible) {
      vi.stubGlobal('MediaRecorder', GrabadorDoble);
      Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: getUserMediaDoble }, configurable: true });
    } else {
      vi.stubGlobal('MediaRecorder', undefined);
      Object.defineProperty(navigator, 'mediaDevices', { value: undefined, configurable: true });
    }
    const crear = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:voz-1');
    const revocar = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    return { crear, revocar };
  }

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    Reflect.deleteProperty(navigator, 'mediaDevices');
  });

  async function grabarVoz(pagina: TiendaPage, fixture: { detectChanges: () => void }) {
    await pagina.iniciarGrabacionVoz();
    fixture.detectChanges();
    pagina.detenerGrabacionVoz();
    fixture.detectChanges();
  }

  it('voz: sin MediaRecorder o micrófono se oculta la grabación con un mensaje claro y no se pide el micrófono', async () => {
    prepararVoz(false);
    const { pagina, raiz, boton } = await abrirAsistentes();
    expect(pagina.vozDisponible()).toBe(false);
    expect(boton('Grabar mensaje de voz')).toBeUndefined();
    expect(raiz.textContent).toContain('La grabación de mensajes de voz no está disponible');
    await pagina.iniciarGrabacionVoz();
    expect(getUserMediaDoble).not.toHaveBeenCalled();
    expect(asistentesApi.enviarVoz).not.toHaveBeenCalled();
  });

  it('voz: el micrófono se pide solo al pulsar, se graba, se escucha y se descarta liberando pistas y URL', async () => {
    const { crear, revocar } = prepararVoz();
    const { fixture, pagina, raiz, boton } = await abrirAsistentes();
    expect(getUserMediaDoble).not.toHaveBeenCalled();
    expect(boton('Grabar mensaje de voz')).toBeDefined();
    boton('Grabar mensaje de voz')?.click();
    await vi.waitFor(() => expect(pagina.estadoVoz()).toBe('grabando'));
    fixture.detectChanges();
    expect(getUserMediaDoble).toHaveBeenCalledOnce();
    expect(getUserMediaDoble).toHaveBeenCalledWith({ audio: true });
    expect(GrabadorDoble.instancias).toHaveLength(1);
    expect(GrabadorDoble.instancias[0].mimeType).toBe('audio/webm;codecs=opus');
    expect(raiz.querySelector('[role="status"]')?.textContent).toContain('Grabando');
    boton('Detener grabación')?.click();
    fixture.detectChanges();
    expect(pagina.estadoVoz()).toBe('grabado');
    expect(pistaVoz.stop).toHaveBeenCalled();
    expect(crear).toHaveBeenCalledOnce();
    expect(raiz.querySelector('audio')?.getAttribute('src')).toBe('blob:voz-1');
    expect(boton('Enviar mensaje de voz')).toBeDefined();
    boton('Descartar grabación')?.click();
    fixture.detectChanges();
    expect(pagina.estadoVoz()).toBe('inactivo');
    expect(revocar).toHaveBeenCalledWith('blob:voz-1');
    expect(raiz.querySelector('audio')).toBeNull();
    expect(asistentesApi.enviarVoz).not.toHaveBeenCalled();
  });

  it('voz: el contador avanza y la grabación se detiene sola a los 60 s', async () => {
    prepararVoz();
    vi.useFakeTimers();
    const { fixture, pagina } = await abrirAsistentes();
    await pagina.iniciarGrabacionVoz();
    await vi.advanceTimersByTimeAsync(5000);
    expect(pagina.segundosVoz()).toBe(5);
    expect(pagina.estadoVoz()).toBe('grabando');
    await vi.advanceTimersByTimeAsync(55000);
    fixture.detectChanges();
    expect(pagina.estadoVoz()).toBe('grabado');
    expect(pagina.duracionVozMs()).toBe(60000);
    expect(pagina.duracionVozSegundos()).toBe(60);
    expect(GrabadorDoble.instancias[0].state).toBe('inactive');
  });

  it.each([
    ['permiso denegado', 'NotAllowedError', 'No se concedió el permiso del micrófono'],
    ['sin micrófono', 'NotFoundError', 'No se encontró un micrófono'],
    ['otro fallo', 'AbortError', 'No se pudo acceder al micrófono'],
  ])('voz: %s muestra un mensaje en español y no queda grabación', async (_nombre, nombreError, texto) => {
    prepararVoz();
    const error = new Error('x');
    error.name = nombreError;
    getUserMediaDoble.mockRejectedValueOnce(error);
    const { fixture, pagina, raiz } = await abrirAsistentes();
    await pagina.iniciarGrabacionVoz();
    fixture.detectChanges();
    expect(pagina.estadoVoz()).toBe('inactivo');
    expect(raiz.querySelector('[role="alert"]')?.textContent).toContain(texto);
    expect(GrabadorDoble.instancias).toHaveLength(0);
  });

  it('voz: enviar exige confirmación previa con la duración y el aviso de transcripción sin guardado; cancelar no envía', async () => {
    prepararVoz();
    const { fixture, pagina, raiz, boton } = await abrirAsistentes();
    await grabarVoz(pagina, fixture);
    boton('Enviar mensaje de voz')?.click();
    fixture.detectChanges();
    expect(asistentesApi.enviarVoz).not.toHaveBeenCalled();
    expect(pagina.confirmandoVoz()).toBe(true);
    expect(raiz.textContent).toContain('mensaje de voz de 1 s al asistente Catálogo');
    expect(raiz.textContent).toContain('El audio se transcribe y no se guarda');
    boton('Cancelar')?.click();
    fixture.detectChanges();
    expect(pagina.confirmandoVoz()).toBe(false);
    expect(asistentesApi.enviarVoz).not.toHaveBeenCalled();
    expect(pagina.estadoVoz()).toBe('grabado');
  });

  it('voz: al confirmar envía una sola vez al asistente activo, muestra la respuesta y libera la grabación', async () => {
    const { revocar } = prepararVoz();
    const { fixture, pagina, raiz, boton } = await abrirAsistentes();
    pagina.seleccionarAsistente('aac-002');
    await grabarVoz(pagina, fixture);
    boton('Enviar mensaje de voz')?.click();
    fixture.detectChanges();
    const confirmar = boton('Confirmar y enviar');
    confirmar?.click();
    confirmar?.click();
    await pagina.enviarVoz();
    await vi.waitFor(() => expect(pagina.estadoVoz()).toBe('inactivo'));
    fixture.detectChanges();
    expect(asistentesApi.enviarVoz).toHaveBeenCalledOnce();
    const [asistente, audio, duracion] = asistentesApi.enviarVoz.mock.calls[0];
    expect(asistente).toBe('aac-002');
    expect(audio).toBeInstanceOf(Blob);
    expect(audio.size).toBe(2048);
    expect(audio.type).toBe('audio/webm;codecs=opus');
    expect(duracion).toBeGreaterThanOrEqual(1);
    expect(duracion).toBeLessThanOrEqual(60000);
    expect(pagina.estadoVoz()).toBe('inactivo');
    expect(revocar).toHaveBeenCalledWith('blob:voz-1');
    expect(raiz.querySelector('[role="log"]')?.textContent).toContain('Respuesta a la voz');
  });

  it('voz: sin confirmación previa el envío no llama al servicio', async () => {
    prepararVoz();
    const { fixture, pagina } = await abrirAsistentes();
    await grabarVoz(pagina, fixture);
    await pagina.enviarVoz();
    expect(asistentesApi.enviarVoz).not.toHaveBeenCalled();
  });

  it('voz: una grabación mayor de 5 MB no se envía y avisa', async () => {
    prepararVoz();
    const { fixture, pagina, raiz } = await abrirAsistentes();
    await pagina.iniciarGrabacionVoz();
    GrabadorDoble.instancias[0].bytes = 5 * 1024 * 1024 + 1;
    pagina.detenerGrabacionVoz();
    fixture.detectChanges();
    expect(pagina.estadoVoz()).toBe('inactivo');
    expect(raiz.querySelector('[role="alert"]')?.textContent).toContain('5 MB');
    expect(asistentesApi.enviarVoz).not.toHaveBeenCalled();
  });

  it.each([
    ['413', new AsistenteError(413, 'audio_demasiado_grande'), 'supera el tamaño máximo de 5 MB'],
    ['415', new AsistenteError(415, 'tipo_audio_no_permitido'), 'formato de audio no es admitido'],
    ['422 duración', new AsistenteError(422, 'duracion_excedida'), 'supera los 60 segundos'],
    ['422 transcripción', new AsistenteError(422, 'transcripcion_no_valida'), 'No se pudo entender el mensaje de voz'],
    ['409', new AsistenteError(409, 'fuera_de_dominio'), 'fuera del ámbito de este asistente'],
    ['429', new AsistenteError(429, 'demasiadas_solicitudes', 10), 'Podrá volver a intentarlo en 10 segundos.'],
    ['503', new AsistenteError(503, 'asistente_no_configurado'), 'El asistente aún no está disponible.'],
  ])('voz: error %s en español y la grabación se conserva para descartarla o reintentar', async (_nombre, error, texto) => {
    prepararVoz();
    asistentesApi.enviarVoz.mockRejectedValueOnce(error);
    const { fixture, pagina, raiz } = await abrirAsistentes();
    await grabarVoz(pagina, fixture);
    pagina.pedirConfirmacionVoz();
    await pagina.enviarVoz();
    fixture.detectChanges();
    expect(raiz.querySelector('[role="alert"]')?.textContent).toContain(texto);
    expect(pagina.estadoVoz()).toBe('grabado');
    expect(pagina.confirmandoVoz()).toBe(false);
    expect(sesion.cerrar).not.toHaveBeenCalled();
  });

  it('voz: 401 limpia asistentes, libera la grabación y vuelve a acceso', async () => {
    const { revocar } = prepararVoz();
    asistentesApi.enviarVoz.mockRejectedValueOnce(new AsistenteError(401, 'sesion_no_valida'));
    const { fixture, pagina } = await abrirAsistentes();
    await grabarVoz(pagina, fixture);
    pagina.pedirConfirmacionVoz();
    await pagina.enviarVoz();
    expect(asistentesApi.limpiar).toHaveBeenCalled();
    expect(pagina.estadoVoz()).toBe('inactivo');
    expect(revocar).toHaveBeenCalledWith('blob:voz-1');
    expect(TestBed.inject(Router).navigateByUrl).toHaveBeenCalledWith('/acceso');
  });

  it('voz: cambiar de asistente durante la grabación la cancela y libera las pistas', async () => {
    prepararVoz();
    const { pagina } = await abrirAsistentes();
    await pagina.iniciarGrabacionVoz();
    expect(pagina.estadoVoz()).toBe('grabando');
    pagina.seleccionarAsistente('aac-003');
    expect(pagina.estadoVoz()).toBe('inactivo');
    expect(pistaVoz.stop).toHaveBeenCalled();
    expect(GrabadorDoble.instancias[0].state).toBe('inactive');
    expect(pagina.segundosVoz()).toBe(0);
  });

  it('voz: cerrar sesión descarta la grabación y libera la URL y las pistas', async () => {
    const { revocar } = prepararVoz();
    const { fixture, pagina } = await abrirAsistentes();
    await grabarVoz(pagina, fixture);
    expect(pagina.estadoVoz()).toBe('grabado');
    await pagina.cerrarSesion();
    expect(pagina.estadoVoz()).toBe('inactivo');
    expect(revocar).toHaveBeenCalledWith('blob:voz-1');
    expect(asistentesApi.enviarVoz).not.toHaveBeenCalled();
    expect(sesion.cerrar).toHaveBeenCalled();
  });

  it('voz: salir de la vista de asistentes y destruir la página libera el micrófono', async () => {
    prepararVoz();
    const { fixture, pagina } = await abrirAsistentes();
    await pagina.iniciarGrabacionVoz();
    pagina.vista.set('catalogo');
    fixture.detectChanges();
    expect(pagina.estadoVoz()).toBe('inactivo');
    expect(GrabadorDoble.instancias[0].state).toBe('inactive');
    pistaVoz.stop.mockClear();
    pagina.vista.set('asistentes');
    await pagina.iniciarGrabacionVoz();
    fixture.destroy();
    expect(pistaVoz.stop).toHaveBeenCalled();
    expect(GrabadorDoble.instancias[1].state).toBe('inactive');
  });

  async function abrirBandeja() {
    const fixture = TestBed.createComponent(TiendaPage);
    fixture.detectChanges();
    const pagina = fixture.componentInstance;
    await vi.waitFor(() => expect(pagina.comprobandoReciente()).toBe(false));
    pagina.verNotificaciones();
    await vi.waitFor(() => expect(pagina.cargandoNotificaciones()).toBe(false));
    fixture.detectChanges();
    const raiz = fixture.nativeElement as HTMLElement;
    const boton = (texto: string) => Array.from(raiz.querySelectorAll('button')).find((b) => b.textContent?.trim() === texto);
    return { fixture, pagina, raiz, boton };
  }

  it('sin configuración o con navegador no compatible no muestra el botón de avisos y no activa nada al abrir', async () => {
    const { fixture, raiz, boton } = await abrirBandeja();
    expect(pushApi.iniciar).toHaveBeenCalledOnce();
    expect(pushApi.activar).not.toHaveBeenCalled();
    expect(boton('Activar avisos en este dispositivo')).toBeUndefined();
    estadoPushDoble.set('no_disponible');
    fixture.detectChanges();
    expect(boton('Activar avisos en este dispositivo')).toBeUndefined();
    expect(raiz.querySelector('[aria-label="Avisos en este dispositivo"]')).toBeNull();
  });

  it('el permiso solo se solicita al pulsar el botón y los estados activado, bloqueado, pendiente y error se comunican', async () => {
    estadoPushDoble.set('inactivo');
    const { fixture, raiz, boton } = await abrirBandeja();
    expect(pushApi.activar).not.toHaveBeenCalled();
    boton('Activar avisos en este dispositivo')?.click();
    expect(pushApi.activar).toHaveBeenCalledOnce();
    estadoPushDoble.set('activando');
    fixture.detectChanges();
    expect(boton('Activando avisos…')?.disabled).toBe(true);
    estadoPushDoble.set('pendiente_servidor');
    fixture.detectChanges();
    expect(raiz.textContent).toContain('Los avisos del dispositivo aún no están habilitados');
    expect(boton('Activar avisos en este dispositivo')).toBeDefined();
    estadoPushDoble.set('error');
    fixture.detectChanges();
    expect(raiz.textContent).toContain('No se pudieron activar los avisos del dispositivo');
    estadoPushDoble.set('bloqueado');
    fixture.detectChanges();
    expect(raiz.textContent).toContain('El navegador bloqueó los avisos');
    expect(boton('Activar avisos en este dispositivo')).toBeUndefined();
    estadoPushDoble.set('activo');
    fixture.detectChanges();
    expect(raiz.textContent).toContain('Los avisos están activados en este dispositivo');
    pushApi.desactivar.mockClear();
    boton('Desactivar avisos')?.click();
    expect(pushApi.desactivar).toHaveBeenCalledOnce();
  });

  it('la bandeja interna sigue funcionando aunque los avisos del dispositivo fallen', async () => {
    estadoPushDoble.set('error');
    notificacionesApi.listar.mockResolvedValue({ datos: [notificacion], paginacion: { pagina: 1, limite: 20, total: 1 }, no_leidas: 1 });
    const { pagina, raiz } = await abrirBandeja();
    expect(pagina.notificaciones()).toEqual([notificacion]);
    expect(raiz.textContent).toContain('Pedido nuevo');
  });

  it('lista y pagina pedidos propios con filtros E2, fecha Ecuador y etiqueta preparado sin séptimo estado', async () => {
    const { fixture, pagina } = await seguimiento();
    servicio.listar.mockClear().mockResolvedValue({ datos: [{ ...pedido, estado: 'preparado' }], paginacion: { pagina: 1, limite: 20, total: 21 } });
    pagina.filtroEstado.set('preparado');
    pagina.filtroDesde.set('2026-12-01');
    pagina.filtroHasta.set('2026-12-23');
    await pagina.cargarSeguimiento(1);
    fixture.detectChanges();
    expect(servicio.listar).toHaveBeenCalledWith({ estado: 'preparado', desde: '2026-12-01', hasta: '2026-12-23', pagina: 1 });
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Listo para retirar o entregar');
    await pagina.cargarSeguimiento(2);
    expect(servicio.listar).toHaveBeenLastCalledWith(expect.objectContaining({ pagina: 2 }));
    pagina.filtroDesde.set('2026-12-24');
    const llamadas = servicio.listar.mock.calls.length;
    await pagina.cargarSeguimiento(1);
    expect(servicio.listar).toHaveBeenCalledTimes(llamadas);
    expect(pagina.avisoPedidos()).toContain('no puede ser posterior');
    expect(pagina.listaPedidos()).toEqual([]);
    pagina.filtroDesde.set('2026-12-01');
    servicio.listar.mockRejectedValueOnce(new PedidoError(400, 'entrada_invalida'));
    await pagina.cargarSeguimiento(1);
    expect(pagina.avisoPedidos()).toContain('no está disponible en el servidor');
    expect(pagina.listaPedidos()).toEqual([]);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).not.toContain('PED-PRUEBA');
  });

  it('detalle muestra historial y pago; cancelar solo se ofrece con estado y pago pendientes y exige confirmación', async () => {
    const { fixture, pagina } = await seguimiento();
    servicio.detalle.mockResolvedValueOnce({ ...detallePropio, estado: 'preparado', historial: [{ ...detallePropio.historial[0], estado_nuevo: 'preparado' }] })
      .mockResolvedValueOnce({ ...detallePropio, pago: { ...detallePropio.pago, estado: 'confirmado' } })
      .mockResolvedValueOnce(detallePropio);
    await pagina.abrirDetalle('1');
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Historial de estados');
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Listo para retirar o entregar');
    expect((fixture.nativeElement as HTMLElement).textContent).not.toContain('Sí, cancelar pedido');
    await pagina.abrirDetalle('1');
    pagina.solicitarCancelacion();
    expect(pagina.confirmarCancelacion()).toBe(false);
    await pagina.abrirDetalle('1');
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Producto ficticio');
    await pagina.cancelarPedido();
    expect(servicio.cancelar).not.toHaveBeenCalled();
    pagina.solicitarCancelacion();
    fixture.detectChanges();
    expect(pagina.confirmarCancelacion()).toBe(true);
    pagina.descartarCancelacion();
    await pagina.cancelarPedido();
    expect(servicio.cancelar).not.toHaveBeenCalled();
  });

  it('confirma cancelación, usa el acuse idempotente y vuelve a pedir E3 para mostrar estado e historial reales', async () => {
    const { fixture, pagina } = await seguimiento();
    servicio.detalle.mockResolvedValueOnce(detallePropio).mockResolvedValueOnce({ ...detallePropio, estado: 'cancelado',
      historial: [...detallePropio.historial, { estado_anterior: 'pendiente', estado_nuevo: 'cancelado', fecha_cambio: pedido.fecha_pedido }] });
    servicio.cancelar.mockResolvedValueOnce({ pedido: { ...pedido, estado: 'cancelado' }, idempotente: true });
    await pagina.abrirDetalle('1');
    pagina.solicitarCancelacion();
    await pagina.cancelarPedido();
    fixture.detectChanges();
    expect(servicio.cancelar).toHaveBeenCalledOnce();
    expect(servicio.cancelar).toHaveBeenCalledWith('1');
    expect(servicio.detalle).toHaveBeenCalledTimes(2);
    expect(pagina.avisoCancelacion()).toContain('ya estaba cancelado');
    expect(pagina.detallePedido()?.estado).toBe('cancelado');
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Cancelado');
    expect((fixture.nativeElement as HTMLElement).textContent).not.toContain('Sí, cancelar pedido');
  });

  it('404 oculta si existe pedido ajeno; 409 y 503 no reenvían cancelación y permiten consultar de nuevo', async () => {
    const { pagina } = await seguimiento();
    servicio.detalle.mockRejectedValueOnce(new PedidoError(404, 'no_encontrado'));
    await pagina.abrirDetalle('8');
    expect(pagina.avisoDetalle()).toBe('No se encontró el pedido solicitado.');
    expect(pagina.detallePedido()).toBeNull();
    for (const error of [new PedidoError(409, 'transicion_no_permitida'), new PedidoError(409, 'estado_cambiado'), new PedidoError(503, 'conflicto_concurrencia')]) {
      servicio.detalle.mockResolvedValueOnce(detallePropio);
      await pagina.abrirDetalle('1');
      pagina.solicitarCancelacion();
      servicio.cancelar.mockRejectedValueOnce(error);
      await pagina.cancelarPedido();
      expect(pagina.detallePedido()).toBeNull();
      expect(pagina.confirmarCancelacion()).toBe(false);
    }
    expect(servicio.cancelar).toHaveBeenCalledTimes(3);
    expect(pagina.avisoCancelacion()).toContain('Consulte el pedido antes de volver a intentarlo');
  });

  it('401 borra datos y remite a acceso; respuestas E3 anteriores no pueden sobrescribir un detalle nuevo', async () => {
    const navegar = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const { pagina } = await seguimiento();
    let devolver!: (valor: typeof detallePropio) => void;
    servicio.detalle.mockReturnValueOnce(new Promise((resolve) => { devolver = resolve; }))
      .mockResolvedValueOnce({ ...detallePropio, id_pedido: '2', codigo: 'PED-OTRO-PROPIO' });
    const anterior = pagina.abrirDetalle('1');
    await pagina.abrirDetalle('2');
    devolver(detallePropio);
    await anterior;
    expect(pagina.detallePedido()?.id_pedido).toBe('2');
    servicio.detalle.mockRejectedValueOnce(new PedidoError(401, 'sesion_no_valida'));
    await pagina.abrirDetalle('1');
    expect(pagina.listaPedidos()).toEqual([]);
    expect(pagina.detallePedido()).toBeNull();
    expect(navegar).toHaveBeenCalledWith('/acceso');
  });

  it('recupera el carrito revisando cada línea con el servidor, avisa y persiste sin renovar la fecha', async () => {
    const local = TestBed.inject(CarritoService);
    const fecha = Date.now() - 60_000;
    local.guardar('1', [{ id_producto: 1, cantidad: 5 }, { id_producto: 2, cantidad: 1 }], fecha);
    catalogoApi.obtenerProducto.mockReset().mockImplementation(async (id: string) => {
      if (id === '1') return productoPublico;
      throw new CatalogoError(404, 'no_encontrado');
    });
    const fixture = TestBed.createComponent(TiendaPage);
    fixture.detectChanges();
    const pagina = fixture.componentInstance;
    await vi.waitFor(() => expect(pagina.avisoCarrito()).toContain('ajustaron'));
    expect(pagina.carrito()).toEqual([{ producto, cantidad: 2 }]);
    expect(pagina.subtotal()).toBe(0.2);
    expect(local.leer('1')).toEqual({ lineas: [{ id_producto: 1, cantidad: 2 }], modificado_en: fecha, aviso: '' });
    expect(catalogoApi.obtenerProducto).toHaveBeenCalledWith('1');
    expect(catalogoApi.obtenerProducto).toHaveBeenCalledWith('2');
    pagina.vista.set('carrito');
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Subtotal orientativo: USD 0.20');
  });

  it('abrir el carrito revalida cada línea con el servidor y retira las agotadas o inexistentes', async () => {
    const fixture = TestBed.createComponent(TiendaPage);
    fixture.detectChanges();
    const pagina = fixture.componentInstance;
    await vi.waitFor(() => expect(pagina.estado()).toBe('listo'));
    pagina.cambiar(producto, 1);
    expect(TestBed.inject(CarritoService).leer('1').lineas).toEqual([{ id_producto: 1, cantidad: 1 }]);
    catalogoApi.obtenerProducto.mockReset().mockRejectedValue(new CatalogoError(404, 'no_encontrado'));
    pagina.verCarrito();
    await vi.waitFor(() => expect(pagina.carrito()).toEqual([]));
    expect(TestBed.inject(CarritoService).leer('1').lineas).toEqual([]);
    expect(pagina.avisoCarrito()).toContain('ajustaron');
  });

  it('con la página abierta descarta líneas al cumplirse 24 horas antes de cotizar o renovar el carrito', async () => {
    const local = TestBed.inject(CarritoService);
    const inicio = Date.now() - 24 * 60 * 60 * 1000 + 1_000;
    local.guardar('1', [{ id_producto: 1, cantidad: 2 }], inicio);
    catalogoApi.obtenerProducto.mockReset().mockResolvedValue(productoPublico);
    const fixture = TestBed.createComponent(TiendaPage);
    fixture.detectChanges();
    const pagina = fixture.componentInstance;
    await vi.waitFor(() => expect(pagina.estado()).toBe('listo'));
    await vi.waitFor(() => expect(pagina.comprobandoReciente()).toBe(false));
    await vi.waitFor(() => expect(pagina.carrito()).toHaveLength(1));
    vi.spyOn(Date, 'now').mockReturnValue(inicio + 24 * 60 * 60 * 1000);
    await pagina.cotizar();
    expect(servicio.cotizar).not.toHaveBeenCalled();
    expect(pagina.carrito()).toEqual([]);
    expect(local.leer('1').lineas).toEqual([]);
    pagina.cambiar(producto, 1);
    expect(local.leer('1').lineas).toEqual([{ id_producto: 1, cantidad: 1 }]);
  });

  it('carga categorías como chips desde /api/categorias y filtra productos por id_categoria en el servidor', async () => {
    const categoriaVinos = { id_categoria: '9', nombre: 'Vinos', descripcion: null, imagen_url: null };
    catalogoApi.listarCategorias.mockReset().mockResolvedValue([categoriaVinos]);
    const fixture = TestBed.createComponent(TiendaPage);
    fixture.detectChanges();
    const pagina = fixture.componentInstance;
    await vi.waitFor(() => expect(pagina.categoriasPublicas()).toEqual([categoriaVinos]));
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Vinos');
    catalogoApi.listarProductos.mockClear().mockResolvedValue({ datos: [productoPublico], paginacion: { pagina: 1, limite: 20, total: 1 } });
    pagina.seleccionarCategoriaPublica('9');
    await vi.waitFor(() => expect(pagina.estado()).toBe('listo'));
    expect(catalogoApi.listarProductos).toHaveBeenCalledWith({ categoria: '9', pagina: 1, limite: 20 });
    expect(pagina.productos()).toEqual([producto]);
  });

  it('la búsqueda tiene anti-rebote y cancela respuestas obsoletas', async () => {
    vi.useFakeTimers();
    const fixture = TestBed.createComponent(TiendaPage);
    fixture.detectChanges();
    const pagina = fixture.componentInstance;
    catalogoApi.listarProductos.mockClear();
    pagina.buscarConRebote('ro');
    pagina.buscarConRebote('ron');
    await vi.advanceTimersByTimeAsync(349);
    expect(catalogoApi.listarProductos).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(catalogoApi.listarProductos).toHaveBeenCalledTimes(1);
    expect(catalogoApi.listarProductos).toHaveBeenCalledWith({ q: 'ron', pagina: 1, limite: 20 });
    vi.useRealTimers();
    let resolverLenta!: (valor: { datos: ProductoPublico[]; paginacion: { pagina: number; limite: number; total: number } }) => void;
    catalogoApi.listarProductos.mockClear()
      .mockReturnValueOnce(new Promise((resolve) => { resolverLenta = resolve; }))
      .mockResolvedValueOnce({ datos: [productoPublico], paginacion: { pagina: 1, limite: 20, total: 1 } });
    pagina.buscarInmediato('vino');
    pagina.buscarInmediato('ron');
    await vi.waitFor(() => expect(pagina.estado()).toBe('listo'));
    resolverLenta({ datos: [], paginacion: { pagina: 1, limite: 20, total: 0 } });
    await Promise.resolve();
    expect(pagina.productos()).toEqual([producto]);
  });

  it('disponible y orden se envían como parámetros del servidor', async () => {
    const fixture = TestBed.createComponent(TiendaPage);
    fixture.detectChanges();
    const pagina = fixture.componentInstance;
    await vi.waitFor(() => expect(pagina.estado()).toBe('listo'));
    catalogoApi.listarProductos.mockClear().mockResolvedValue({ datos: [productoPublico], paginacion: { pagina: 1, limite: 20, total: 1 } });
    pagina.alternarSoloDisponibles();
    await vi.waitFor(() => expect(pagina.estado()).toBe('listo'));
    expect(catalogoApi.listarProductos).toHaveBeenCalledWith({ disponible: true, pagina: 1, limite: 20 });
    pagina.ordenar('precio-asc');
    await vi.waitFor(() => expect(pagina.estado()).toBe('listo'));
    expect(catalogoApi.listarProductos).toHaveBeenCalledWith({ disponible: true, orden: 'precio_asc', pagina: 1, limite: 20 });
    pagina.ordenar('precio-asc');
    await vi.waitFor(() => expect(pagina.estado()).toBe('listo'));
    expect(catalogoApi.listarProductos).toHaveBeenLastCalledWith({ disponible: true, pagina: 1, limite: 20 });
  });

  it('«Ver más» añade la siguiente página sin reemplazar la ya cargada', async () => {
    catalogoApi.listarProductos.mockReset().mockResolvedValue({ datos: [productoPublico], paginacion: { pagina: 1, limite: 20, total: 2 } });
    const fixture = TestBed.createComponent(TiendaPage);
    fixture.detectChanges();
    const pagina = fixture.componentInstance;
    await vi.waitFor(() => expect(pagina.estado()).toBe('listo'));
    expect(pagina.productos()).toEqual([producto]);
    const segundo = { ...productoPublico, id_producto: '2' };
    catalogoApi.listarProductos.mockResolvedValueOnce({ datos: [segundo], paginacion: { pagina: 2, limite: 20, total: 2 } });
    pagina.verMasProductos();
    await vi.waitFor(() => expect(pagina.productos()).toHaveLength(2));
    expect(catalogoApi.listarProductos).toHaveBeenLastCalledWith({ pagina: 2, limite: 20 });
    expect(pagina.productos()[1].id).toBe(2);
  });

  it('Inicio muestra destacados en orden con tarjetas del catálogo y agrega al carrito por el flujo existente', async () => {
    const otro = { ...productoPublico, id_producto: '2', nombre: 'Producto destacado', precio: '3.25' };
    catalogoApi.listarDestacados.mockResolvedValueOnce([otro, productoPublico]);
    const fixture = TestBed.createComponent(TiendaPage);
    fixture.detectChanges();
    const pagina = fixture.componentInstance;
    await vi.waitFor(() => expect(pagina.destacados()).toHaveLength(2));
    fixture.detectChanges();
    const raiz = fixture.nativeElement as HTMLElement;
    const seccion = raiz.querySelector('[aria-labelledby="titulo-destacados"]') as HTMLElement;
    expect(seccion.querySelectorAll('.rejilla article')).toHaveLength(2);
    expect([...seccion.querySelectorAll('article h2')].map((titulo) => titulo.textContent)).toEqual(['Producto destacado', 'Producto reciente']);
    expect(seccion.textContent).toContain('USD 3.25');
    (seccion.querySelector('article > button') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(pagina.cantidadDe(2)).toBe(1);
    expect(raiz.querySelector('header')?.textContent).toContain('Carrito (1)');
  });

  it('un cambio revalida catálogo, categorías, destacados y el carrito sin perder la búsqueda', async () => {
    const fixture = TestBed.createComponent(TiendaPage);
    fixture.detectChanges();
    const pagina = fixture.componentInstance;
    await vi.waitFor(() => expect(pagina.estado()).toBe('listo'));
    pagina.buscarInmediato('ron');
    await vi.waitFor(() => expect(pagina.estado()).toBe('listo'));
    catalogoApi.listarProductos.mockClear();
    catalogoApi.listarCategorias.mockClear();
    catalogoApi.listarDestacados.mockClear();
    recibirEvento('catalogo');
    await vi.waitFor(() => expect(catalogoApi.listarProductos).toHaveBeenCalledWith({ q: 'ron', pagina: 1, limite: 20 }));
    expect(pagina.busquedaCatalogo()).toBe('ron');
    expect(catalogoApi.listarCategorias).toHaveBeenCalled();
    expect(catalogoApi.listarDestacados).toHaveBeenCalled();
    pagina.cambiar(producto, 1);
    pagina.verCarrito();
    catalogoApi.obtenerProducto.mockClear();
    recibirEvento('sondeo');
    await vi.waitFor(() => expect(catalogoApi.obtenerProducto).toHaveBeenCalledWith('1'));
    expect(catalogoApi.listarProductos).toHaveBeenCalledTimes(1);
  });

  it('Inicio omite la sección vacía o fallida sin bloquear catálogo y no repone respuestas antiguas', async () => {
    const fixture = TestBed.createComponent(TiendaPage);
    fixture.detectChanges();
    const pagina = fixture.componentInstance;
    await vi.waitFor(() => expect(catalogoApi.listarDestacados).toHaveBeenCalledOnce());
    fixture.detectChanges();
    const raiz = fixture.nativeElement as HTMLElement;
    expect(raiz.querySelector('#titulo-destacados')).toBeNull();
    let resolver!: (valor: ProductoPublico[]) => void;
    catalogoApi.listarDestacados.mockReturnValueOnce(new Promise((resolve) => { resolver = resolve; }))
      .mockRejectedValueOnce(new CatalogoError(503, 'no_disponible'));
    const anterior = pagina.cargarDestacados();
    await pagina.cargarDestacados();
    resolver([productoPublico]);
    await anterior;
    fixture.detectChanges();
    expect(raiz.querySelector('#titulo-destacados')).toBeNull();
    expect(pagina.estado()).toBe('listo');
    expect(raiz.textContent).toContain('No existen resultados.');
  });

  it('muestra cargando, vacío diferenciado del error, y Reintentar tras un fallo del servidor', async () => {
    catalogoApi.listarProductos.mockReset().mockResolvedValue({ datos: [], paginacion: { pagina: 1, limite: 20, total: 0 } });
    const fixture = TestBed.createComponent(TiendaPage);
    fixture.detectChanges();
    expect(fixture.componentInstance.estado()).toBe('cargando');
    const pagina = fixture.componentInstance;
    await vi.waitFor(() => expect(pagina.estado()).toBe('listo'));
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('No existen resultados.');
    catalogoApi.listarProductos.mockRejectedValueOnce(new CatalogoError(503, 'no_disponible'));
    await pagina.cargar();
    expect(pagina.estado()).toBe('error');
    fixture.detectChanges();
    const reintentar = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button')).find((b) => b.textContent === 'Reintentar');
    catalogoApi.listarProductos.mockResolvedValueOnce({ datos: [productoPublico], paginacion: { pagina: 1, limite: 20, total: 1 } });
    reintentar?.click();
    await vi.waitFor(() => expect(pagina.estado()).toBe('listo'));
    expect(pagina.productos()).toEqual([producto]);
  });

  it('el detalle de producto carga, limita Agregar al carrito a stock_maximo_compra, y 404 muestra Producto no encontrado', async () => {
    catalogoApi.listarProductos.mockReset().mockResolvedValue({ datos: [productoPublico], paginacion: { pagina: 1, limite: 20, total: 1 } });
    const fixture = TestBed.createComponent(TiendaPage);
    fixture.detectChanges();
    const pagina = fixture.componentInstance;
    await vi.waitFor(() => expect(pagina.estado()).toBe('listo'));
    const origen = (fixture.nativeElement as HTMLElement).querySelector('header button') as HTMLButtonElement;
    origen.focus();
    pagina.verDetalleProducto(1);
    await vi.waitFor(() => expect(pagina.cargandoDetalleProducto()).toBe(false));
    expect(pagina.detalleProducto()).toEqual(producto);
    fixture.detectChanges();
    await vi.waitFor(() => expect(document.activeElement?.id).toBe('titulo-detalle-producto'));
    const comprar = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button')).find((b) => b.textContent?.includes('Agregar al carrito')) as HTMLButtonElement;
    expect(comprar.disabled).toBe(false);
    comprar.click();
    comprar.click();
    fixture.detectChanges();
    expect(pagina.cantidadDe(1)).toBe(2);
    expect(comprar.disabled).toBe(true);
    pagina.volverDelDetalle();
    await vi.waitFor(() => expect(document.activeElement).toBe(origen));
    expect(pagina.vista()).toBe('catalogo');
    expect(pagina.productos()).toEqual([producto]);
    catalogoApi.obtenerProducto.mockReset().mockRejectedValueOnce(new CatalogoError(404, 'no_encontrado'));
    pagina.verDetalleProducto(99);
    await vi.waitFor(() => expect(pagina.avisoDetalleProducto()).toBe('Producto no encontrado.'));
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Producto no encontrado.');
    expect((fixture.nativeElement as HTMLElement).textContent).not.toContain('Reintentar');
  });

  it('los eventos refrescan sin esperar 30 s y sin perder la búsqueda ni parpadear', async () => {
    catalogoApi.listarProductos.mockResolvedValue({ datos: [productoPublico], paginacion: { pagina: 1, limite: 20, total: 1 } });
    const fixture = TestBed.createComponent(TiendaPage);
    fixture.detectChanges();
    const pagina = fixture.componentInstance;
    await vi.waitFor(() => expect(pagina.estado()).toBe('listo'));
    pagina.buscarInmediato('ron');
    await vi.waitFor(() => expect(pagina.productos()).toEqual([producto]));
    catalogoApi.listarProductos.mockClear();
    expect(catalogoApi.listarProductos).not.toHaveBeenCalled();
    let resolver!: (valor: { datos: ProductoPublico[]; paginacion: { pagina: number; limite: number; total: number } }) => void;
    catalogoApi.listarProductos.mockReturnValueOnce(new Promise((resolve) => { resolver = resolve; }));
    recibirEvento('catalogo');
    await vi.waitFor(() => expect(catalogoApi.listarProductos).toHaveBeenCalledWith({ q: 'ron', pagina: 1, limite: 20 }));
    expect(pagina.estado()).toBe('listo');
    expect(pagina.productos()).toEqual([producto]);
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('input[aria-label="Buscar productos"]')?.value).toBe('ron');
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('Producto reciente');
    const actualizado = { ...productoPublico, precio: '2.75', disponible: false, stock_maximo_compra: 0, imagen_url: '/productos/nueva.png' };
    resolver({ datos: [actualizado], paginacion: { pagina: 1, limite: 20, total: 1 } });
    await vi.waitFor(() => expect(pagina.productos()[0].precio).toBe(2.75));
    expect(pagina.productos()[0].imagenUrl).toBe('/productos/nueva.png');
    expect(pagina.productos()[0].disponible).toBe(false);
    catalogoApi.listarProductos.mockClear().mockResolvedValue({ datos: [productoPublico], paginacion: { pagina: 1, limite: 20, total: 1 } });
    pagina.vista.set('carrito');
    pagina.ionViewWillEnter();
    expect(catalogoApi.listarProductos).not.toHaveBeenCalled();
    pagina.verCatalogo();
    expect(catalogoApi.listarProductos).toHaveBeenCalledWith({ q: 'ron', pagina: 1, limite: 20 });
    await vi.waitFor(() => expect(pagina.productos()[0].precio).toBe(0.1));
    expect(catalogoApi.listarProductos).toHaveBeenCalledWith({ q: 'ron', pagina: 1, limite: 20 });
  });

  it('el refresco conserva los filtros y ante fallo mantiene los datos y permite actualizar manualmente', async () => {
    const ahora = 1_800_000_000_000;
    vi.spyOn(Date, 'now').mockReturnValue(ahora);
    catalogoApi.listarProductos.mockResolvedValue({ datos: [productoPublico], paginacion: { pagina: 1, limite: 20, total: 1 } });
    const fixture = TestBed.createComponent(TiendaPage);
    fixture.detectChanges();
    const pagina = fixture.componentInstance;
    await vi.waitFor(() => expect(pagina.estado()).toBe('listo'));
    pagina.seleccionarCategoriaPublica('9');
    await vi.waitFor(() => expect(pagina.estado()).toBe('listo'));
    pagina.alternarSoloDisponibles();
    await vi.waitFor(() => expect(pagina.estado()).toBe('listo'));
    pagina.ordenar('precio-asc');
    await vi.waitFor(() => expect(pagina.estado()).toBe('listo'));
    catalogoApi.listarProductos.mockClear().mockRejectedValueOnce(new CatalogoError(503, 'no_disponible'));
    pagina.verDetalleProducto(1);
    pagina.volverDelDetalle();
    await vi.waitFor(() => expect(pagina.avisoCatalogo()).toContain('Se muestran los últimos datos cargados.'));
    expect(pagina.estado()).toBe('listo');
    expect(pagina.productos()).toEqual([producto]);
    expect(catalogoApi.listarProductos).toHaveBeenCalledWith({ categoria: '9', disponible: true, orden: 'precio_asc', pagina: 1, limite: 20 });
    fixture.detectChanges();
    catalogoApi.listarProductos.mockResolvedValueOnce({ datos: [{ ...productoPublico, precio: '3.50' }], paginacion: { pagina: 1, limite: 20, total: 1 } });
    const actualizar = [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')].find((boton) => boton.textContent === 'Actualizar catálogo');
    actualizar?.click();
    await vi.waitFor(() => expect(pagina.productos()[0].precio).toBe(3.5));
    expect(pagina.categoriaId()).toBe('9');
    expect(pagina.soloDisponibles()).toBe(true);
    expect(pagina.orden()).toBe('precio-asc');
  });

  it('los radios de retiro y domicilio tienen nombre accesible y son operables con foco de teclado', async () => {
    const { fixture, pagina } = await abrir();
    pagina.verCarrito();
    fixture.detectChanges();
    const radios = [...(fixture.nativeElement as HTMLElement).querySelectorAll<HTMLInputElement>('input[name="modalidad"]')];
    expect(radios).toHaveLength(2);
    expect(radios.map((radio) => radio.labels?.[0]?.textContent?.trim())).toEqual(['Retiro en el local', 'Entrega a domicilio']);
    expect(radios.every((radio) => radio.type === 'radio' && radio.tabIndex === 0)).toBe(true);
    radios[1].focus();
    expect(document.activeElement).toBe(radios[1]);
    radios[1].click();
    fixture.detectChanges();
    expect(pagina.modalidad()).toBe('domicilio');
    expect(radios[1].checked).toBe(true);
    radios[0].click();
    fixture.detectChanges();
    expect(pagina.modalidad()).toBe('retiro');
  });

  it('E1 confirmado limpia el carrito; un resultado incierto conserva las líneas y la cotización en memoria', async () => {
    const { pagina } = await abrir();
    const local = TestBed.inject(CarritoService);
    local.guardar('1', [{ id_producto: 1, cantidad: 1 }]);
    servicio.registrar.mockRejectedValueOnce(new PedidoError(0, 'sin_conexion'));
    await pagina.registrar();
    expect(pagina.vista()).toBe('incierto');
    expect(local.leer('1').lineas).toEqual([{ id_producto: 1, cantidad: 1 }]);
    expect(pagina.guardada?.fase).toBe('resultado_desconocido');
    servicio.cotizar.mockResolvedValueOnce({ cotizacion: { ...cotizacion, identidad_compra: 'heredada' } });
    await pagina.resolverCompra();
    pagina.continuar('retiro'); pagina.continuar('pago'); pagina.continuar('revision');
    await pagina.registrar();
    expect(pagina.vista()).toBe('exito');
    expect(local.leer('1').lineas).toEqual([]);
    expect(pagina.carrito()).toEqual([]);
  });

  it('cierre de sesión retira del dispositivo solo el carrito del titular', async () => {
    vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    const local = TestBed.inject(CarritoService);
    local.guardar('2', [{ id_producto: 2, cantidad: 1 }]);
    const fixture = TestBed.createComponent(TiendaPage);
    fixture.detectChanges();
    const pagina = fixture.componentInstance;
    await vi.waitFor(() => expect(pagina.comprobandoReciente()).toBe(false));
    pagina.cambiar(producto, 1);
    await pagina.cerrarSesion();
    expect(sesion.cerrar).toHaveBeenCalledOnce();
    expect(local.leer('1').lineas).toEqual([]);
    expect(local.leer('2').lineas).toEqual([{ id_producto: 2, cantidad: 1 }]);
  });

  it('cotiza y presenta retiro/efectivo sin mostrar precio inventado ni confirmación ficticia', async () => {
    const { fixture, pagina } = await abrir();
    expect(servicio.cotizar).toHaveBeenCalledWith([{ id_producto: '1', cantidad: 1 }], undefined);
    expect(pagina.vista()).toBe('revision');
    expect(fixture.nativeElement.textContent).toContain('USD 12.50');
    expect(fixture.nativeElement.textContent).toContain('Retiro en el local');
  });

  it('domicilio exige dirección ubicada y utiliza los importes E17 en revisión y E1', async () => {
    const { fixture, pagina } = await abrir();
    pagina.vista.set('carrito');
    await pagina.seleccionarModalidad('domicilio');
    pagina.cotizacion.set(null);
    await pagina.cotizar();
    expect(pagina.avisoDirecciones()).toContain('Seleccione');
    pagina.direccionElegida.set('4');
    const cotizada = { ...cotizacion, modalidad_entrega: 'domicilio' as const, id_direccion: '4', costo_entrega: '3.15', total_cotizado: '15.65' };
    servicio.cotizar.mockResolvedValueOnce({ cotizacion: cotizada });
    await pagina.cotizar();
    expect(servicio.cotizar).toHaveBeenLastCalledWith([{ id_producto: '1', cantidad: 1 }], cotizacion.token, { modalidad_entrega: 'domicilio', id_direccion: '4' });
    pagina.modalidad.set('retiro');
    servicio.cotizar.mockResolvedValueOnce({ cotizacion: { ...cotizada, identidad_compra: 'heredada' } });
    await pagina.cotizar(true);
    expect(pagina.modalidad()).toBe('domicilio');
    expect(pagina.direccionElegida()).toBe('4');
    pagina.continuar('domicilio'); pagina.continuar('pago'); pagina.continuar('revision');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('USD 3.15');
    expect(fixture.nativeElement.textContent).toContain('USD 15.65');
    await pagina.registrar();
    expect(servicio.registrar).toHaveBeenCalledWith({ ...cotizada, identidad_compra: 'heredada' }, '');
  });

  const direccionNueva = { id_direccion: '9', direccion: 'Calle Nueva', referencia: null, latitud: '-0.93440000', longitud: '-80.21280000', principal: false };

  it('domicilio: crea una dirección con ubicación dentro del carrito, la selecciona y conserva el carrito sin salir a Mi cuenta', async () => {
    const { fixture, pagina } = await abrir();
    const navegar = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    pagina.vista.set('carrito');
    await pagina.seleccionarModalidad('domicilio');
    fixture.detectChanges();
    const raiz = fixture.nativeElement as HTMLElement;
    expect(raiz.querySelector('app-direccion-rapida')).toBeNull();
    (Array.from(raiz.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Agregar una dirección aquí') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(pagina.creandoDireccion()).toBe(true);
    const hijo = fixture.debugElement.query(By.directive(DireccionRapidaComponent)).componentInstance as DireccionRapidaComponent;
    expect(raiz.querySelector('#direccion-rapida-texto')).not.toBeNull();
    direccionesApi.guardar.mockResolvedValue(direccionNueva);
    direccionesApi.listar.mockResolvedValue([direccion, direccionNueva]);
    hijo.direccion.set('Calle Nueva');
    hijo.cambiarCoordenada('latitud', '-0.93440000');
    hijo.cambiarCoordenada('longitud', '-80.21280000');
    await hijo.guardar();
    await vi.waitFor(() => expect(pagina.direccionElegida()).toBe('9'));
    fixture.detectChanges();
    expect(direccionesApi.guardar).toHaveBeenCalledWith(expect.objectContaining({ direccion: 'Calle Nueva', latitud: '-0.93440000', longitud: '-80.21280000', principal: false }));
    expect(pagina.creandoDireccion()).toBe(false);
    expect(pagina.direcciones().map((d) => d.id_direccion)).toEqual(['4', '9']);
    expect(pagina.avisoDirecciones()).toBe('Dirección guardada y seleccionada para la entrega.');
    expect(raiz.querySelector('app-direccion-rapida')).toBeNull();
    expect(pagina.vista()).toBe('carrito');
    expect(pagina.carrito()).toHaveLength(1);
    expect(navegar).not.toHaveBeenCalled();
    const cotizada = { ...cotizacion, modalidad_entrega: 'domicilio' as const, id_direccion: '9', costo_entrega: '3.15', total_cotizado: '15.65' };
    servicio.cotizar.mockResolvedValueOnce({ cotizacion: cotizada });
    await pagina.cotizar();
    expect(servicio.cotizar).toHaveBeenLastCalledWith([{ id_producto: '1', cantidad: 1 }], cotizacion.token, { modalidad_entrega: 'domicilio', id_direccion: '9' });
  });

  it('domicilio: si no se puede recargar la lista tras crear la dirección, la añade localmente y no la selecciona sin ubicación', async () => {
    const { pagina } = await abrir();
    pagina.vista.set('carrito');
    await pagina.seleccionarModalidad('domicilio');
    direccionesApi.listar.mockRejectedValue(new Error('red'));
    await pagina.direccionCreada(direccionNueva);
    expect(pagina.direcciones().map((d) => d.id_direccion)).toEqual(['9']);
    expect(pagina.direccionElegida()).toBe('9');
    await pagina.direccionCreada({ ...direccionNueva, id_direccion: '10', latitud: null, longitud: null });
    expect(pagina.direccionElegida()).toBe('');
    expect(pagina.direcciones().map((d) => d.id_direccion)).toEqual(['10']);
  });

  it('domicilio: con cinco direcciones no ofrece crear otra desde el carrito y cancelar no guarda nada', async () => {
    const cinco = Array.from({ length: 5 }, (_, i) => ({ ...direccion, id_direccion: String(i + 1), principal: i === 0 }));
    direccionesApi.listar.mockResolvedValue(cinco);
    const { fixture, pagina } = await abrir();
    pagina.vista.set('carrito');
    await pagina.seleccionarModalidad('domicilio');
    fixture.detectChanges();
    const raiz = fixture.nativeElement as HTMLElement;
    const boton = Array.from(raiz.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Agregar una dirección aquí') as HTMLButtonElement;
    expect(boton.disabled).toBe(true);
    expect(raiz.textContent).toContain('Tiene 5 de 5 direcciones');
    pagina.abrirDireccionRapida();
    expect(pagina.creandoDireccion()).toBe(true);
    fixture.detectChanges();
    expect(raiz.textContent).toContain('Alcanzó el límite de 5 direcciones');
    pagina.creandoDireccion.set(false);
    expect(direccionesApi.guardar).not.toHaveBeenCalled();
  });

  it('domicilio: la sesión vencida al crear la dirección lleva al acceso y cambiar de modalidad cierra el formulario', async () => {
    const { pagina } = await abrir();
    pagina.vista.set('carrito');
    await pagina.seleccionarModalidad('domicilio');
    pagina.abrirDireccionRapida();
    await pagina.seleccionarModalidad('retiro');
    expect(pagina.creandoDireccion()).toBe(false);
    await pagina.seleccionarModalidad('domicilio');
    pagina.abrirDireccionRapida();
    pagina.direccionRapidaSesionVencida();
    expect(pagina.creandoDireccion()).toBe(false);
    expect(pagina.accionError()).toBe('acceso');
    expect(pagina.vista()).toBe('error');
  });

  it('422 cobertura orienta al retiro sin simular pedido; 409 horario tras E1 es definitivo', async () => {
    const { pagina } = await abrir();
    pagina.vista.set('carrito');
    await pagina.seleccionarModalidad('domicilio');
    pagina.direccionElegida.set('4');
    servicio.cotizar.mockRejectedValueOnce(new PedidoError(422, 'fuera_de_cobertura'));
    await pagina.cotizar();
    expect(pagina.avisoCompra()).toContain('Elija retiro');
    expect(pagina.pedido()).toBeNull();
    pagina.elegirRetiro();
    expect(pagina.modalidad()).toBe('retiro');
    servicio.cotizar.mockResolvedValueOnce({ cotizacion: { ...cotizacion, modalidad_entrega: 'domicilio', id_direccion: '4' } });
    await pagina.seleccionarModalidad('domicilio');
    pagina.direccionElegida.set('4');
    await pagina.cotizar();
    pagina.continuar('domicilio'); pagina.continuar('pago'); pagina.continuar('revision');
    servicio.registrar.mockRejectedValueOnce(new PedidoError(409, 'horario_no_configurado'));
    await pagina.registrar();
    expect(pagina.avisoCompra()).toContain('Domicilio no está disponible');
    const anterior = servicio.cotizar.mock.calls.length;
    pagina.elegirRetiro();
    await pagina.cotizar();
    expect(servicio.cotizar.mock.calls.length).toBe(anterior + 1);
    expect(pagina.guardada?.fase).toBe('sin_enviar');
  });

  it('bloquea doble envío, registra 201 pendiente y 200 idempotente sin declararlo confirmado', async () => {
    const { fixture, pagina } = await abrir();
    let liberar!: (valor: unknown) => void;
    servicio.registrar.mockImplementationOnce(() => new Promise((resolver) => { liberar = resolver; }));
    const envio = pagina.registrar();
    await pagina.registrar();
    expect(servicio.registrar).toHaveBeenCalledTimes(1);
    expect(pagina.vista()).toBe('enviando');
    liberar({ pedido, idempotente: false });
    await envio;
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('pendiente de confirmación');
    expect(TestBed.inject(EstadoCompra).leer('1')?.fase).toBe('enviado');
    expect(localStorage.length + sessionStorage.length).toBe(0);
    await pagina.nuevaCompra();
    const segunda = await abrir();
    servicio.registrar.mockResolvedValue({ pedido, idempotente: true });
    await segunda.pagina.registrar();
    segunda.fixture.detectChanges();
    expect(segunda.fixture.nativeElement.textContent).toContain('Pedido ya registrado');
  });

  it('tras desconexión mantiene resultado desconocido y al reabrir exige consulta E17 antes de otra compra', async () => {
    const { pagina } = await abrir();
    servicio.registrar.mockRejectedValueOnce(new PedidoError(0, 'sin_conexion'));
    await pagina.registrar();
    expect(pagina.vista()).toBe('incierto');
    expect(pagina.guardada?.fase).toBe('resultado_desconocido');
    const nueva = TestBed.createComponent(TiendaPage).componentInstance;
    nueva.ngOnInit();
    expect(nueva.vista()).toBe('incierto');
    await nueva.cotizar();
    expect(servicio.cotizar).toHaveBeenCalledTimes(1);
    servicio.cotizar.mockResolvedValueOnce({ pedido_existente: pedido });
    await nueva.resolverCompra();
    expect(servicio.listar).toHaveBeenCalledTimes(2);
    expect(servicio.detalle).toHaveBeenCalledWith('1');
    expect(servicio.cotizar).toHaveBeenCalledWith([{ id_producto: '1', cantidad: 1 }], cotizacion.token);
    expect(nueva.vista()).toBe('exito');
    nueva.ngOnDestroy();
  });

  it('422 edad_no_verificada muestra el mensaje presencial específico, conserva carrito y compra y no ofrece omitir el control; 409 horario no crea pedido', async () => {
    const { fixture, pagina } = await abrir();
    servicio.registrar.mockRejectedValueOnce(new PedidoError(422, 'edad_no_verificada'));
    await pagina.registrar();
    fixture.detectChanges();
    expect(pagina.avisoCompra()).toBe('Para comprar, su mayoría de edad debe ser verificada de forma presencial por personal autorizado de la licorería. Aún no consta esa verificación en su cuenta.');
    expect(pagina.vista()).toBe('error');
    expect(pagina.carrito()).toHaveLength(1);
    expect(pagina.cotizacion()).not.toBeNull();
    expect(pagina.guardada?.fase).toBe('sin_enviar');
    expect(pagina.pedido()).toBeNull();
    const texto = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(texto).toContain('Su carrito y su compra se conservan.');
    expect(texto).not.toMatch(/omitir|saltar|simular|documento|fecha de nacimiento|Bloqueo informativo/i);
    pagina.accion();
    await pagina.cotizar();
    pagina.continuar('retiro');
    pagina.continuar('pago');
    pagina.continuar('revision');
    servicio.registrar.mockRejectedValueOnce(new PedidoError(409, 'fuera_de_horario'));
    await pagina.registrar();
    expect(pagina.avisoCompra()).toContain('fuera de horario');
    expect(pagina.pedido()).toBeNull();
  });

  it('rechazo definitivo de edad o stock no deja compra incierta y cierra sesión sin consultar E17 ni advertir', async () => {
    for (const codigo of ['edad_no_verificada', 'stock_insuficiente']) {
      const { pagina } = await abrir();
      servicio.registrar.mockRejectedValueOnce(new PedidoError(422, codigo));
      await pagina.registrar();
      expect(pagina.guardada?.fase).toBe('sin_enviar');
      expect(TestBed.inject(EstadoCompra).leer('1')?.fase).toBe('sin_enviar');
      const consultas = servicio.cotizar.mock.calls.length;
      const listados = servicio.listar.mock.calls.length;
      vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
      await pagina.cerrarSesion();
      expect(pagina.confirmarCierre()).toBe(false);
      expect(servicio.cotizar).toHaveBeenCalledTimes(consultas);
      expect(servicio.listar).toHaveBeenCalledTimes(listados);
      expect(TestBed.inject(EstadoCompra).leer('1')).toBeNull();
      expect(sesion.cerrar).toHaveBeenCalledOnce();
      sesion.cerrar.mockClear();
    }
  });

  it('422 edad_no_verificada muestra solo los datos de contacto que entrega el servidor y no menciona los nulos', async () => {
    servicio.contactoNegocio.mockResolvedValue({ direccion: 'Calle Ficticia 1', telefono: null });
    const { fixture, pagina } = await abrir();
    servicio.registrar.mockRejectedValueOnce(new PedidoError(422, 'edad_no_verificada'));
    await pagina.registrar();
    await vi.waitFor(() => expect(pagina.contactoEdad()).not.toBeNull());
    fixture.detectChanges();
    const texto = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(servicio.contactoNegocio).toHaveBeenCalledOnce();
    expect(texto).toContain('Dirección: Calle Ficticia 1');
    expect(texto).not.toContain('Teléfono:');
    expect(texto).not.toContain('Horario');
  });

  it('422 edad_no_verificada sin datos de contacto del servidor no los menciona ni inventa canales', async () => {
    const { fixture, pagina } = await abrir();
    servicio.registrar.mockRejectedValueOnce(new PedidoError(422, 'edad_no_verificada'));
    await pagina.registrar();
    await vi.waitFor(() => expect(servicio.contactoNegocio).toHaveBeenCalledOnce());
    fixture.detectChanges();
    expect(pagina.contactoEdad()).toBeNull();
    const texto = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(texto).not.toContain('Datos de contacto');
    expect(texto).not.toContain('Dirección:');
    expect(texto).not.toContain('Teléfono:');
  });

  it('otro error de compra no usa el mensaje de edad ni consulta el contacto', async () => {
    const { fixture, pagina } = await abrir();
    servicio.registrar.mockRejectedValueOnce(new PedidoError(409, 'fuera_de_horario'));
    await pagina.registrar();
    fixture.detectChanges();
    expect(pagina.avisoCompra()).toContain('fuera de horario');
    expect(pagina.errorEdadNoVerificada()).toBe(false);
    expect(servicio.contactoNegocio).not.toHaveBeenCalled();
    expect((fixture.nativeElement as HTMLElement).textContent).not.toContain('verificada de forma presencial');
  });

  it('401 caducada lleva al acceso y 429 impide continuar hasta reintento manual', async () => {
    const { pagina } = await abrir();
    pagina.observaciones.set('Privado tras vencimiento');
    servicio.registrar.mockRejectedValueOnce(new PedidoError(401, 'sesion_no_valida'));
    await pagina.registrar();
    expect(pagina.accionError()).toBe('acceso');
    expect(pagina.avisoCompra()).toContain('sesión venció');
    expect(TestBed.inject(EstadoCompra).leer('1')).toBeNull();
    const { pagina: segunda } = await abrir();
    servicio.registrar.mockRejectedValueOnce(new PedidoError(429, 'demasiados_intentos', undefined, 10));
    await segunda.registrar();
    expect(segunda.avisoCompra()).toContain('Demasiados intentos');
    expect(segunda.guardada?.fase).toBe('sin_enviar');
    expect(segunda.pedido()).toBeNull();
  });

  it('DP-31: un 503 no habilita otra identidad mientras otra solicitud confirma después', async () => {
    const { pagina } = await abrir();
    servicio.registrar.mockRejectedValueOnce(new PedidoError(503, 'no_disponible'));
    await pagina.registrar();
    expect(pagina.guardada?.fase).toBe('resultado_desconocido');
    pagina.carrito.set([{ producto: { id: 1, nombre: 'Producto ficticio', marca: null, descripcion: null, categoria: 'Prueba', idCategoria: '9', presentacion: 'Unidad', precio: 12.5, disponible: true, stock: 2, imagenUrl: null }, cantidad: 2 }]);
    await pagina.cotizar();
    expect(servicio.cotizar).toHaveBeenCalledTimes(1);
    expect(pagina.vista()).toBe('incierto');
    expect(pagina.guardada?.id_pedido).toBeUndefined();
    expect(pagina.procesando()).toBe(false);
    // La otra solicitud termina COMMIT después de nuestro 503: E17 con la identidad previa la encuentra.
    servicio.cotizar.mockResolvedValueOnce({ pedido_existente: pedido });
    await pagina.resolverCompra();
    expect(servicio.listar).toHaveBeenCalledTimes(2);
    expect(servicio.cotizar).toHaveBeenCalledTimes(2);
    expect(servicio.cotizar).toHaveBeenLastCalledWith([{ id_producto: '1', cantidad: 1 }], cotizacion.token);
    expect(pagina.vista()).toBe('exito');
    expect(servicio.registrar).toHaveBeenCalledTimes(1);
  });

  it('DP-31: tras 503, si E17 no encuentra el COMMIT, solo permite reenviar la identidad heredada', async () => {
    const { pagina } = await abrir();
    servicio.registrar.mockRejectedValueOnce(new PedidoError(503, 'no_disponible'));
    await pagina.registrar();
    const heredada = { ...cotizacion, token: 'nueva.firma', identidad_compra: 'heredada' };
    servicio.cotizar.mockResolvedValueOnce({ cotizacion: heredada });
    await pagina.resolverCompra();
    expect(pagina.guardada?.fase).toBe('resultado_desconocido');
    pagina.continuar('retiro'); pagina.continuar('pago'); pagina.continuar('revision');
    await pagina.registrar();
    expect(servicio.registrar).toHaveBeenLastCalledWith(heredada, '');
    expect(servicio.cotizar).toHaveBeenLastCalledWith([{ id_producto: '1', cantidad: 1 }], cotizacion.token);
  });

  it('cierre voluntario incierto exige confirmar y borra memoria y claves heredadas', async () => {
    const { pagina } = await abrir();
    pagina.observaciones.set('Privado');
    servicio.registrar.mockRejectedValueOnce(new PedidoError(0, 'sin_conexion'));
    await pagina.registrar();
    vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    await pagina.cerrarSesion();
    expect(servicio.listar).toHaveBeenCalledTimes(2);
    expect(servicio.cotizar).toHaveBeenCalledWith([{ id_producto: '1', cantidad: 1 }], cotizacion.token);
    expect(pagina.confirmarCierre()).toBe(true);
    expect(pagina.avisoCompra()).toContain('resultado incierto');
    expect(TestBed.inject(EstadoCompra).leer('1')?.cotizacion?.token).toBe(cotizacion.token);
    expect(sesion.cerrar).not.toHaveBeenCalled();
    await pagina.cerrarSesion(); // El botón general NO confirma el cierre.
    expect(sesion.cerrar).not.toHaveBeenCalled();
    pagina.continuarSinCerrar();
    expect(pagina.confirmarCierre()).toBe(false);
    await pagina.cerrarSesion();
    expect(pagina.confirmarCierre()).toBe(true);
    localStorage.setItem('currinchero:compra:1', cotizacion.token);
    sessionStorage.setItem('currinchero:compra:2', 'observaciones privadas');
    await pagina.cerrarSesion(true);
    expect(sesion.cerrar).toHaveBeenCalledOnce();
    expect(TestBed.inject(EstadoCompra).leer('1')).toBeNull();
    expect(pagina.observaciones()).toBe('');
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });

  it('al abrir el alertdialog enfoca la acción segura, atrapa Tab y devuelve el foco al cancelar', async () => {
    const { fixture, pagina } = await abrir();
    servicio.registrar.mockRejectedValueOnce(new PedidoError(0, 'sin_conexion'));
    await pagina.registrar();
    fixture.detectChanges();
    const origen = (fixture.nativeElement as HTMLElement).querySelector('header button:last-of-type') as HTMLButtonElement;
    origen.focus();
    expect(document.activeElement).toBe(origen);
    await pagina.cerrarSesion();
    fixture.detectChanges();
    const dialogo = (fixture.nativeElement as HTMLElement).querySelector('[role="alertdialog"]') as HTMLElement;
    expect(dialogo.getAttribute('aria-modal')).toBe('true');
    expect(dialogo.getAttribute('aria-labelledby')).toBe('titulo-cierre-incierto');
    expect(dialogo.getAttribute('aria-describedby')).toBe('descripcion-cierre-incierto');
    const [cancelar, confirmar] = [...dialogo.querySelectorAll('button')] as HTMLButtonElement[];
    await vi.waitFor(() => expect(document.activeElement).toBe(cancelar));
    cancelar.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(confirmar);
    confirmar.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(cancelar);
    cancelar.click();
    fixture.detectChanges();
    await vi.waitFor(() => expect(document.activeElement).toBe(origen));
    expect(pagina.confirmarCierre()).toBe(false);
    expect(sesion.cerrar).not.toHaveBeenCalled();
  });

  it('Escape cancela el cierre incierto y devuelve foco al botón original sin borrar seguimiento', async () => {
    const { fixture, pagina } = await abrir();
    servicio.registrar.mockRejectedValueOnce(new PedidoError(0, 'sin_conexion'));
    await pagina.registrar();
    fixture.detectChanges();
    const origen = (fixture.nativeElement as HTMLElement).querySelector('header button:last-of-type') as HTMLButtonElement;
    origen.focus();
    await pagina.cerrarSesion();
    fixture.detectChanges();
    const cancelar = (fixture.nativeElement as HTMLElement).querySelector('[role="alertdialog"] button') as HTMLButtonElement;
    await vi.waitFor(() => expect(document.activeElement).toBe(cancelar));
    cancelar.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    fixture.detectChanges();
    await vi.waitFor(() => expect(document.activeElement).toBe(origen));
    expect(pagina.confirmarCierre()).toBe(false);
    expect(TestBed.inject(EstadoCompra).leer('1')?.fase).toBe('resultado_desconocido');
    expect(sesion.cerrar).not.toHaveBeenCalled();
  });

  it('cierre voluntario resuelto por E2/E17/E3 no pide confirmación ni conserva token', async () => {
    const { pagina } = await abrir();
    servicio.registrar.mockRejectedValueOnce(new PedidoError(0, 'sin_conexion'));
    await pagina.registrar();
    servicio.cotizar.mockResolvedValueOnce({ pedido_existente: pedido });
    vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    await pagina.cerrarSesion();
    expect(servicio.listar).toHaveBeenCalledTimes(2);
    expect(servicio.detalle).toHaveBeenCalledWith('1');
    expect(pagina.confirmarCierre()).toBe(false);
    expect(sesion.cerrar).toHaveBeenCalledOnce();
    expect(TestBed.inject(EstadoCompra).leer('1')).toBeNull();
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });

  it('cierre de compra enviada verifica E3 antes de descartar el estado', async () => {
    const { pagina } = await abrir();
    await pagina.registrar();
    vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    await pagina.cerrarSesion();
    expect(servicio.detalle).toHaveBeenCalledTimes(2);
    expect(sesion.cerrar).toHaveBeenCalledOnce();
    expect(TestBed.inject(EstadoCompra).leer('1')).toBeNull();
  });

  it('sin estado tras recarga E2 avisa pedido pendiente reciente; no bloquea otra cotización', async () => {
    const fecha = '2026-12-18T10:00:00.000Z';
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse(fecha) + 2 * 60 * 1000);
    servicio.listar.mockResolvedValue({ datos: [{ ...pedido, fecha_pedido: fecha }], paginacion: { pagina: 1, limite: 20, total: 1 } });
    const { fixture, pagina } = await abrir();
    fixture.detectChanges();
    expect(pagina.pedidoReciente()?.codigo).toBe('PED-PRUEBA');
    expect(fixture.nativeElement.textContent).toContain('pedido propio pendiente reciente');
    expect(servicio.cotizar).toHaveBeenCalledTimes(1);
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });

  it('401 definitivo elimina la compra; cambiar titular no restaura el token', async () => {
    const { pagina } = await abrir();
    servicio.registrar.mockRejectedValueOnce(new PedidoError(401, 'sesion_no_valida'));
    await pagina.registrar();
    const estado = TestBed.inject(EstadoCompra);
    expect(estado.leer('1')).toBeNull();
    const nueva = TestBed.createComponent(TiendaPage).componentInstance;
    nueva.ngOnInit();
    expect(nueva.guardada).toBeNull();
    nueva.ngOnDestroy();
    estado.vincular('2'); // Equivale a perfil Usuario verificado por SesionService.
    expect(estado.leer('2')).toBeNull();
    expect(estado.leer('1')).toBeNull();
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });

  it('respuesta E1 de sesión anterior no guarda cotización antigua en la compra de otro titular', async () => {
    const { pagina } = await abrir();
    let fallar!: (error: PedidoError) => void;
    servicio.registrar.mockImplementationOnce(() => new Promise((_resolve, reject) => { fallar = reject; }));
    const envio = pagina.registrar();
    const estado = TestBed.inject(EstadoCompra);
    estado.vincular('2');
    estado.guardar('2', { fase: 'sin_enviar', token: 'compra-nueva.firma' });
    sesion.sujeto = '2';
    fallar(new PedidoError(0, 'sesion_reemplazada'));
    await envio;
    expect(estado.leer('2')).toEqual({ fase: 'sin_enviar', token: 'compra-nueva.firma' });
    expect(pagina.pedido()).toBeNull();
    expect(pagina.guardada).toBeNull();
    expect(pagina.vista()).toBe('catalogo');
  });

  it('401 E17 elimina la cotización sin enviar y sus observaciones antes de ofrecer acceso', async () => {
    const { pagina } = await abrir();
    pagina.observaciones.set('Dato privado');
    servicio.cotizar.mockRejectedValueOnce(new PedidoError(401, 'sesion_no_valida'));
    await pagina.cotizar(true);
    expect(localStorage.getItem('currinchero:compra:1')).toBeNull();
    expect(pagina.observaciones()).toBe('');
    expect(pagina.accionError()).toBe('acceso');
  });

  it('401 E17 tras E1 incierto conserva solo fase y token, sin observaciones', async () => {
    const { pagina } = await abrir();
    pagina.observaciones.set('Dato privado');
    servicio.registrar.mockRejectedValueOnce(new PedidoError(503, 'no_disponible'));
    await pagina.registrar();
    servicio.cotizar.mockRejectedValueOnce(new PedidoError(401, 'sesion_no_valida'));
    await pagina.resolverCompra();
    expect(TestBed.inject(EstadoCompra).leer('1')).toEqual({ fase: 'resultado_desconocido', token: cotizacion.token });
    expect(pagina.accionError()).toBe('acceso');
  });

  it('401 E2 reduce compra incierta antes de navegar; no consulta E17', async () => {
    const { pagina } = await abrir();
    pagina.observaciones.set('Dato privado');
    servicio.registrar.mockRejectedValueOnce(new PedidoError(0, 'sin_conexion'));
    await pagina.registrar();
    servicio.listar.mockRejectedValueOnce(new PedidoError(401, 'sesion_no_valida'));
    await pagina.resolverCompra();
    expect(TestBed.inject(EstadoCompra).leer('1')).toEqual({ fase: 'resultado_desconocido', token: cotizacion.token });
    expect(pagina.accionError()).toBe('acceso');
    expect(servicio.cotizar).toHaveBeenCalledTimes(1);
  });

  it('401 E3 al resolver compra incierta reduce token; nunca muestra pedido ajeno', async () => {
    const { pagina } = await abrir();
    pagina.observaciones.set('Dato privado');
    servicio.registrar.mockRejectedValueOnce(new PedidoError(0, 'sin_conexion'));
    await pagina.registrar();
    servicio.cotizar.mockResolvedValueOnce({ pedido_existente: pedido });
    servicio.detalle.mockRejectedValueOnce(new PedidoError(401, 'sesion_no_valida'));
    await pagina.resolverCompra();
    expect(TestBed.inject(EstadoCompra).leer('1')).toEqual({ fase: 'resultado_desconocido', token: cotizacion.token });
    expect(pagina.pedido()).toBeNull();
    expect(pagina.accionError()).toBe('acceso');
  });

  it('401 E3 tras E1 confirmado elimina resultado resuelto y obliga a reautenticar', async () => {
    const { pagina } = await abrir();
    servicio.detalle.mockRejectedValueOnce(new PedidoError(401, 'sesion_no_valida'));
    await pagina.registrar();
    expect(localStorage.getItem('currinchero:compra:1')).toBeNull();
    expect(pagina.pedido()).toBeNull();
    expect(pagina.accionError()).toBe('acceso');
  });
});
