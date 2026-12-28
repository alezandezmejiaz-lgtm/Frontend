import { Component, ElementRef, Injector, OnDestroy, OnInit, afterNextRender, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { IonContent } from '@ionic/angular';
import { SesionService } from '../acceso/sesion.service';
import { EstadoCompra, type CompraGuardada } from './compra-estado';
import { PedidosService, PedidoError, type ContactoNegocio, type InformacionNegocio, type Cotizacion, type DatosBancarios, type Pedido, type PedidoDetalle, type EstadoPedido, type ResultadoCotizacion } from './pedidos.service';
import { imagenBackendUrl } from './api-base';
import { DireccionError, DireccionesService, LIMITE_DIRECCIONES, type Direccion } from '../cuenta/direcciones.service';
import { DireccionRapidaComponent } from '../cuenta/direccion-rapida.component';
import { CarritoService } from './carrito.service';
import { NotificacionesService, NotificacionError, type Notificacion } from './notificaciones.service';
import { PushBeamsService } from './push-beams.service';
import { CatalogoPublicoService, CatalogoError, type Categoria, type ProductoPublico } from './catalogo-publico.service';
import { EventosCatalogoService, type AvisoCatalogo } from './eventos-catalogo.service';
import { SoporteService, SoporteError, type SolicitudSoporte, type DetalleSolicitud, type EstadoSoporte } from './soporte.service';
import { ComprobanteCompresionService, type ModoPreparacion, type ResultadoPreparacion } from './comprobante-compresion.service';
import { AsistentesService, AsistenteError, ASISTENTES_IDS, LIMITE_MENSAJE_ASISTENTE, MAXIMO_BYTES_AUDIO, MAXIMO_DURACION_VOZ_MS, grabacionVozDisponible, mensajeAsistenteValido, tipoGrabacionSoportado, type AsistenteId } from './asistentes.service';
import { VozTiempoRealService } from './voz-tiempo-real.service';

export const MENSAJE_EDAD_NO_VERIFICADA = 'Para comprar, su mayoría de edad debe ser verificada de forma presencial por personal autorizado de la licorería. Aún no consta esa verificación en su cuenta.';

const preguntasAyuda = [
  { pregunta: '¿Cuál es el horario de atención?', respuesta: 'Consulte los horarios publicados en Contacto y ubicación. Los domingos el negocio está cerrado.' },
  { pregunta: '¿Qué formas de pago se aceptan?', respuesta: 'Efectivo o banca móvil por transferencia. No se aceptan abonos.' },
  { pregunta: '¿La carga del comprobante confirma mi pago?', respuesta: 'No. El comprobante de transferencia está sujeto a verificación administrativa; cargarlo no confirma el pago.' },
  { pregunta: '¿Dónde se hacen entregas a domicilio?', respuesta: 'Solo dentro del cantón Junín. La entrega a domicilio tiene un costo fijo de USD 5.00; el Backend valida la cobertura.' },
  { pregunta: '¿Puedo retirar mi pedido en el local?', respuesta: 'Sí, puede elegir retiro en el establecimiento al confirmar su pedido.' },
  { pregunta: '¿Se verifica la mayoría de edad al recibir?', respuesta: 'La venta es solo para mayores de 18 años. Se comprueba el documento y la identidad del receptor presencialmente y al entregar; sin verificación no se entrega.' },
  { pregunta: '¿Cómo cancelo o sigo un pedido?', respuesta: 'Consulte el estado de sus pedidos en Seguimiento. Si la opción de cancelación está disponible para el pedido, solicítela allí; el Backend confirma si procede.' },
  { pregunta: '¿Cómo contacto al negocio?', respuesta: 'Consulte el teléfono y la dirección en Contacto y ubicación, o envíe una solicitud de soporte en esta vista. WhatsApp solo se ofrece si hay un número configurado.' },
  { pregunta: '¿Qué hacen los asistentes de IA con mis consultas?', respuesta: 'Los asistentes ayudan con catálogo, pedidos propios y soporte mediante el Backend. Hay texto y, cuando están disponibles y se concede permiso, voz grabada y voz en tiempo real; no se guardan grabaciones ni conversaciones. Sus respuestas no sustituyen estas políticas.' },
];

const normalizarAyuda = (texto: string): string => texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

interface Producto {
  id: number;
  nombre: string;
  marca: string | null;
  descripcion: string | null;
  categoria: string;
  idCategoria: string;
  presentacion: string | null;
  precio: number;
  disponible: boolean;
  stock: number;
  imagenUrl: string | null;
}

@Component({
  selector: 'app-tienda',
  templateUrl: 'tienda.page.html',
  styleUrls: ['tienda.page.scss'],
  imports: [IonContent, DireccionRapidaComponent],
})
export class TiendaPage implements OnInit, OnDestroy {
  private readonly sesion = inject(SesionService);
  private readonly router = inject(Router);
  private readonly pedidos = inject(PedidosService);
  private readonly direccionesApi = inject(DireccionesService);
  private readonly compra = inject(EstadoCompra);
  private readonly carritoLocal = inject(CarritoService);
  private readonly notificacionesApi = inject(NotificacionesService);
  private readonly catalogoPublico = inject(CatalogoPublicoService);
  private readonly eventosCatalogo = inject(EventosCatalogoService);
  private readonly push = inject(PushBeamsService);
  readonly estadoPush = this.push.estado;
  private readonly soporteApi = inject(SoporteService);
  private readonly asistentesApi = inject(AsistentesService);
  readonly conversacionVoz = inject(VozTiempoRealService);
  private readonly compresion = inject(ComprobanteCompresionService);
  private readonly injector = inject(Injector);
  private readonly botonCancelarCierre = viewChild<ElementRef<HTMLButtonElement>>('botonCancelarCierre');
  private readonly botonConfirmarCierre = viewChild<ElementRef<HTMLButtonElement>>('botonConfirmarCierre');
  private readonly botonCerrarSesion = viewChild<ElementRef<HTMLButtonElement>>('botonCerrarSesion');
  private readonly botonConfirmarCancelacion = viewChild<ElementRef<HTMLButtonElement>>('botonConfirmarCancelacion');
  private readonly botonSolicitarCancelacion = viewChild<ElementRef<HTMLButtonElement>>('botonSolicitarCancelacion');
  private readonly inputComprobante = viewChild<ElementRef<HTMLInputElement>>('inputComprobante');
  private readonly botonCerrarAmpliado = viewChild<ElementRef<HTMLButtonElement>>('botonCerrarAmpliado');
  private readonly tituloDetalleProducto = viewChild<ElementRef<HTMLHeadingElement>>('tituloDetalleProducto');
  private origenCierre: HTMLElement | null = null;
  readonly estado = signal<'cargando' | 'listo' | 'error'>('cargando');
  readonly mensaje = signal('');
  readonly productos = signal<Producto[]>([]);
  readonly destacados = signal<Producto[]>([]);
  readonly categoriasPublicas = signal<Categoria[]>([]);
  readonly categoriaId = signal<string | null>(null);
  readonly cargandoCategorias = signal(false);
  readonly avisoCategorias = signal('');
  readonly avisoCatalogo = signal('');
  readonly busquedaCatalogo = signal('');
  readonly paginaCatalogo = signal(1);
  readonly totalCatalogo = signal(0);
  readonly detalleProducto = signal<Producto | null>(null);
  readonly cargandoDetalleProducto = signal(false);
  readonly avisoDetalleProducto = signal('');
  readonly vista = signal<'catalogo' | 'detalle' | 'carrito' | 'seguimiento' | 'notificaciones' | 'ayuda' | 'asistentes' | 'resumen' | 'retiro' | 'domicilio' | 'pago' | 'revision' | 'enviando' | 'exito' | 'error' | 'incierto'>('catalogo');
  readonly cotizacion = signal<Cotizacion | null>(null);
  readonly pedido = signal<Pedido | null>(null);
  readonly idempotente = signal(false);
  readonly procesando = signal(false);
  readonly segundos = signal(0);
  readonly avisoCompra = signal('');
  readonly contactoEdad = signal<ContactoNegocio | null>(null);
  readonly errorEdadNoVerificada = computed(() => this.vista() === 'error' && this.avisoCompra() === MENSAJE_EDAD_NO_VERIFICADA);
  readonly accionError = signal<'carrito' | 'recotizar' | 'consultar' | 'acceso' | 'revision'>('carrito');
  readonly observaciones = signal('');
  readonly modalidad = signal<'retiro' | 'domicilio'>('retiro');
  readonly direcciones = signal<Direccion[]>([]);
  readonly direccionElegida = signal('');
  readonly cargandoDirecciones = signal(false);
  readonly avisoDirecciones = signal('');
  readonly creandoDireccion = signal(false);
  readonly limiteDirecciones = LIMITE_DIRECCIONES;
  readonly direccionSeleccionada = computed(() => this.direcciones().find((d) => String(d.id_direccion) === this.direccionElegida()) ?? null);
  readonly confirmarCierre = signal(false);
  readonly pedidoReciente = signal<Pedido | null>(null);
  readonly avisoReciente = signal('');
  readonly filtroEstado = signal<EstadoPedido | ''>('');
  readonly filtroDesde = signal('');
  readonly filtroHasta = signal('');
  readonly listaPedidos = signal<Pedido[]>([]);
  readonly paginaPedidos = signal({ pagina: 1, limite: 20, total: 0 });
  readonly cargandoPedidos = signal(false);
  readonly avisoPedidos = signal('');
  readonly detallePedido = signal<PedidoDetalle | null>(null);
  readonly cargandoDetalle = signal(false);
  readonly avisoDetalle = signal('');
  readonly confirmarCancelacion = signal(false);
  readonly cancelandoPedido = signal(false);
  readonly avisoCancelacion = signal('');
  readonly metodoPago = signal<'efectivo' | 'banca_movil'>('efectivo');
  readonly datosBancarios = signal<DatosBancarios | null>(null);
  readonly cargandoDatosBancarios = signal(false);
  readonly avisoDatosBancarios = signal('');
  readonly avisoCopiado = signal('');
  readonly referenciaPago = signal('');
  readonly comprobante = signal<File | null>(null);
  readonly previsualizacionComprobante = signal<string | null>(null);
  readonly avisoComprobante = signal('');
  readonly preparandoComprobante = signal(false);
  readonly modoPreparacion = signal<ModoPreparacion | null>(null);
  readonly resultadoPreparacion = signal<ResultadoPreparacion | null>(null);
  readonly avisoModoPreparacion = computed(() => {
    const modo = this.modoPreparacion();
    return modo === 'hilo_principal' ? 'Procesamiento en el hilo principal' : modo === 'sin_compresion' ? 'Sin compresión disponible' : '';
  });
  readonly tamanosPreparacion = computed(() => {
    const resultado = this.resultadoPreparacion();
    if (!resultado || !resultado.comprimido) return '';
    const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(2)} MB`;
    return `Tamaño antes: ${mb(resultado.bytesAntes)} · después: ${mb(resultado.bytesDespues)}`;
  });
  readonly mostrarAmpliado = signal(false);
  readonly referenciaValida = computed(() => {
    const referencia = this.referenciaPago().trim();
    return referencia.length >= 1 && [...referencia].length <= 100 && !/[\p{Cc}]/u.test(referencia);
  });
  readonly bancaMovilLista = computed(() => this.referenciaValida() && this.comprobante() !== null && !this.preparandoComprobante());
  readonly notificaciones = signal<Notificacion[]>([]);
  readonly paginaNotificaciones = signal({ pagina: 1, limite: 20, total: 0 });
  readonly filtroNotificaciones = signal<'todas' | 'no_leidas'>('todas');
  readonly cargandoNotificaciones = signal(false);
  readonly avisoNotificaciones = signal('');
  readonly noLeidas = signal(0);
  readonly marcandoNotificacion = signal<string | null>(null);
  readonly marcandoTodasNotificaciones = signal(false);
  readonly confirmandoEliminarNotificacion = signal<string | null>(null);
  readonly eliminandoNotificacion = signal<string | null>(null);
  readonly vistaAyuda = signal<'lista' | 'nueva' | 'detalle'>('lista');
  readonly informacionAyuda = signal<InformacionNegocio | null>(null);
  readonly cargandoInformacionAyuda = signal(false);
  readonly avisoInformacionAyuda = signal('');
  readonly telefonoWhatsapp = computed(() => {
    const telefono = this.informacionAyuda()?.telefono;
    if (!telefono) return null;
    const digitos = telefono.replace(/\D/g, '');
    const internacional = /^0\d{9}$/.test(digitos) ? `593${digitos.slice(1)}` : digitos;
    return /^[1-9]\d{7,14}$/.test(internacional) ? `https://wa.me/${internacional}` : null;
  });
  readonly diasAyuda = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
  readonly horariosAyuda = computed(() => {
    const horarios = this.informacionAyuda()?.horarios;
    if (!horarios) return [];
    return [1, 2, 3, 4, 5, 6, 0].map((dia) => horarios.dias.find((item) => item.dia === dia) ?? { dia, abre: null, cierra: null });
  });
  readonly preguntasAyuda = preguntasAyuda;
  readonly busquedaAyuda = signal('');
  readonly preguntaAbierta = signal<number | null>(null);
  readonly preguntasFiltradas = computed(() => {
    const palabras = normalizarAyuda(this.busquedaAyuda().trim()).split(/\s+/).filter(Boolean);
    return this.preguntasAyuda.map((item, indice) => ({ ...item, indice }))
      .filter((item) => palabras.every((palabra) => normalizarAyuda(`${item.pregunta} ${item.respuesta}`).includes(palabra)));
  });
  readonly solicitudesSoporte = signal<SolicitudSoporte[]>([]);
  readonly paginaSoporte = signal({ pagina: 1, limite: 20, total: 0 });
  readonly filtroSoporte = signal<EstadoSoporte | ''>('');
  readonly cargandoSoporte = signal(false);
  readonly avisoSoporte = signal('');
  readonly nuevoAsuntoSoporte = signal('');
  readonly nuevaDescripcionSoporte = signal('');
  readonly nuevoPedidoSoporte = signal('');
  readonly enviandoSoporte = signal(false);
  readonly avisoNuevaSoporte = signal('');
  readonly resultadoNuevaSoporte = signal<SolicitudSoporte | null>(null);
  readonly detalleSoporte = signal<DetalleSolicitud | null>(null);
  readonly cargandoDetalleSoporte = signal(false);
  readonly avisoDetalleSoporte = signal('');
  readonly nuevoMensajeSoporte = signal('');
  readonly enviandoRespuestaSoporte = signal(false);
  readonly comprobandoReciente = signal(false);
  readonly asistentesDisponibles = [
    { id: 'aac-001' as AsistenteId, nombre: 'Catálogo', descripcion: 'Consulta productos, categorías, precios y disponibilidad registrados.' },
    { id: 'aac-002' as AsistenteId, nombre: 'Seguimiento', descripcion: 'Consulta el estado de sus pedidos propios.' },
    { id: 'aac-003' as AsistenteId, nombre: 'Soporte', descripcion: 'Orientación de ayuda y contacto con atención humana.' },
  ];
  readonly limiteMensajeAsistente = LIMITE_MENSAJE_ASISTENTE;
  readonly asistenteActivo = signal<AsistenteId>('aac-001');
  readonly mensajeAsistente = signal('');
  readonly avisoAsistente = signal('');
  readonly enviandoAsistente = computed(() => this.asistentesApi.enviando() !== null);
  readonly historialAsistente = computed(() => this.asistentesApi.historiales()[this.asistenteActivo()]);
  readonly nombreAsistenteActivo = computed(() => this.asistentesDisponibles.find((a) => a.id === this.asistenteActivo())?.nombre ?? '');
  readonly conversacionActiva = computed(() => ['conectando', 'escuchando', 'procesando', 'reproduciendo'].includes(this.conversacionVoz.estado()));
  readonly tiempoConversacion = computed(() => `${String(Math.floor(this.conversacionVoz.segundosRestantes() / 60)).padStart(2, '0')}:${String(this.conversacionVoz.segundosRestantes() % 60).padStart(2, '0')}`);
  readonly vozDisponible = signal(false);
  readonly estadoVoz = signal<'inactivo' | 'solicitando' | 'grabando' | 'grabado'>('inactivo');
  readonly segundosVoz = signal(0);
  readonly duracionVozMs = signal(0);
  readonly urlVoz = signal<string | null>(null);
  readonly avisoVoz = signal('');
  readonly confirmandoVoz = signal(false);
  readonly limiteVozSegundos = MAXIMO_DURACION_VOZ_MS / 1000;
  readonly duracionVozSegundos = computed(() => Math.max(1, Math.round(this.duracionVozMs() / 1000)));
  readonly vigencia = computed(() => {
    const segundos = this.segundos();
    return `${String(Math.floor(segundos / 60)).padStart(2, '0')}:${String(segundos % 60).padStart(2, '0')}`;
  });
  readonly carrito = signal<{ producto: Producto; cantidad: number }[]>([]);
  readonly avisoCarrito = signal('');

  readonly soloDisponibles = signal(false);
  readonly orden = signal<'original' | 'precio-asc' | 'precio-desc'>('original');
  readonly unidades = computed(() => this.carrito().reduce((t, l) => t + l.cantidad, 0));
  readonly subtotal = computed(
    () => this.carrito().reduce((t, l) => t + Math.round(l.producto.precio * 100) * l.cantidad, 0) / 100,
  );

  private texto = '';
  private solicitud = 0;
  private vistaActiva = true;
  private revalidacionCatalogo: Promise<void> | null = null;
  private desuscribirEventos: (() => void) | null = null;
  private recargaCatalogoPendiente = false;
  private consultaCategorias = 0;
  private destruido = false;
  private reloj: ReturnType<typeof setInterval> | null = null;
  private instanteCotizacion = 0;
  private vigenciaInicial = 0;
  private identidadRevisada = false;
  private sujetoCompra: string | null = null;
  private carritoRecuperado = false;
  private modificacionCarrito: number | null = null;
  private consultaPedidos = 0;
  private consultaDetalle = 0;
  private consultaDatosBancarios = 0;
  private consultaNotificaciones = 0;
  private consultaDetalleProducto = 0;
  private consultaDestacados = 0;
  private consultaSoporte = 0;
  private consultaInformacionAyuda = 0;
  private consultaDetalleSoporte = 0;
  private consultaAsistente = 0;
  private consultaComprobante = 0;
  private controlPreparacion: AbortController | null = null;
  private consultaContactoEdad = 0;
  private consultaVoz = 0;
  private grabador: MediaRecorder | null = null;
  private flujoVoz: MediaStream | null = null;
  private fragmentosVoz: Blob[] = [];
  private grabacionVoz: Blob | null = null;
  private relojVoz: ReturnType<typeof setInterval> | null = null;
  private inicioVoz = 0;
  private busquedaTimer: ReturnType<typeof setTimeout> | null = null;
  private revalidandoCarrito = false;
  private origenAmpliar: HTMLElement | null = null;
  private origenDetalleProducto: HTMLElement | null = null;
  ultimoIdDetalle = 0;
  ultimoIdSoporte = '';
  guardada: CompraGuardada | null = null;

  ionViewWillEnter(): void {
    this.vistaActiva = true;
    this.eventosCatalogo.activar(this.recibirEvento, true);
    void this.refrescarCatalogo();
  }

  ionViewWillLeave(): void {
    this.vistaActiva = false;
    this.eventosCatalogo.activar(this.recibirEvento, false);
  }

  private readonly recibirEvento = (aviso: AvisoCatalogo): void => {
    if (!this.vistaActiva || document.visibilityState === 'hidden') return;
    const vista = this.vista();
    if (aviso === 'negocio' || aviso === 'sondeo') {
      if (aviso === 'negocio' || vista === 'ayuda') void this.refrescarNegocio();
    }
    if (aviso === 'catalogo' || aviso === 'sondeo') {
      if (vista === 'catalogo') void this.refrescarCatalogo();
      else if (vista === 'detalle') void this.cargarDetalleProducto(this.ultimoIdDetalle, true);
      else if (vista === 'carrito') void this.revalidarCarrito();
    }
  };

  private async refrescarNegocio(): Promise<void> {
    if (this.vista() === 'ayuda') await this.cargarInformacionAyuda(true);
    else await this.pedidos.informacionNegocio();
  }

  private refrescarCatalogo(): Promise<void> {
    if (!this.vistaActiva || document.visibilityState === 'hidden' || this.vista() !== 'catalogo') return Promise.resolve();
    if (this.revalidacionCatalogo) {
      this.recargaCatalogoPendiente = true;
      return this.revalidacionCatalogo;
    }
    const sujeto = this.sesion.sujeto;
    const solicitud = Promise.all([
      this.cargar(this.busquedaCatalogo(), false, this.estado() === 'listo', true),
      this.cargarCategorias(),
      this.cargarDestacados(),
      ...(sujeto && (!this.carritoRecuperado || this.carrito().length) ? [this.revalidarCarrito()] : []),
    ]).then(() => undefined);
    this.revalidacionCatalogo = solicitud;
    const liberar = () => {
      if (this.revalidacionCatalogo !== solicitud) return;
      this.revalidacionCatalogo = null;
      if (this.recargaCatalogoPendiente) {
        this.recargaCatalogoPendiente = false;
        void this.refrescarCatalogo();
      }
    };
    void solicitud.then(liberar, liberar);
    return solicitud;
  }

  constructor() {
    effect(() => {
      if (this.vista() !== 'asistentes') untracked(() => { this.liberarVoz(); this.conversacionVoz.limpiar(); });
    });
  }

  ngOnInit(): void {
    this.desuscribirEventos = this.eventosCatalogo.suscribir(this.recibirEvento);
    this.eventosCatalogo.activar(this.recibirEvento, true);
    const sujeto = this.sesion.sujeto;
    this.sujetoCompra = sujeto;
    void this.refrescarCatalogo();
    if (sujeto) void this.cargarContadorNoLeidas();
    if (sujeto) void this.push.iniciar();
    if (sujeto) void this.revalidarCarrito();
    if (sujeto) {
      try {
        this.compra.vincular(sujeto);
        this.guardada = this.compra.leer(sujeto);
        if (this.guardada) {
          this.observaciones.set(this.guardada.observaciones ?? '');
          this.vista.set('incierto');
          this.avisoCompra.set('Hay una compra anterior. Consultaremos al servidor antes de iniciar otra.');
        } else void this.consultarRecientes();
      } catch {
        this.vista.set('incierto');
        this.avisoCompra.set('No se puede recuperar el estado de esta compra. No se enviará otra solicitud.');
      }
    }
  }

  ngOnDestroy(): void {
    this.destruido = true;
    this.vistaActiva = false;
    this.eventosCatalogo.activar(this.recibirEvento, false);
    this.desuscribirEventos?.();
    this.consultaCategorias++;
    this.solicitud++;
    this.consultaPedidos++;
    this.consultaDetalle++;
    this.consultaDatosBancarios++;
    this.consultaNotificaciones++;
    this.consultaDetalleProducto++;
    this.consultaDestacados++;
    this.consultaSoporte++;
    this.consultaInformacionAyuda++;
    this.consultaDetalleSoporte++;
    this.consultaAsistente++;
    this.liberarVoz();
    this.conversacionVoz.limpiar();
    this.cancelarPreparacionComprobante();
    if (this.busquedaTimer) clearTimeout(this.busquedaTimer);
    if (this.previsualizacionComprobante()) URL.revokeObjectURL(this.previsualizacionComprobante()!);
    if (this.reloj) clearInterval(this.reloj);
  }

  /** E2 tras perder la cotización: aviso no bloqueante, no garantía antduplicados. */
  private async consultarRecientes(): Promise<void> {
    if (this.guardada || this.comprobandoReciente()) return;
    this.comprobandoReciente.set(true);
    try {
      // Heurística informativa de 10 minutos; E2 lista 20 por defecto y puede omitir pedidos.
      // No sustituye la prevención del Backend: DP-40 sigue pendiente de aprobación.
      const lista = await this.pedidos.listar();
      const ahora = Date.now();
      this.pedidoReciente.set(lista.datos.find((p) => p.estado === 'pendiente' &&
        ahora - Date.parse(p.fecha_pedido) >= 0 && ahora - Date.parse(p.fecha_pedido) <= 10 * 60 * 1000) ?? null);
      this.avisoReciente.set('');
    } catch (error) {
      if (error instanceof PedidoError && error.estado === 401) this.problema(error, 'carrito');
      else if (error instanceof PedidoError && error.codigo === 'sesion_reemplazada') this.problema(error, 'carrito');
      else this.avisoReciente.set('No se pudieron consultar pedidos propios recientes. Compruébalos antes de otra compra.');
    } finally { this.comprobandoReciente.set(false); }
  }

  /** Sesión vencida: elimina estados resueltos y reduce el incierto EN MEMORIA. */
  private reducirEstadoDeSesion(): boolean {
    const sujeto = this.sesion.sujeto ?? this.sujetoCompra;
    try {
      if (!sujeto && this.guardada) throw new Error('titular_no_disponible');
      if (sujeto) {
        this.compra.reducirEnMemoria(sujeto);
        this.guardada = this.compra.leer(sujeto);
      }
      this.observaciones.set('');
      this.cotizacion.set(null);
      this.pedido.set(null);
      this.identidadRevisada = false;
      return true;
    } catch {
      this.vista.set('incierto');
      this.avisoCompra.set('No se pudo limpiar la compra anterior. No repitas el envío.');
      return false;
    }
  }

  async cerrarSesion(confirmacionExplicita = false): Promise<void> {
    if (this.procesando()) return;
    if (confirmacionExplicita && !this.confirmarCierre()) return;
    if (this.confirmarCierre() && !confirmacionExplicita) return;
    if (!confirmacionExplicita) this.origenCierre = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!confirmacionExplicita && this.guardada &&
        ['enviando', 'enviado', 'resultado_desconocido'].includes(this.guardada.fase)) {
      // E3 si conocemos id; de lo contrario E2, E17 con token anterior y luego E3.
      await this.resolverCompra();
      if (this.accionError() === 'acceso' && this.vista() === 'error') return;
      if (!this.guardada || this.sesion.sujeto !== this.sujetoCompra) return;
      if (this.vista() !== 'exito') {
        this.confirmarCierre.set(true);
        this.vista.set('incierto');
        this.avisoCompra.set('Tiene una compra con resultado incierto. Si cierra sesión, perderá la consulta por identidad de cotización. ¿Cerrar igualmente?');
        afterNextRender(() => {
          if (this.confirmarCierre()) this.botonCancelarCierre()?.nativeElement.focus();
        }, { injector: this.injector });
        return;
      }
    }
    const sujeto = this.sesion.sujeto ?? this.sujetoCompra;
    try { if (sujeto) this.compra.eliminar(sujeto); }
    catch {
      this.avisoCompra.set('No se pudo borrar el estado de la compra. Inténtalo de nuevo.');
      return;
    }
    this.confirmarCierre.set(false);
    this.observaciones.set('');
    this.cotizacion.set(null);
    this.guardada = null;
    this.pedido.set(null);
    this.limpiarCarritoFinalizado();
    this.reiniciarNotificaciones();
    this.reiniciarSoporte();
    this.reiniciarAsistentes();
    await this.sesion.cerrar();
    await this.router.navigateByUrl('/acceso');
  }

  continuarSinCerrar(): void {
    this.confirmarCierre.set(false);
    this.avisoCompra.set('Puede volver a consultar esta compra antes de cerrar sesión.');
    afterNextRender(() => {
      const origen = this.origenCierre?.isConnected ? this.origenCierre : this.botonCerrarSesion()?.nativeElement;
      origen?.focus();
      this.origenCierre = null;
    }, { injector: this.injector });
  }

  teclaDialogo(evento: KeyboardEvent): void {
    if (evento.key === 'Escape') {
      evento.preventDefault();
      this.continuarSinCerrar();
    } else if (evento.key === 'Tab') {
      const cancelar = this.botonCancelarCierre()?.nativeElement;
      const confirmar = this.botonConfirmarCierre()?.nativeElement;
      if (!cancelar || !confirmar) return;
      if (evento.shiftKey && document.activeElement === cancelar) {
        evento.preventDefault(); confirmar.focus();
      } else if (!evento.shiftKey && document.activeElement === confirmar) {
        evento.preventDefault(); cancelar.focus();
      }
    }
  }

  verCatalogo(): void {
    if (this.procesando()) return;
    this.vista.set('catalogo');
    void this.refrescarCatalogo();
  }

  actualizarCatalogo(): void {
    void this.refrescarCatalogo();
  }

  verCuenta(): void {
    if (this.procesando() || this.confirmarCierre()) return;
    void this.router.navigateByUrl('/cuenta');
  }

  estadoVisible(estado: string): string {
    const etiquetas: Record<string, string> = {
      pendiente: 'Pendiente', confirmado: 'Confirmado', en_preparacion: 'En preparación',
      preparado: 'Listo para retirar o entregar', entregado: 'Entregado', cancelado: 'Cancelado',
    };
    return etiquetas[estado] ?? 'Estado no disponible';
  }

  verSeguimiento(): void {
    if (this.procesando() || this.confirmarCierre() || this.cancelandoPedido() ||
        this.guardada && ['enviando', 'resultado_desconocido'].includes(this.guardada.fase)) return;
    this.vista.set('seguimiento');
    this.consultaDetalle++;
    this.detallePedido.set(null);
    this.confirmarCancelacion.set(false);
    void this.cargarSeguimiento(1);
  }

  async cargarSeguimiento(pagina = 1): Promise<void> {
    if (this.cargandoPedidos() || this.cancelandoPedido() || pagina < 1) return;
    this.consultaDetalle++;
    this.detallePedido.set(null);
    this.confirmarCancelacion.set(false);
    this.avisoDetalle.set('');
    this.listaPedidos.set([]);
    this.paginaPedidos.set({ pagina: 1, limite: 20, total: 0 });
    if (this.filtroDesde() && this.filtroHasta() && this.filtroDesde() > this.filtroHasta()) {
      this.avisoPedidos.set('La fecha desde no puede ser posterior a la fecha hasta.');
      return;
    }
    const actual = ++this.consultaPedidos;
    const sujeto = this.sesion.sujeto;
    this.cargandoPedidos.set(true);
    this.avisoPedidos.set('');
    try {
      const respuesta = await this.pedidos.listar({
        ...(this.filtroEstado() ? { estado: this.filtroEstado() as EstadoPedido } : {}),
        ...(this.filtroDesde() ? { desde: this.filtroDesde() } : {}),
        ...(this.filtroHasta() ? { hasta: this.filtroHasta() } : {}), pagina,
      });
      if (actual !== this.consultaPedidos || sujeto !== this.sesion.sujeto) return;
      this.listaPedidos.set(respuesta.datos);
      this.paginaPedidos.set(respuesta.paginacion);
    } catch (error) {
      if (actual !== this.consultaPedidos) return;
      if (sujeto !== this.sesion.sujeto && this.sesion.sujeto) return;
      if (error instanceof PedidoError && error.estado === 400 && (this.filtroDesde() || this.filtroHasta())) {
        this.avisoPedidos.set('El filtro de fechas no está disponible en el servidor o el rango no es válido. Puede borrar las fechas y filtrar por estado.');
      } else this.errorSeguimiento(error, 'lista');
    } finally {
      if (actual === this.consultaPedidos) this.cargandoPedidos.set(false);
    }
  }

  async abrirDetalle(id: string): Promise<void> {
    const actual = ++this.consultaDetalle;
    const sujeto = this.sesion.sujeto;
    this.detallePedido.set(null);
    this.confirmarCancelacion.set(false);
    this.avisoDetalle.set('');
    this.cargandoDetalle.set(true);
    try {
      const detalle = await this.pedidos.detalle(id);
      if (actual !== this.consultaDetalle || sujeto !== this.sesion.sujeto) return;
      this.detallePedido.set(detalle);
    } catch (error) {
      if (actual === this.consultaDetalle && (sujeto === this.sesion.sujeto || !this.sesion.sujeto)) this.errorSeguimiento(error, 'detalle');
    } finally {
      if (actual === this.consultaDetalle) this.cargandoDetalle.set(false);
    }
  }

  solicitarCancelacion(): void {
    if (this.detallePedido()?.estado !== 'pendiente' || this.detallePedido()?.pago.estado !== 'pendiente') return;
    this.confirmarCancelacion.set(true);
    afterNextRender(() => this.botonConfirmarCancelacion()?.nativeElement.focus(), { injector: this.injector });
  }

  descartarCancelacion(): void {
    this.confirmarCancelacion.set(false);
    afterNextRender(() => this.botonSolicitarCancelacion()?.nativeElement.focus(), { injector: this.injector });
  }

  async cancelarPedido(): Promise<void> {
    const detalle = this.detallePedido();
    if (!detalle || !this.confirmarCancelacion() || this.cancelandoPedido() ||
        detalle.estado !== 'pendiente' || detalle.pago.estado !== 'pendiente') return;
    const sujeto = this.sesion.sujeto;
    this.confirmarCancelacion.set(false);
    this.cancelandoPedido.set(true);
    this.avisoCancelacion.set('Comprobando la cancelación con el servidor…');
    try {
      const resultado = await this.pedidos.cancelar(detalle.id_pedido);
      if (sujeto !== this.sesion.sujeto) return;
      this.detallePedido.set(null);
      this.listaPedidos.update((lista) => lista.map((item) => item.id_pedido === detalle.id_pedido ? resultado.pedido : item));
      this.avisoCancelacion.set(resultado.idempotente
        ? 'El servidor confirmó que el pedido ya estaba cancelado. No se canceló otra vez.'
        : 'El servidor confirmó la cancelación del pedido. No se ha realizado una devolución.');
      await this.abrirDetalle(detalle.id_pedido);
      if (!this.detallePedido() && sujeto === this.sesion.sujeto)
        this.avisoDetalle.set('El pedido fue cancelado. No se pudo actualizar su historial; vuelva a consultar el detalle.');
    } catch (error) {
      if (sujeto !== this.sesion.sujeto && this.sesion.sujeto) return;
      this.detallePedido.set(null);
      this.errorSeguimiento(error, 'cancelacion');
    } finally { this.cancelandoPedido.set(false); }
  }

  private errorSeguimiento(error: unknown, destino: 'lista' | 'detalle' | 'cancelacion'): void {
    const pedidoError = error instanceof PedidoError ? error : null;
    if (pedidoError?.codigo === 'sesion_reemplazada' || pedidoError?.estado === 401) {
      this.listaPedidos.set([]);
      this.detallePedido.set(null);
      this.avisoCancelacion.set('La sesión cambió o caducó. Inicie sesión para consultar sus pedidos.');
      void this.router.navigateByUrl('/acceso');
      return;
    }
    const texto = pedidoError?.estado === 404 ? 'No se encontró el pedido solicitado.' :
      pedidoError?.codigo === 'transicion_no_permitida' || pedidoError?.codigo === 'pago_no_cancelable'
        ? 'El estado del pedido o del pago ya no permite cancelarlo. Actualice el detalle.' :
      pedidoError?.codigo === 'estado_cambiado'
        ? 'El estado del pedido cambió. Consulte el detalle antes de volver a intentarlo.' :
      pedidoError?.estado === 503 || pedidoError?.estado === 0
        ? 'No se pudo comprobar el resultado. Consulte el pedido antes de volver a intentarlo; no se reenvía automáticamente.' :
      pedidoError?.estado === 403 ? 'Su sesión no tiene permiso para consultar estos pedidos.' :
      pedidoError?.estado === 400 ? 'Los filtros o el pedido solicitado no son válidos.' :
      'No se pudieron consultar los pedidos. Inténtelo más tarde.';
    if (destino === 'lista') this.avisoPedidos.set(texto);
    else if (destino === 'detalle') this.avisoDetalle.set(texto);
    else this.avisoCancelacion.set(texto);
  }

  seleccionarMetodoPago(metodo: 'efectivo' | 'banca_movil'): void {
    if (this.procesando() || this.metodoPago() === metodo) return;
    this.metodoPago.set(metodo);
    if (metodo === 'banca_movil' && !this.datosBancarios()) void this.cargarDatosBancarios();
  }

  async cargarDatosBancarios(): Promise<void> {
    if (this.cargandoDatosBancarios()) return;
    const actual = ++this.consultaDatosBancarios;
    const sujeto = this.sesion.sujeto;
    this.cargandoDatosBancarios.set(true);
    this.avisoDatosBancarios.set('');
    try {
      const datos = await this.pedidos.datosBancarios();
      if (actual !== this.consultaDatosBancarios || sujeto !== this.sesion.sujeto) return;
      this.datosBancarios.set(datos);
    } catch (error) {
      if (actual !== this.consultaDatosBancarios) return;
      if (error instanceof PedidoError && (error.estado === 401 || error.codigo === 'sesion_reemplazada')) {
        this.problema(error, 'carrito');
        return;
      }
      this.datosBancarios.set(null);
      this.avisoDatosBancarios.set(error instanceof PedidoError && error.estado === 404
        ? 'No hay una cuenta de banca móvil configurada. Elija efectivo o inténtelo más tarde.'
        : 'No se pudieron consultar los datos bancarios. Elija efectivo o inténtelo más tarde.');
    } finally {
      if (actual === this.consultaDatosBancarios) this.cargandoDatosBancarios.set(false);
    }
  }

  async copiarNumeroCuenta(): Promise<void> {
    const numero = this.datosBancarios()?.numero_cuenta;
    if (!numero) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('portapapeles_no_disponible');
      await navigator.clipboard.writeText(numero);
      this.avisoCopiado.set('Número de cuenta copiado.');
    } catch {
      this.avisoCopiado.set('No se pudo copiar el número. Selecciónelo y cópielo manualmente.');
    }
  }

  seleccionarComprobante(evento: Event): void {
    const entrada = evento.target as HTMLInputElement;
    const archivo = entrada.files?.[0] ?? null;
    entrada.value = '';
    if (!archivo) return;
    const tiposPermitidos = ['image/jpeg', 'image/png', 'application/pdf'];
    if (!tiposPermitidos.includes(archivo.type) || archivo.size > 5 * 1024 * 1024) {
      this.avisoComprobante.set('Seleccione un archivo JPEG, PNG o PDF de hasta 5 MB. El Backend validará el contenido real del archivo.');
      return;
    }
    this.avisoComprobante.set('');
    this.cancelarPreparacionComprobante();
    if (archivo.type === 'application/pdf') {
      this.aplicarComprobante(archivo);
      return;
    }
    const control = new AbortController();
    this.controlPreparacion = control;
    const actual = ++this.consultaComprobante;
    this.preparandoComprobante.set(true);
    this.modoPreparacion.set(null);
    this.resultadoPreparacion.set(null);
    void this.compresion.preparar(archivo, { signal: control.signal, alCambiarModo: (modo) => { if (actual === this.consultaComprobante) this.modoPreparacion.set(modo); } })
      .then((resultado) => {
        if (actual !== this.consultaComprobante) return;
        this.modoPreparacion.set(resultado.modo);
        this.resultadoPreparacion.set(resultado);
        this.aplicarComprobante(resultado.archivo);
      }, () => {
        if (actual !== this.consultaComprobante) return;
        this.modoPreparacion.set('sin_compresion');
        this.aplicarComprobante(archivo);
      })
      .finally(() => {
        if (actual === this.consultaComprobante) { this.preparandoComprobante.set(false); this.controlPreparacion = null; }
      });
  }

  private aplicarComprobante(archivo: File): void {
    if (this.previsualizacionComprobante()) URL.revokeObjectURL(this.previsualizacionComprobante()!);
    this.comprobante.set(archivo);
    this.previsualizacionComprobante.set(archivo.type.startsWith('image/') ? URL.createObjectURL(archivo) : null);
  }

  private cancelarPreparacionComprobante(): void {
    this.consultaComprobante++;
    this.controlPreparacion?.abort();
    this.controlPreparacion = null;
    this.preparandoComprobante.set(false);
    this.modoPreparacion.set(null);
    this.resultadoPreparacion.set(null);
  }

  reemplazarComprobante(): void {
    this.inputComprobante()?.nativeElement.click();
  }

  quitarComprobante(): void {
    this.cancelarPreparacionComprobante();
    if (this.previsualizacionComprobante()) URL.revokeObjectURL(this.previsualizacionComprobante()!);
    this.comprobante.set(null);
    this.previsualizacionComprobante.set(null);
    this.avisoComprobante.set('');
  }

  verAmpliado(): void {
    if (!this.comprobante()) return;
    this.origenAmpliar = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.mostrarAmpliado.set(true);
    afterNextRender(() => this.botonCerrarAmpliado()?.nativeElement.focus(), { injector: this.injector });
  }

  cerrarAmpliado(): void {
    this.mostrarAmpliado.set(false);
    afterNextRender(() => {
      this.origenAmpliar?.focus();
      this.origenAmpliar = null;
    }, { injector: this.injector });
  }

  teclaAmpliado(evento: KeyboardEvent): void {
    if (evento.key === 'Escape') {
      evento.preventDefault();
      this.cerrarAmpliado();
    }
  }

  async cargarContadorNoLeidas(): Promise<void> {
    const actual = ++this.consultaNotificaciones;
    const sujeto = this.sesion.sujeto;
    try {
      const respuesta = await this.notificacionesApi.listar({ limite: 1 });
      if (actual !== this.consultaNotificaciones || sujeto !== this.sesion.sujeto) return;
      this.noLeidas.set(respuesta.no_leidas);
    } catch {}
  }

  verNotificaciones(): void {
    if (this.procesando() || this.confirmarCierre()) return;
    this.vista.set('notificaciones');
    void this.cargarNotificaciones(1);
  }

  filtrarNotificaciones(filtro: 'todas' | 'no_leidas'): void {
    if (this.filtroNotificaciones() === filtro || this.eliminandoNotificacion()) return;
    this.filtroNotificaciones.set(filtro);
    void this.cargarNotificaciones(1);
  }

  async cargarNotificaciones(pagina = 1): Promise<void> {
    if (this.cargandoNotificaciones() || this.eliminandoNotificacion() || pagina < 1) return;
    const actual = ++this.consultaNotificaciones;
    const sujeto = this.sesion.sujeto;
    this.confirmandoEliminarNotificacion.set(null);
    this.notificaciones.set([]);
    this.avisoNotificaciones.set('');
    this.cargandoNotificaciones.set(true);
    try {
      const respuesta = await this.notificacionesApi.listar({ pagina, limite: 20,
        ...(this.filtroNotificaciones() === 'no_leidas' ? { leida: false } : {}) });
      if (actual !== this.consultaNotificaciones || sujeto !== this.sesion.sujeto) return;
      this.notificaciones.set(respuesta.datos);
      this.paginaNotificaciones.set(respuesta.paginacion);
      this.noLeidas.set(respuesta.no_leidas);
    } catch (error) {
      if (actual !== this.consultaNotificaciones) return;
      this.errorNotificaciones(error);
    } finally {
      if (actual === this.consultaNotificaciones) this.cargandoNotificaciones.set(false);
    }
  }

  async marcarNotificacionLeida(id: string): Promise<void> {
    if (this.marcandoNotificacion() || this.marcandoTodasNotificaciones() || this.eliminandoNotificacion()) return;
    const sujeto = this.sesion.sujeto;
    this.marcandoNotificacion.set(id);
    this.avisoNotificaciones.set('');
    try {
      await this.notificacionesApi.marcarLeida(id);
      if (sujeto !== this.sesion.sujeto) return;
      await this.cargarNotificaciones(this.paginaNotificaciones().pagina);
    } catch (error) { this.errorNotificaciones(error); }
    finally { this.marcandoNotificacion.set(null); }
  }

  async marcarTodasNotificacionesLeidas(): Promise<void> {
    if (this.marcandoNotificacion() || this.marcandoTodasNotificaciones() || this.eliminandoNotificacion()) return;
    const sujeto = this.sesion.sujeto;
    this.marcandoTodasNotificaciones.set(true);
    this.avisoNotificaciones.set('');
    try {
      await this.notificacionesApi.marcarTodas();
      if (sujeto !== this.sesion.sujeto) return;
      await this.cargarNotificaciones(this.paginaNotificaciones().pagina);
    } catch (error) { this.errorNotificaciones(error); }
    finally { this.marcandoTodasNotificaciones.set(false); }
  }

  pedirEliminarNotificacion(id: string): void {
    if (this.cargandoNotificaciones() || this.eliminandoNotificacion() || this.marcandoNotificacion() ||
        this.marcandoTodasNotificaciones() || !this.notificaciones().some((item) => item.id_notificacion === id)) return;
    this.confirmandoEliminarNotificacion.set(id);
  }

  cancelarEliminarNotificacion(): void {
    if (!this.eliminandoNotificacion()) this.confirmandoEliminarNotificacion.set(null);
  }

  async eliminarNotificacion(id: string): Promise<void> {
    if (this.confirmandoEliminarNotificacion() !== id || this.eliminandoNotificacion() || this.cargandoNotificaciones() ||
        this.marcandoNotificacion() || this.marcandoTodasNotificaciones()) return;
    const sujeto = this.sesion.sujeto;
    const consulta = this.consultaNotificaciones;
    this.eliminandoNotificacion.set(id);
    this.avisoNotificaciones.set('');
    try {
      await this.notificacionesApi.eliminar(id);
      if (sujeto !== this.sesion.sujeto || consulta !== this.consultaNotificaciones) return;
      this.quitarNotificacion(id);
    } catch (error) {
      if (error instanceof NotificacionError && error.estado === 401 && error.codigo !== 'sesion_reemplazada' &&
          consulta === this.consultaNotificaciones) this.errorNotificaciones(error);
      else if (sujeto !== this.sesion.sujeto || consulta !== this.consultaNotificaciones) return;
      else if (error instanceof NotificacionError && error.estado === 404) this.quitarNotificacion(id);
      else if (error instanceof NotificacionError && error.codigo === 'sesion_reemplazada') this.errorNotificaciones(error);
      else this.avisoNotificaciones.set(error instanceof NotificacionError && error.estado === 503
        ? 'El servicio no está disponible. No se eliminó la notificación. Inténtelo de nuevo.'
        : 'No se pudo eliminar la notificación. Compruebe la conexión e inténtelo de nuevo.');
    } finally {
      if (this.eliminandoNotificacion() === id) this.eliminandoNotificacion.set(null);
    }
  }

  private quitarNotificacion(id: string): void {
    const item = this.notificaciones().find((notificacion) => notificacion.id_notificacion === id);
    if (!item) return;
    this.notificaciones.update((lista) => lista.filter((notificacion) => notificacion.id_notificacion !== id));
    this.paginaNotificaciones.update((pagina) => ({ ...pagina, total: Math.max(0, pagina.total - 1) }));
    if (!item.leida) this.noLeidas.update((total) => Math.max(0, total - 1));
    this.confirmandoEliminarNotificacion.set(null);
  }

  private errorNotificaciones(error: unknown): void {
    if (error instanceof NotificacionError && (error.estado === 401 || error.codigo === 'sesion_reemplazada')) {
      this.reiniciarNotificaciones();
      this.avisoNotificaciones.set('La sesión cambió o caducó. Inicie sesión para ver sus notificaciones.');
      void this.router.navigateByUrl('/acceso');
      return;
    }
    this.avisoNotificaciones.set(error instanceof NotificacionError && error.estado === 503
      ? 'El servicio no está disponible. Reintente la consulta.'
      : error instanceof NotificacionError && error.estado === 404
      ? 'No se encontró la notificación solicitada.'
      : error instanceof NotificacionError && error.estado === 400
      ? 'La solicitud no es válida.'
      : 'No se pudieron consultar las notificaciones. Inténtelo más tarde.');
  }

  activarAvisos(): void {
    if (this.procesando() || this.confirmarCierre() || this.estadoPush() === 'activando') return;
    void this.push.activar();
  }

  desactivarAvisos(): void {
    if (this.procesando() || this.confirmarCierre() || this.estadoPush() === 'activando') return;
    void this.push.desactivar();
  }

  private reiniciarNotificaciones(): void {
    void this.push.desactivar();
    this.consultaNotificaciones++;
    this.notificaciones.set([]);
    this.paginaNotificaciones.set({ pagina: 1, limite: 20, total: 0 });
    this.filtroNotificaciones.set('todas');
    this.cargandoNotificaciones.set(false);
    this.avisoNotificaciones.set('');
    this.noLeidas.set(0);
    this.marcandoNotificacion.set(null);
    this.marcandoTodasNotificaciones.set(false);
    this.confirmandoEliminarNotificacion.set(null);
    this.eliminandoNotificacion.set(null);
  }

  estadoSoporteVisible(estado: string): string {
    const etiquetas: Record<string, string> = { pendiente: 'Pendiente', en_atencion: 'En atención', resuelta: 'Resuelta' };
    return etiquetas[estado] ?? 'Estado no disponible';
  }

  verAyuda(): void {
    if (this.procesando() || this.confirmarCierre()) return;
    this.vista.set('ayuda');
    this.vistaAyuda.set('lista');
    void this.cargarInformacionAyuda();
    void this.cargarSoporte(1);
  }

  async cargarInformacionAyuda(enSegundoPlano = false): Promise<void> {
    const actual = ++this.consultaInformacionAyuda;
    if (!enSegundoPlano) this.cargandoInformacionAyuda.set(true);
    if (!enSegundoPlano) this.avisoInformacionAyuda.set('');
    try {
      const informacion = await this.pedidos.informacionNegocio();
      if (actual !== this.consultaInformacionAyuda) return;
      if (informacion && JSON.stringify(informacion) !== JSON.stringify(this.informacionAyuda())) this.informacionAyuda.set(informacion);
      if (!informacion) this.avisoInformacionAyuda.set('No se pudo consultar la información del negocio. Inténtelo de nuevo.');
    } catch {
      if (actual !== this.consultaInformacionAyuda) return;
      if (!enSegundoPlano) this.informacionAyuda.set(null);
      this.avisoInformacionAyuda.set('No se pudo consultar la información del negocio. Inténtelo de nuevo.');
    } finally {
      if (actual === this.consultaInformacionAyuda && !enSegundoPlano) this.cargandoInformacionAyuda.set(false);
    }
  }

  alternarPreguntaAyuda(indice: number): void {
    this.preguntaAbierta.update((abierta) => abierta === indice ? null : indice);
  }

  filtrarSoporte(estado: EstadoSoporte | ''): void {
    if (this.filtroSoporte() === estado) return;
    this.filtroSoporte.set(estado);
    void this.cargarSoporte(1);
  }

  async cargarSoporte(pagina = 1): Promise<void> {
    if (this.cargandoSoporte() || pagina < 1) return;
    const actual = ++this.consultaSoporte;
    const sujeto = this.sesion.sujeto;
    this.solicitudesSoporte.set([]);
    this.avisoSoporte.set('');
    this.cargandoSoporte.set(true);
    try {
      const respuesta = await this.soporteApi.listar({ pagina, limite: 20,
        ...(this.filtroSoporte() ? { estado: this.filtroSoporte() as EstadoSoporte } : {}) });
      if (actual !== this.consultaSoporte || sujeto !== this.sesion.sujeto) return;
      this.solicitudesSoporte.set(respuesta.datos);
      this.paginaSoporte.set(respuesta.paginacion);
    } catch (error) {
      if (actual !== this.consultaSoporte) return;
      this.errorSoporte(error, 'lista');
    } finally {
      if (actual === this.consultaSoporte) this.cargandoSoporte.set(false);
    }
  }

  abrirNuevaSolicitud(): void {
    if (this.enviandoSoporte()) return;
    this.vistaAyuda.set('nueva');
    this.nuevoAsuntoSoporte.set('');
    this.nuevaDescripcionSoporte.set('');
    this.nuevoPedidoSoporte.set('');
    this.avisoNuevaSoporte.set('');
    this.resultadoNuevaSoporte.set(null);
    if (!this.listaPedidos().length && !this.cargandoPedidos()) void this.cargarSeguimiento(1);
  }

  async enviarNuevaSolicitud(): Promise<void> {
    if (this.enviandoSoporte()) return;
    const asunto = this.nuevoAsuntoSoporte().trim();
    const descripcion = this.nuevaDescripcionSoporte().trim();
    if (!asunto || [...asunto].length > 150 || /[\p{Cc}]/u.test(asunto)) {
      this.avisoNuevaSoporte.set('El asunto debe tener entre 1 y 150 caracteres.');
      return;
    }
    if (!descripcion || [...descripcion].length > 2000) {
      this.avisoNuevaSoporte.set('La descripción debe tener entre 1 y 2000 caracteres.');
      return;
    }
    this.enviandoSoporte.set(true);
    this.avisoNuevaSoporte.set('');
    try {
      const resultado = await this.soporteApi.crear(asunto, descripcion, this.nuevoPedidoSoporte() || undefined);
      this.resultadoNuevaSoporte.set({ id_solicitud: resultado.id_solicitud, asunto, estado: resultado.estado,
        id_pedido: this.nuevoPedidoSoporte() || null, fecha: resultado.fecha, actualizada_en: resultado.fecha });
    } catch (error) { this.errorSoporte(error, 'nueva'); }
    finally { this.enviandoSoporte.set(false); }
  }

  verSolicitudCreada(): void {
    const resultado = this.resultadoNuevaSoporte();
    if (!resultado) return;
    this.abrirDetalleSoporte(resultado.id_solicitud);
  }

  abrirDetalleSoporte(id: string): void {
    if (this.enviandoRespuestaSoporte()) return;
    this.vistaAyuda.set('detalle');
    this.nuevoMensajeSoporte.set('');
    void this.cargarDetalleSoporte(id);
  }

  async cargarDetalleSoporte(id: string): Promise<void> {
    const actual = ++this.consultaDetalleSoporte;
    const sujeto = this.sesion.sujeto;
    this.ultimoIdSoporte = id;
    this.detalleSoporte.set(null);
    this.avisoDetalleSoporte.set('');
    this.cargandoDetalleSoporte.set(true);
    try {
      const detalle = await this.soporteApi.detalle(id);
      if (actual !== this.consultaDetalleSoporte || sujeto !== this.sesion.sujeto) return;
      this.detalleSoporte.set(detalle);
    } catch (error) {
      if (actual !== this.consultaDetalleSoporte) return;
      this.errorSoporte(error, 'detalle');
    } finally {
      if (actual === this.consultaDetalleSoporte) this.cargandoDetalleSoporte.set(false);
    }
  }

  async enviarRespuestaSoporte(): Promise<void> {
    const detalle = this.detalleSoporte();
    if (!detalle || this.enviandoRespuestaSoporte() || detalle.estado === 'resuelta') return;
    const mensaje = this.nuevoMensajeSoporte().trim();
    if (!mensaje || [...mensaje].length > 2000) {
      this.avisoDetalleSoporte.set('El mensaje debe tener entre 1 y 2000 caracteres.');
      return;
    }
    this.enviandoRespuestaSoporte.set(true);
    try {
      await this.soporteApi.responder(detalle.id_solicitud, mensaje);
      this.nuevoMensajeSoporte.set('');
      await this.cargarDetalleSoporte(detalle.id_solicitud);
    } catch (error) { this.errorSoporte(error, 'detalle'); }
    finally { this.enviandoRespuestaSoporte.set(false); }
  }

  volverListaSoporte(): void {
    this.vistaAyuda.set('lista');
    void this.cargarSoporte(this.paginaSoporte().pagina);
  }

  private errorSoporte(error: unknown, destino: 'lista' | 'nueva' | 'detalle'): void {
    if (error instanceof SoporteError && (error.estado === 401 || error.codigo === 'sesion_reemplazada')) {
      this.reiniciarSoporte();
      this.avisoSoporte.set('La sesión cambió o caducó. Inicie sesión para ver sus solicitudes.');
      void this.router.navigateByUrl('/acceso');
      return;
    }
    const texto = error instanceof SoporteError && error.estado === 404 ? 'No se encontró la solicitud.' :
      error instanceof SoporteError && error.codigo === 'solicitud_resuelta' ? 'Esta solicitud está resuelta.' :
      error instanceof SoporteError && (error.codigo === 'transicion_no_permitida' || error.codigo === 'estado_cambiado') ? 'El estado de la solicitud cambió. Vuelva a consultarla.' :
      error instanceof SoporteError && error.estado === 503 ? 'El servicio no está disponible. Reintente la consulta.' :
      error instanceof SoporteError && error.estado === 400 ? 'La solicitud no es válida.' :
      'No se pudo procesar la solicitud. Inténtelo más tarde.';
    if (destino === 'lista') this.avisoSoporte.set(texto);
    else if (destino === 'nueva') this.avisoNuevaSoporte.set(texto);
    else this.avisoDetalleSoporte.set(texto);
  }

  private reiniciarSoporte(): void {
    this.consultaSoporte++;
    this.consultaInformacionAyuda++;
    this.informacionAyuda.set(null);
    this.cargandoInformacionAyuda.set(false);
    this.avisoInformacionAyuda.set('');
    this.busquedaAyuda.set('');
    this.preguntaAbierta.set(null);
    this.consultaDetalleSoporte++;
    this.vistaAyuda.set('lista');
    this.solicitudesSoporte.set([]);
    this.paginaSoporte.set({ pagina: 1, limite: 20, total: 0 });
    this.filtroSoporte.set('');
    this.cargandoSoporte.set(false);
    this.avisoSoporte.set('');
    this.nuevoAsuntoSoporte.set('');
    this.nuevaDescripcionSoporte.set('');
    this.nuevoPedidoSoporte.set('');
    this.enviandoSoporte.set(false);
    this.avisoNuevaSoporte.set('');
    this.resultadoNuevaSoporte.set(null);
    this.detalleSoporte.set(null);
    this.cargandoDetalleSoporte.set(false);
    this.avisoDetalleSoporte.set('');
    this.nuevoMensajeSoporte.set('');
    this.enviandoRespuestaSoporte.set(false);
  }

  verAsistentes(): void {
    if (this.procesando() || this.confirmarCierre()) return;
    this.asistentesApi.sincronizarTitular();
    this.vozDisponible.set(grabacionVozDisponible());
    this.vista.set('asistentes');
  }

  seleccionarAsistente(id: AsistenteId): void {
    if (!ASISTENTES_IDS.includes(id) || this.enviandoAsistente() || this.asistenteActivo() === id) return;
    this.liberarVoz();
    this.conversacionVoz.limpiar();
    this.avisoVoz.set('');
    this.asistenteActivo.set(id);
    this.mensajeAsistente.set('');
    this.avisoAsistente.set('');
  }

  async iniciarGrabacionVoz(): Promise<void> {
    if (this.estadoVoz() !== 'inactivo' || this.enviandoAsistente() || this.conversacionActiva() || !this.vozDisponible()) return;
    const tipo = tipoGrabacionSoportado();
    if (tipo === null) {
      this.vozDisponible.set(false);
      return;
    }
    const actual = ++this.consultaVoz;
    this.avisoVoz.set('');
    this.estadoVoz.set('solicitando');
    let flujo: MediaStream;
    try {
      flujo = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (error) {
      if (actual !== this.consultaVoz) return;
      this.estadoVoz.set('inactivo');
      const nombre = error instanceof Error ? error.name : '';
      this.avisoVoz.set(
        nombre === 'NotAllowedError' || nombre === 'SecurityError'
          ? 'No se concedió el permiso del micrófono. Puede permitirlo en el navegador o escribir su mensaje.' :
        nombre === 'NotFoundError' || nombre === 'OverconstrainedError'
          ? 'No se encontró un micrófono disponible. Puede escribir su mensaje.' :
        'No se pudo acceder al micrófono. Puede escribir su mensaje.');
      return;
    }
    if (actual !== this.consultaVoz) {
      flujo.getTracks().forEach((pista) => pista.stop());
      return;
    }
    let grabador: MediaRecorder;
    try {
      grabador = new MediaRecorder(flujo, { mimeType: tipo });
    } catch {
      flujo.getTracks().forEach((pista) => pista.stop());
      this.estadoVoz.set('inactivo');
      this.avisoVoz.set('No se pudo iniciar la grabación en este dispositivo. Puede escribir su mensaje.');
      return;
    }
    this.flujoVoz = flujo;
    this.grabador = grabador;
    this.fragmentosVoz = [];
    grabador.ondataavailable = (evento: BlobEvent) => {
      if (grabador === this.grabador && evento.data && evento.data.size > 0) this.fragmentosVoz.push(evento.data);
    };
    grabador.onerror = () => {
      if (grabador !== this.grabador) return;
      this.liberarVoz();
      this.avisoVoz.set('Se interrumpió la grabación. Inténtelo de nuevo o escriba su mensaje.');
    };
    grabador.onstop = () => {
      if (grabador === this.grabador) this.finalizarGrabacionVoz(tipo);
    };
    this.segundosVoz.set(0);
    this.inicioVoz = Date.now();
    try {
      grabador.start();
    } catch {
      this.liberarVoz();
      this.avisoVoz.set('No se pudo iniciar la grabación en este dispositivo. Puede escribir su mensaje.');
      return;
    }
    this.estadoVoz.set('grabando');
    this.relojVoz = setInterval(() => {
      const transcurrido = Date.now() - this.inicioVoz;
      this.segundosVoz.set(Math.min(this.limiteVozSegundos, Math.floor(transcurrido / 1000)));
      if (transcurrido >= MAXIMO_DURACION_VOZ_MS) this.detenerGrabacionVoz();
    }, 250);
  }

  detenerGrabacionVoz(): void {
    if (this.estadoVoz() !== 'grabando' || !this.grabador) return;
    const duracion = Math.min(MAXIMO_DURACION_VOZ_MS, Math.max(1, Date.now() - this.inicioVoz));
    this.duracionVozMs.set(duracion);
    if (this.relojVoz) { clearInterval(this.relojVoz); this.relojVoz = null; }
    try {
      if (this.grabador.state !== 'inactive') this.grabador.stop();
      else this.finalizarGrabacionVoz(this.grabador.mimeType);
    } catch {
      this.liberarVoz();
      this.avisoVoz.set('No se pudo detener la grabación. Inténtelo de nuevo.');
    }
  }

  private finalizarGrabacionVoz(tipoElegido: string): void {
    const tipo = this.grabador?.mimeType || tipoElegido;
    const audio = new Blob(this.fragmentosVoz, { type: tipo });
    const duracion = this.duracionVozMs();
    this.liberarVoz();
    if (audio.size === 0) {
      this.avisoVoz.set('No se registró audio. Inténtelo de nuevo.');
      return;
    }
    if (audio.size > MAXIMO_BYTES_AUDIO) {
      this.avisoVoz.set('La grabación supera el tamaño máximo de 5 MB. Grabe un mensaje más corto.');
      return;
    }
    this.grabacionVoz = audio;
    this.duracionVozMs.set(duracion);
    this.segundosVoz.set(Math.floor(duracion / 1000));
    this.urlVoz.set(URL.createObjectURL(audio));
    this.estadoVoz.set('grabado');
  }

  descartarVoz(): void {
    this.liberarVoz();
    this.avisoVoz.set('');
  }

  pedirConfirmacionVoz(): void {
    if (this.estadoVoz() !== 'grabado' || !this.grabacionVoz || this.enviandoAsistente()) return;
    this.confirmandoVoz.set(true);
  }

  cancelarConfirmacionVoz(): void {
    this.confirmandoVoz.set(false);
  }

  async enviarVoz(): Promise<void> {
    if (!this.confirmandoVoz() || this.enviandoAsistente()) return;
    const audio = this.grabacionVoz;
    const duracion = this.duracionVozMs();
    this.confirmandoVoz.set(false);
    if (this.estadoVoz() !== 'grabado' || !audio) return;
    if (audio.size > MAXIMO_BYTES_AUDIO) {
      this.avisoVoz.set('La grabación supera el tamaño máximo de 5 MB. Grabe un mensaje más corto.');
      return;
    }
    const actual = ++this.consultaAsistente;
    const sujeto = this.sesion.sujeto;
    this.avisoAsistente.set('');
    try {
      await this.asistentesApi.enviarVoz(this.asistenteActivo(), audio, duracion);
      if (actual !== this.consultaAsistente || sujeto !== this.sesion.sujeto) return;
      this.liberarVoz();
    } catch (error) {
      if (actual !== this.consultaAsistente) return;
      this.errorAsistente(error);
    }
  }

  private liberarVoz(): void {
    this.consultaVoz++;
    if (this.relojVoz) { clearInterval(this.relojVoz); this.relojVoz = null; }
    const grabador = this.grabador;
    this.grabador = null;
    if (grabador) {
      grabador.ondataavailable = null;
      grabador.onstop = null;
      grabador.onerror = null;
      try { if (grabador.state !== 'inactive') grabador.stop(); } catch { this.fragmentosVoz = []; }
    }
    this.flujoVoz?.getTracks().forEach((pista) => pista.stop());
    this.flujoVoz = null;
    this.fragmentosVoz = [];
    this.grabacionVoz = null;
    const url = this.urlVoz();
    if (url) URL.revokeObjectURL(url);
    this.urlVoz.set(null);
    this.confirmandoVoz.set(false);
    this.estadoVoz.set('inactivo');
    this.segundosVoz.set(0);
    this.duracionVozMs.set(0);
  }

  async iniciarConversacionVoz(): Promise<void> {
    if (this.enviandoAsistente() || this.conversacionActiva() || this.estadoVoz() !== 'inactivo') return;
    this.liberarVoz();
    await this.conversacionVoz.iniciar(this.asistenteActivo());
  }

  finalizarConversacionVoz(): void {
    void this.conversacionVoz.finalizar();
  }

  async enviarAsistente(): Promise<void> {
    if (this.enviandoAsistente()) return;
    const mensaje = this.mensajeAsistente();
    if (!mensajeAsistenteValido(mensaje)) {
      this.avisoAsistente.set(`El mensaje debe tener entre 1 y ${LIMITE_MENSAJE_ASISTENTE} caracteres y no puede contener saltos de línea.`);
      return;
    }
    const actual = ++this.consultaAsistente;
    const sujeto = this.sesion.sujeto;
    this.avisoAsistente.set('');
    try {
      await this.asistentesApi.consultar(this.asistenteActivo(), mensaje);
      if (actual !== this.consultaAsistente || sujeto !== this.sesion.sujeto) return;
      this.mensajeAsistente.set('');
    } catch (error) {
      if (actual !== this.consultaAsistente) return;
      this.errorAsistente(error);
    }
  }

  crearSolicitudDesdeAsistente(): void {
    if (this.procesando() || this.confirmarCierre() || this.enviandoSoporte()) return;
    this.vista.set('ayuda');
    this.abrirNuevaSolicitud();
  }

  private errorAsistente(error: unknown): void {
    if (error instanceof AsistenteError && (error.estado === 401 || error.codigo === 'sesion_reemplazada')) {
      this.reiniciarAsistentes();
      this.avisoAsistente.set('La sesión cambió o caducó. Inicie sesión para usar los asistentes.');
      void this.router.navigateByUrl('/acceso');
      return;
    }
    const espera = error instanceof AsistenteError ? error.esperaSegundos : null;
    const tiempo = espera !== null ? ` Podrá volver a intentarlo en ${espera} ${espera === 1 ? 'segundo' : 'segundos'}.` : '';
    this.avisoAsistente.set(
      error instanceof AsistenteError && error.estado === 413 && error.codigo === 'audio_demasiado_grande'
        ? 'La grabación supera el tamaño máximo de 5 MB. Grabe un mensaje más corto.' :
      error instanceof AsistenteError && error.estado === 415
        ? 'El formato de audio no es admitido. Escriba su mensaje o grabe de nuevo.' :
      error instanceof AsistenteError && error.estado === 422 && error.codigo === 'duracion_excedida'
        ? 'La grabación supera los 60 segundos. Grabe un mensaje más corto.' :
      error instanceof AsistenteError && error.estado === 422
        ? 'No se pudo entender el mensaje de voz. Grabe de nuevo con voz clara o escriba su mensaje.' :
      error instanceof AsistenteError && error.estado === 409 && error.codigo === 'fuera_de_dominio'
        ? 'Esa consulta está fuera del ámbito de este asistente. Reformúlela o elija otro asistente.' :
      error instanceof AsistenteError && error.estado === 429 && error.codigo === 'presupuesto_agotado'
        ? `El asistente alcanzó su límite de uso por ahora.${tiempo || ' Inténtelo más tarde.'}` :
      error instanceof AsistenteError && error.estado === 429
        ? `Ha enviado demasiadas consultas.${tiempo || ' Espere un momento antes de volver a intentarlo.'}` :
      error instanceof AsistenteError && error.estado === 503 && error.codigo === 'asistente_no_configurado'
        ? 'El asistente aún no está disponible.' :
      error instanceof AsistenteError && error.estado === 503
        ? 'El servicio no está disponible. Reintente la consulta.' :
      error instanceof AsistenteError && error.estado === 403
        ? 'Su sesión no tiene permiso para usar los asistentes.' :
      error instanceof AsistenteError && (error.estado === 400 || error.estado === 413)
        ? 'El mensaje no es válido.' :
      error instanceof AsistenteError && error.estado === 0 && error.codigo === 'sin_conexion'
        ? 'No hay conexión con el servicio. Inténtelo de nuevo.' :
      'No se pudo consultar al asistente. Inténtelo más tarde.');
  }

  private reiniciarAsistentes(): void {
    this.consultaAsistente++;
    this.liberarVoz();
    this.conversacionVoz.limpiar();
    this.avisoVoz.set('');
    this.asistentesApi.limpiar();
    this.asistenteActivo.set('aac-001');
    this.mensajeAsistente.set('');
    this.avisoAsistente.set('');
  }

  /** Pulsar de nuevo el orden activo vuelve al orden original. */
  ordenar(sentido: 'precio-asc' | 'precio-desc'): void {
    this.orden.set(this.orden() === sentido ? 'original' : sentido);
    void this.cargar(this.texto);
  }

  alternarSoloDisponibles(): void {
    this.soloDisponibles.set(!this.soloDisponibles());
    void this.cargar(this.texto);
  }

  seleccionarCategoriaPublica(id: string | null): void {
    if (this.categoriaId() === id) return;
    this.categoriaId.set(id);
    void this.cargar(this.texto);
  }

  async cargarCategorias(): Promise<void> {
    if (this.cargandoCategorias()) return;
    const actual = ++this.consultaCategorias;
    const sujeto = this.sesion.sujeto;
    this.cargandoCategorias.set(true);
    this.avisoCategorias.set('');
    try {
      const categorias = await this.catalogoPublico.listarCategorias();
      if (actual !== this.consultaCategorias || sujeto !== this.sesion.sujeto) return;
      if (JSON.stringify(categorias) !== JSON.stringify(this.categoriasPublicas())) this.categoriasPublicas.set(categorias);
      if (this.categoriaId() && !categorias.some((c) => c.id_categoria === this.categoriaId())) {
        this.categoriaId.set(null);
        void this.cargar(this.texto, false, this.estado() === 'listo');
      }
    } catch {
      if (actual === this.consultaCategorias && sujeto === this.sesion.sujeto)
        this.avisoCategorias.set('No se pudieron cargar las categorías.');
    } finally { if (actual === this.consultaCategorias) this.cargandoCategorias.set(false); }
  }

  buscarConRebote(texto: string): void {
    this.busquedaCatalogo.set(texto);
    if (this.busquedaTimer) clearTimeout(this.busquedaTimer);
    this.busquedaTimer = setTimeout(() => {
      this.busquedaTimer = null;
      void this.cargar(texto);
    }, 350);
  }

  buscarInmediato(texto: string): void {
    this.busquedaCatalogo.set(texto);
    if (this.busquedaTimer) { clearTimeout(this.busquedaTimer); this.busquedaTimer = null; }
    void this.cargar(texto);
  }

  verMasProductos(): void {
    if (this.estado() === 'cargando' || this.productos().length >= this.totalCatalogo()) return;
    void this.cargar(this.texto, true);
  }

  /** Al abrir el carrito se revalida cada línea contra el servidor para retirar lo desactivado (RF-028). */
  verCarrito(): void {
    if (this.procesando()) return;
    this.verificarVigenciaCarrito();
    this.vista.set('carrito');
    void this.revalidarCarrito();
  }

  async seleccionarModalidad(modalidad: 'retiro' | 'domicilio'): Promise<void> {
    if (this.procesando() || this.guardada && this.guardada.fase !== 'sin_enviar') return;
    this.modalidad.set(modalidad);
    this.direccionElegida.set('');
    this.avisoDirecciones.set('');
    this.creandoDireccion.set(false);
    if (modalidad === 'domicilio') await this.cargarDirecciones();
  }

  abrirDireccionRapida(): void {
    if (this.procesando() || this.cargandoDirecciones() || this.guardada && this.guardada.fase !== 'sin_enviar') return;
    this.creandoDireccion.set(true);
  }

  async direccionCreada(nueva: Direccion): Promise<void> {
    this.creandoDireccion.set(false);
    await this.cargarDirecciones();
    let lista = this.direcciones();
    if (!lista.some((d) => String(d.id_direccion) === String(nueva.id_direccion))) {
      lista = [...lista, nueva];
      this.direcciones.set(lista);
    }
    if (nueva.latitud !== null && nueva.longitud !== null) this.direccionElegida.set(String(nueva.id_direccion));
    this.avisoDirecciones.set('Dirección guardada y seleccionada para la entrega.');
  }

  direccionRapidaSesionVencida(): void {
    this.creandoDireccion.set(false);
    this.problema(new PedidoError(401, 'sesion_no_valida'), 'carrito');
  }

  elegirRetiro(): void {
    if (this.procesando() || this.guardada && this.guardada.fase !== 'sin_enviar') return;
    void this.seleccionarModalidad('retiro');
    this.verCarrito();
  }

  async cargarDirecciones(): Promise<void> {
    if (this.cargandoDirecciones() || this.procesando()) return;
    this.cargandoDirecciones.set(true);
    this.avisoDirecciones.set('');
    try {
      const lista = await this.direccionesApi.listar();
      this.direcciones.set(lista);
      if (!lista.some((d) => String(d.id_direccion) === this.direccionElegida() && d.latitud !== null && d.longitud !== null)) {
        this.direccionElegida.set('');
      }
    } catch (error) {
      this.direcciones.set([]);
      this.direccionElegida.set('');
      if (error instanceof DireccionError && error.estado === 401) this.problema(new PedidoError(401, 'sesion_no_valida'), 'carrito');
      else this.avisoDirecciones.set('No se pudieron cargar las direcciones. Reintenta o elige retiro.');
    } finally { this.cargandoDirecciones.set(false); }
  }

  editarDireccionEntrega(): void {
    if (this.procesando()) return;
    void this.router.navigateByUrl('/cuenta');
  }

  imagenDe(p: Producto): string | null {
    if (!p.imagenUrl) return null;
    try { return imagenBackendUrl(p.imagenUrl); }
    catch { return null; }
  }

  private convertirProducto(p: ProductoPublico): Producto {
    return {
      id: Number(p.id_producto),
      nombre: p.nombre,
      marca: p.marca,
      descripcion: p.descripcion,
      categoria: p.categoria,
      idCategoria: p.id_categoria,
      presentacion: p.presentacion,
      precio: Number(p.precio),
      disponible: p.disponible,
      stock: p.stock_maximo_compra,
      imagenUrl: p.imagen_url,
    };
  }

  async cargarDestacados(): Promise<void> {
    const actual = ++this.consultaDestacados;
    const sujeto = this.sesion.sujeto;
    try {
      const productos = await this.catalogoPublico.listarDestacados();
      if (actual === this.consultaDestacados && sujeto === this.sesion.sujeto) {
        const convertidos = productos.map((p) => this.convertirProducto(p));
        if (JSON.stringify(convertidos) !== JSON.stringify(this.destacados())) this.destacados.set(convertidos);
      }
    } catch {
      if (actual === this.consultaDestacados && sujeto === this.sesion.sujeto && !this.destacados().length) this.destacados.set([]);
    }
  }

  async cargar(texto = this.texto, agregarPagina = false, enSegundoPlano = false, conservarPaginas = false): Promise<void> {
    this.texto = texto;
    if (!enSegundoPlano) this.busquedaCatalogo.set(texto);
    const actual = ++this.solicitud;
    const sujeto = this.sesion.sujeto;
    const pagina = agregarPagina ? this.paginaCatalogo() + 1 : 1;
    if (!enSegundoPlano) this.estado.set('cargando');
    this.avisoCatalogo.set('');
    try {
      const filtros = {
        ...(texto ? { q: texto } : {}),
        ...(this.categoriaId() ? { categoria: this.categoriaId()! } : {}),
        ...(this.soloDisponibles() ? { disponible: true } : {}),
        ...(this.orden() !== 'original' ? { orden: this.orden() === 'precio-asc' ? 'precio_asc' as const : 'precio_desc' as const } : {}),
      };
      let respuesta = await this.catalogoPublico.listarProductos({ ...filtros, pagina, limite: 20 });
      const lista = [...respuesta.datos];
      let ultimaPagina = respuesta.paginacion.pagina;
      if (conservarPaginas && !agregarPagina) {
        const hasta = Math.min(this.paginaCatalogo(), Math.ceil(respuesta.paginacion.total / 20));
        while (ultimaPagina < hasta) {
          if (actual !== this.solicitud || sujeto !== this.sesion.sujeto) return;
          respuesta = await this.catalogoPublico.listarProductos({ ...filtros, pagina: ++ultimaPagina, limite: 20 });
          lista.push(...respuesta.datos);
        }
      }
      if (actual !== this.solicitud || sujeto !== this.sesion.sujeto) return;
      const convertidos = lista.map((p) => this.convertirProducto(p));
      const siguientes = agregarPagina ? [...this.productos(), ...convertidos] : convertidos;
      if (JSON.stringify(siguientes) !== JSON.stringify(this.productos())) this.productos.set(siguientes);
      this.paginaCatalogo.set(ultimaPagina);
      this.totalCatalogo.set(respuesta.paginacion.total);
      this.estado.set('listo');
    } catch (error) {
      if (actual !== this.solicitud || sujeto !== this.sesion.sujeto) return;
      const mensaje = error instanceof CatalogoError && error.estado === 400 ? 'Búsqueda no válida: use solo letras y números (máximo 40).' :
        error instanceof CatalogoError ? `El servicio respondió con error ${error.estado}.` : 'No se pudo conectar con el servicio.';
      if (enSegundoPlano) this.avisoCatalogo.set(`${mensaje} Se muestran los últimos datos cargados.`);
      else this.fallar(mensaje);
    }
  }

  cantidadDe(id: number): number {
    return this.carrito().find((l) => l.producto.id === id)?.cantidad ?? 0;
  }

  /** Suma o resta unidades sin superar las existencias ni agregar agotados (RF-028, RF-040 a RF-042). */
  cambiar(producto: Producto, delta: number): void {
    const vencido = this.verificarVigenciaCarrito();
    if (this.procesando() || !producto.disponible || !Number.isSafeInteger(producto.stock) ||
        !Number.isFinite(producto.precio) || producto.precio < 0) return;
    const cantidad = Math.max(0, Math.min(producto.stock, this.cantidadDe(producto.id) + delta));
    if (cantidad === this.cantidadDe(producto.id)) return;
    const resto = this.carrito().filter((l) => l.producto.id !== producto.id);
    const indice = this.carrito().findIndex((l) => l.producto.id === producto.id);
    if (cantidad > 0) resto.splice(indice < 0 ? resto.length : indice, 0, { producto, cantidad });
    this.carrito.set(resto);
    this.persistirCarrito();
    if (vencido && !this.avisoCarrito()) this.avisoCarrito.set('El carrito anterior venció tras 24 horas. Se inició uno nuevo.');
  }

  eliminar(id: number): void {
    this.verificarVigenciaCarrito();
    if (!this.cantidadDe(id)) return;
    this.carrito.set(this.carrito().filter((l) => l.producto.id !== id));
    this.persistirCarrito();
  }

  vaciar(): void {
    this.verificarVigenciaCarrito();
    if (!this.carrito().length) return;
    this.carrito.set([]);
    this.persistirCarrito();
  }

  private persistirCarrito(): void {
    this.carritoRecuperado = true;
    this.modificacionCarrito = Date.now();
    const guardado = this.carritoLocal.guardar(this.sesion.sujeto, this.carrito().map((l) =>
      ({ id_producto: l.producto.id, cantidad: l.cantidad })), this.modificacionCarrito);
    this.avisoCarrito.set(guardado ? '' : 'No se pudo guardar el carrito en este dispositivo. Se perderá al cerrar la página.');
  }

  private verificarVigenciaCarrito(): boolean {
    const fecha = this.modificacionCarrito;
    if (fecha === null || Date.now() >= fecha && Date.now() - fecha < 24 * 60 * 60 * 1000) return false;
    this.carritoLocal.limpiar(this.sesion.sujeto);
    this.carrito.set([]);
    this.modificacionCarrito = null;
    this.avisoCarrito.set('El carrito guardado venció tras 24 horas y se descartó.');
    return true;
  }

  private limpiarCarritoFinalizado(): void {
    this.carrito.set([]);
    this.modificacionCarrito = null;
    this.carritoRecuperado = true;
    if (!this.carritoLocal.limpiar(this.sesion.sujeto))
      this.avisoCarrito.set('No se pudo borrar el carrito guardado de este dispositivo.');
    else this.avisoCarrito.set('');
    this.reiniciarPagoBancaMovil();
  }

  private reiniciarPagoBancaMovil(): void {
    this.consultaDatosBancarios++;
    this.cancelarPreparacionComprobante();
    if (this.previsualizacionComprobante()) URL.revokeObjectURL(this.previsualizacionComprobante()!);
    this.metodoPago.set('efectivo');
    this.datosBancarios.set(null);
    this.cargandoDatosBancarios.set(false);
    this.avisoDatosBancarios.set('');
    this.avisoCopiado.set('');
    this.referenciaPago.set('');
    this.comprobante.set(null);
    this.previsualizacionComprobante.set(null);
    this.avisoComprobante.set('');
    this.mostrarAmpliado.set(false);
  }

  private actualizarReloj(cotizacion: Cotizacion): void {
    if (this.reloj) clearInterval(this.reloj);
    this.instanteCotizacion = performance.now();
    this.vigenciaInicial = Math.max(0, Date.parse(cotizacion.vigente_hasta) - Date.parse(cotizacion.hora_servidor));
    const actualizar = () => this.segundos.set(Math.max(0, Math.ceil((this.vigenciaInicial - (performance.now() - this.instanteCotizacion)) / 1000)));
    actualizar();
    this.reloj = setInterval(actualizar, 1000);
  }

  private async aplicar(resultado: ResultadoCotizacion): Promise<void> {
    if ('pedido_existente' in resultado) {
      // E17 identifica la compra y E3 obtiene su estado y pago actuales, solo del titular.
      const detalle = await this.pedidos.detalle(resultado.pedido_existente.id_pedido);
      this.pedido.set(detalle);
      this.idempotente.set(true);
      this.vista.set('exito');
      this.limpiarCarritoFinalizado();
      if (this.guardada && this.sesion.sujeto) {
        if (this.guardada.cotizacion) this.guardar({ ...this.guardada, fase: 'enviado', id_pedido: detalle.id_pedido });
        else {
          // El marcador mínimo ya quedó resuelto por E3; no convertirlo en un estado enviado incompleto.
          this.compra.eliminar(this.sesion.sujeto);
          this.guardada = null;
        }
      }
      return;
    }
    const previa = this.guardada;
    const incierta = previa?.fase === 'enviando' || previa?.fase === 'resultado_desconocido';
    if (incierta) {
      const idAnterior = previa.cotizacion?.id_cotizacion ?? this.cargaAnterior(previa.token ?? '').id_cotizacion;
      if (resultado.cotizacion.identidad_compra !== 'heredada' || resultado.cotizacion.id_cotizacion !== idAnterior) {
        throw new Error('identidad_no_conservada');
      }
    }
    this.cotizacion.set(resultado.cotizacion);
    this.modalidad.set(resultado.cotizacion.modalidad_entrega);
    this.direccionElegida.set(resultado.cotizacion.id_direccion ?? '');
    this.actualizarReloj(resultado.cotizacion);
    this.pedido.set(null);
    this.guardar({ fase: incierta ? 'resultado_desconocido' : 'sin_enviar',
      cotizacion: resultado.cotizacion, observaciones: previa?.observaciones ?? '' });
    this.identidadRevisada = Boolean(incierta);
    this.avisoCompra.set(resultado.cotizacion.identidad_compra === 'nueva'
      ? 'Los productos cambiaron: esta cotización corresponde a una compra nueva.' : '');
    this.vista.set('resumen');
  }

  private guardar(estado: CompraGuardada): void {
    const sujeto = this.sesion.sujeto;
    if (!sujeto) throw new Error('sesion_no_valida');
    this.compra.guardar(sujeto, estado);
    this.guardada = estado;
  }

  /** La carga del token firmado NO está cifrada: incluye titular, líneas e importes.
   * Se extraen solo pistas estructurales para E17; Backend verifica firma y titular.
   */
  private cargaAnterior(token: string): { id_cotizacion: string; detalles: { id_producto: string; cantidad: number }[];
    entrega?: { modalidad_entrega: 'domicilio'; id_direccion: string } } {
    try {
      const partes = token.split('.');
      if (partes.length !== 2 || token.length > 8000) throw new Error('token_no_valido');
      const carga = JSON.parse(atob(partes[0].replace(/-/g, '+').replace(/_/g, '/'))) as {
        id_cotizacion?: unknown; lineas?: { id_producto?: unknown; cantidad?: unknown }[];
        modalidad_entrega?: unknown; id_direccion?: unknown;
      };
      if (typeof carga.id_cotizacion !== 'string' || !Array.isArray(carga.lineas) ||
          carga.lineas.length < 1 || carga.lineas.length > 50 ||
          !carga.lineas.every((l) => typeof l.id_producto === 'string' && /^[1-9]\d{0,18}$/.test(l.id_producto) &&
            Number.isSafeInteger(l.cantidad) && Number(l.cantidad) >= 1 && Number(l.cantidad) <= 999)) {
        throw new Error('carga_no_valida');
      }
      if (carga.modalidad_entrega === 'domicilio' &&
          !(typeof carga.id_direccion === 'string' && /^[1-9]\d{0,18}$/.test(carga.id_direccion))) throw new Error('direccion_no_recuperable');
      return { id_cotizacion: carga.id_cotizacion,
        detalles: carga.lineas as { id_producto: string; cantidad: number }[],
        ...(carga.modalidad_entrega === 'domicilio' ? { entrega: { modalidad_entrega: 'domicilio' as const, id_direccion: carga.id_direccion as string } } : {}) };
    } catch { throw new Error('estado_no_recuperable'); }
  }

  async cotizar(revisarAnterior = false): Promise<void> {
    if (this.procesando()) return;
    if (!revisarAnterior) { this.verificarVigenciaCarrito(); this.reiniciarPagoBancaMovil(); }
    if (this.comprobandoReciente() && !revisarAnterior) {
      this.avisoReciente.set('Comprobando pedidos propios recientes antes de cotizar…');
      return;
    }
    if (!revisarAnterior && this.guardada && this.guardada.fase !== 'sin_enviar') {
      this.vista.set('incierto');
      this.avisoCompra.set('Consulta la compra anterior antes de iniciar otra.');
      return;
    }
    if (!revisarAnterior && this.vista() === 'carrito') await this.revalidarCarrito();
    const detalles = this.carrito().map((l) => ({ id_producto: String(l.producto.id), cantidad: l.cantidad }));
    let entrega: { modalidad_entrega: 'domicilio'; id_direccion: string } | undefined;
    if (revisarAnterior && this.guardada) {
      // La consulta de resolución conserva las líneas originales, incluso si cambió el carrito.
      let resultado: { id_producto: string; cantidad: number }[];
      try {
        const previa = this.guardada.cotizacion;
        const carga = this.cargaAnterior(previa?.token ?? this.guardada.token ?? '');
        resultado = previa?.detalles.map((l) => ({ id_producto: l.id_producto, cantidad: l.cantidad })) ?? carga.detalles;
        entrega = previa?.modalidad_entrega === 'domicilio' && previa.id_direccion
          ? { modalidad_entrega: 'domicilio', id_direccion: previa.id_direccion } : carga.entrega;
      } catch { this.vista.set('incierto'); this.avisoCompra.set('La compra anterior no se puede recuperar. No se enviará otra.'); return; }
      detalles.splice(0, detalles.length, ...resultado);
    }
    if (!revisarAnterior && this.modalidad() === 'domicilio') {
      const direccion = this.direccionSeleccionada();
      if (!direccion || direccion.latitud === null || direccion.longitud === null) {
        this.avisoDirecciones.set('Seleccione una dirección guardada con ubicación o agregue una aquí.');
        return;
      }
      entrega = { modalidad_entrega: 'domicilio', id_direccion: String(direccion.id_direccion) };
    }
    if (!detalles.length) { this.mostrarError('Agrega productos antes de cotizar.', 'carrito'); return; }
    this.procesando.set(true);
    try {
      const anterior = this.guardada?.cotizacion?.token ?? this.guardada?.token;
      const resultado = entrega
        ? await this.pedidos.cotizar(detalles, anterior, entrega)
        : await this.pedidos.cotizar(detalles, anterior);
      await this.aplicar(resultado);
    } catch (error) {
      if (error instanceof PedidoError) this.problema(error, revisarAnterior ? 'consultar' : 'carrito');
      else {
        this.vista.set('incierto');
        this.avisoCompra.set('El almacenamiento de la sesión no está disponible. No se enviará un pedido.');
      }
    } finally { this.procesando.set(false); }
  }

  continuar(siguiente: 'retiro' | 'domicilio' | 'pago' | 'revision'): void {
    if (this.segundos() === 0) { this.mostrarError('La cotización caducó. Actualiza precios y cotiza de nuevo.', 'recotizar'); return; }
    this.vista.set(siguiente);
  }

  async registrar(): Promise<void> {
    if (this.procesando() || this.vista() !== 'revision') return;
    const cotizacion = this.cotizacion();
    if (!cotizacion || !this.sesion.credencial) {
      this.problema(new PedidoError(401, 'sesion_no_valida'), 'consultar');
      return;
    }
    if (!this.guardada || this.guardada.cotizacion?.token !== cotizacion.token ||
        this.guardada.fase === 'enviando' || this.guardada.fase === 'enviado' ||
        (this.guardada.fase === 'resultado_desconocido' && !this.identidadRevisada)) {
      this.vista.set('incierto');
      this.avisoCompra.set('Consulta esta compra con su cotización anterior antes de repetir el envío.');
      return;
    }
    if (this.segundos() === 0) { this.mostrarError('La cotización caducó. Actualiza precios y cotiza de nuevo.', 'recotizar'); return; }
    if (/[\p{Cc}]/u.test(this.observaciones()) || [...this.observaciones()].length > 500) {
      this.mostrarError('Las observaciones deben tener hasta 500 caracteres, sin caracteres de control.', 'revision'); return;
    }
    const comprobante = this.comprobante();
    if (this.metodoPago() === 'banca_movil' && (!this.referenciaValida() || !comprobante || this.preparandoComprobante())) return;
    this.procesando.set(true);
    this.identidadRevisada = false;
    try {
      // Se registra el envío en memoria antes de llamar E1; nunca hay cola offline.
      this.guardar({ cotizacion, fase: 'enviando', observaciones: this.observaciones() });
      this.vista.set('enviando');
      const resultado = this.metodoPago() === 'banca_movil' && comprobante
        ? await this.pedidos.registrarBancaMovil(cotizacion, this.observaciones(), this.referenciaPago(), comprobante)
        : await this.pedidos.registrar(cotizacion, this.observaciones());
      this.pedido.set(resultado.pedido);
      this.idempotente.set(resultado.idempotente);
      this.guardar({ cotizacion, fase: 'enviado', observaciones: this.observaciones(), id_pedido: resultado.pedido.id_pedido });
      this.vista.set('exito');
      this.limpiarCarritoFinalizado();
      // E1 ya confirmó el registro; si E3 todavía no responde, mantenemos únicamente el acuse real de E1.
      try { this.pedido.set(await this.pedidos.detalle(resultado.pedido.id_pedido)); }
      catch (error) {
        // E1 respondió, pero una sesión invalidada en E3 ya no autoriza mostrar el detalle.
        if (error instanceof PedidoError && (error.estado === 401 || error.codigo === 'sesion_reemplazada')) this.problema(error, 'consultar');
      }
    } catch (error) {
      if (error instanceof PedidoError && error.codigo === 'sesion_reemplazada') {
        this.problema(error, 'carrito');
        return;
      }
      if (error instanceof PedidoError && (error.estado === 0 || error.estado === 503)) {
        try { this.guardar({ cotizacion, fase: 'resultado_desconocido', observaciones: this.observaciones() }); } catch { /* Se mantiene el bloqueo local. */ }
        this.vista.set('incierto');
        this.avisoCompra.set('No sabemos si se registró el pedido. Consulta antes de intentar otra compra; no hay cola offline.');
      } else if (error instanceof PedidoError) {
        // La identidad de la compra no se libera hasta recibir un rechazo HTTP definitivo (DP-31).
        try { this.guardar({ cotizacion, fase: 'sin_enviar', observaciones: this.observaciones() }); }
        catch { /* Se conserva enviando. */ this.vista.set('incierto'); this.avisoCompra.set('No se pudo conservar el estado de la compra. No la repitas sin consultar al servidor.'); return; }
        this.problema(error, 'carrito');
      } else {
        this.vista.set('incierto');
        this.avisoCompra.set('No se pudo conservar el estado de la compra. No la repitas sin consultar al servidor.');
      }
    } finally { this.procesando.set(false); }
  }

  private mostrarError(mensaje: string, accion: 'carrito' | 'recotizar' | 'consultar' | 'acceso' | 'revision'): void {
    this.avisoCompra.set(mensaje);
    this.accionError.set(accion);
    this.vista.set('error');
  }

  private problema(error: unknown, porDefecto: 'carrito' | 'consultar' | 'revision'): void {
    if (!(error instanceof PedidoError)) { this.mostrarError('No se pudo procesar la respuesta. Inténtalo más tarde.', porDefecto); return; }
    if (error.codigo === 'sesion_reemplazada') {
      // Nunca guardar la cotización anterior bajo la cuenta nueva ni mostrar pedidos ajenos.
      this.guardada = null;
      this.cotizacion.set(null);
      this.pedido.set(null);
      this.observaciones.set('');
      this.carrito.set([]);
      this.identidadRevisada = false;
      this.reiniciarPagoBancaMovil();
      this.reiniciarNotificaciones();
      this.reiniciarSoporte();
      this.vista.set('catalogo');
      this.avisoReciente.set('La sesión cambió. Consulta tus pedidos antes de iniciar otra compra.');
      return;
    }
    // E17, E1, E2 y E3 comparten esta salida: reducir ANTES de ofrecer acceso o navegar.
    if (error.estado === 401 && !this.reducirEstadoDeSesion()) return;
    const consulta = ++this.consultaContactoEdad;
    this.contactoEdad.set(null);
    if (error.codigo === 'edad_no_verificada') {
      void this.pedidos.contactoNegocio().then((contacto) => {
        if (consulta === this.consultaContactoEdad && (contacto.direccion || contacto.telefono)) this.contactoEdad.set(contacto);
      }, () => undefined);
    }
    const codigos: Record<string, string> = {
      entrada_invalida: 'La solicitud no es válida. Revisa los productos y vuelve a cotizar.',
      sesion_no_valida: 'La sesión venció. Inicia sesión para continuar.',
      sin_permiso: 'Tu cuenta no tiene permiso para registrar este pedido.',
      fuera_de_horario: 'El local está fuera de horario. No se registró el pedido.',
      horario_no_configurado: 'El horario no está disponible. No se registró el pedido.',
      cobertura_no_configurada: 'Domicilio no está disponible por falta de cobertura configurada. Puede elegir retiro.',
      fuera_de_cobertura: 'La dirección está fuera de la cobertura autorizada para domicilio. Elija retiro u otra dirección.',
      direccion_sin_ubicacion: 'La dirección no tiene ubicación. Edítela en Mi cuenta o elija retiro.',
      producto_no_disponible: 'Un producto ya no está disponible. Actualiza el carrito y cotiza de nuevo.',
      stock_insuficiente: 'No hay existencias suficientes. Revisa el carrito y vuelve a cotizar.',
      cotizacion_caducada: 'La cotización caducó. Actualiza precios y cotiza de nuevo.',
      precio_cambiado: 'El total no coincide con la cotización. Actualiza precios y cotiza de nuevo.',
      conflicto_idempotencia: 'Esta cotización ya se usó con otros datos. Consulta la compra antes de continuar.',
      telefono_no_valido: 'El teléfono del perfil falta o no es válido. Actualízalo desde Perfil cuando esté disponible.',
      edad_no_verificada: MENSAJE_EDAD_NO_VERIFICADA,
      cotizacion_invalida: 'No se pudo validar la cotización. Vuelve a cotizar.',
      total_no_valido: 'El total no es válido. Vuelve a cotizar.',
      demasiados_intentos: 'Demasiados intentos. Espera antes de volver a consultar.',
      no_disponible: 'El servicio no está disponible. Consulta el estado antes de repetir el envío.',
      conflicto_concurrencia: 'El servicio está ocupado. Consulta el estado antes de repetir el envío.',
      sin_conexion: 'Sin conexión. No se guardó ninguna compra para enviar después.',
      archivo_demasiado_grande: 'El comprobante supera el tamaño máximo de 5 MB. Consulta el estado del pedido antes de intentarlo de nuevo.',
      tipo_archivo_no_permitido: 'El comprobante no tiene un formato permitido (JPEG, PNG o PDF). Consulta el estado del pedido antes de intentarlo de nuevo.',
      comprobante_requerido: 'Falta el comprobante de la transferencia. Consulta el estado del pedido antes de intentarlo de nuevo.',
      metodo_pago_no_habilitado: 'La banca móvil no está habilitada en este momento. Consulta el estado del pedido o elige efectivo.',
    };
    const accion = error.estado === 401 ? 'acceso' :
      ['cotizacion_caducada', 'precio_cambiado', 'cotizacion_invalida'].includes(error.codigo) ? 'recotizar' :
      error.codigo === 'conflicto_idempotencia' ? 'consultar' : porDefecto;
    const corregirCarrito = ['entrada_invalida', 'producto_no_disponible', 'stock_insuficiente', 'edad_no_verificada', 'telefono_no_valido'];
    const mensaje = error.codigo === 'horario_no_configurado' && (this.cotizacion()?.modalidad_entrega === 'domicilio' || this.modalidad() === 'domicilio')
      ? 'Domicilio no está disponible por falta de horario configurado. Puede elegir retiro.'
      : codigos[error.codigo] ?? 'No se pudo registrar el pedido. Consulta antes de repetir.';
    this.mostrarError(mensaje, corregirCarrito.includes(error.codigo) ? 'carrito' : accion);
  }

  async resolverCompra(): Promise<void> {
    if (!this.guardada || this.procesando()) return;
    this.vista.set('incierto');
    this.avisoCompra.set('Consultando el resultado en el servidor…');
    try {
      if (this.guardada.id_pedido) {
        const detalle = await this.pedidos.detalle(this.guardada.id_pedido);
        this.pedido.set(detalle);
        this.idempotente.set(true);
        this.vista.set('exito');
        this.limpiarCarritoFinalizado();
        return;
      }
      // E2 confirma que la lista propia está disponible; no se confunde otra compra de la lista con esta.
      await this.pedidos.listar();
      // E17 identifica inequívocamente la compra por su token anterior; después E3 confirma su detalle.
      await this.cotizar(true);
    } catch (error) { this.problema(error, 'consultar'); }
  }

  async nuevaCompra(): Promise<void> {
    if (this.procesando() || this.vista() !== 'exito') return;
    try {
      const sujeto = this.sesion.sujeto;
      if (!sujeto) return;
      this.compra.eliminar(sujeto);
      this.guardada = null;
      this.cotizacion.set(null);
      this.carrito.set([]);
      this.limpiarCarritoFinalizado();
      this.verCatalogo();
    } catch { this.avisoCompra.set('No se pudo iniciar otra compra en esta sesión.'); }
  }

  accion(): void {
    switch (this.accionError()) {
      case 'acceso': void this.router.navigateByUrl('/acceso'); break;
      case 'recotizar': void this.cotizar(true); break;
      case 'consultar': void this.resolverCompra(); break;
      case 'revision': this.vista.set('revision'); break;
      default: this.verCarrito();
    }
  }

  // Actualiza precio y existencias de lo que ya está en el carrito a partir de consultas individuales por producto.
  private ajustarCarrito(datos: Producto[]): void {
    const anteriores = this.carrito();
    const productos = new Map(datos.map((p) => [p.id, p]));
    const actualizadas = anteriores.flatMap((l) => {
      const actual = productos.get(l.producto.id);
      if (!actual || !actual.disponible || !Number.isSafeInteger(actual.stock) || actual.stock < 1 ||
          !Number.isFinite(actual.precio) || actual.precio < 0) return [];
      return [{ producto: actual, cantidad: Math.min(l.cantidad, actual.stock) }];
    });
    const cambio = JSON.stringify(actualizadas) !== JSON.stringify(anteriores);
    if (cambio) this.carrito.set(actualizadas);
    if (actualizadas.length !== anteriores.length || actualizadas.some((l, i) =>
        l.producto.id !== anteriores[i].producto.id || l.cantidad !== anteriores[i].cantidad)) {
      this.avisoCarrito.set('Se actualizó el carrito: productos agotados o retirados y cantidades sin stock se ajustaron. Revisa precios y cantidades antes de cotizar.');
      if (this.modificacionCarrito !== null && !this.carritoLocal.guardar(this.sesion.sujeto,
          actualizadas.map((l) => ({ id_producto: l.producto.id, cantidad: l.cantidad })), this.modificacionCarrito))
        this.avisoCarrito.set('Se ajustó el carrito, pero no se pudo guardar el cambio en este dispositivo.');
    } else if (cambio) this.avisoCarrito.set('Los precios o existencias del carrito cambiaron. Revisa el subtotal orientativo antes de cotizar.');
  }

  private async obtenerProductosPorIds(ids: number[]): Promise<Producto[] | null> {
    const productos: Producto[] = [];
    for (const id of ids) {
      try { productos.push(this.convertirProducto(await this.catalogoPublico.obtenerProducto(String(id)))); }
      catch (error) {
        if (!(error instanceof CatalogoError) || error.estado !== 404) return null;
      }
    }
    return productos;
  }

  async revalidarCarrito(): Promise<void> {
    if (this.revalidandoCarrito) return;
    const sujeto = this.sesion.sujeto;
    const lineasAnteriores = this.carrito().map((l) => ({ id: l.producto.id, cantidad: l.cantidad }));
    this.revalidandoCarrito = true;
    try {
      if (!this.carritoRecuperado) {
        this.carritoRecuperado = true;
        const lectura = this.carritoLocal.leer(sujeto);
        this.modificacionCarrito = lectura.modificado_en;
        if (lectura.aviso) this.avisoCarrito.set(lectura.aviso);
        if (!lectura.lineas.length) return;
        const productos = await this.obtenerProductosPorIds(lectura.lineas.map((l) => l.id_producto));
        if (sujeto !== this.sesion.sujeto) return;
        if (productos === null) {
          this.carritoRecuperado = false;
          this.avisoCarrito.set('No se pudo revisar el carrito con el servidor. Vuelva a intentarlo.');
          return;
        }
        if (JSON.stringify(lineasAnteriores) !== JSON.stringify(this.carrito().map((l) => ({ id: l.producto.id, cantidad: l.cantidad })))) return;
        const paraCarrito = productos.map((p) => ({ id: p.id, precio: p.precio, disponible: p.disponible, stock: p.stock }));
        const recuperado = this.carritoLocal.revalidar(lectura.lineas, paraCarrito);
        const porId = new Map(productos.map((p) => [p.id, p]));
        this.carrito.set(recuperado.lineas.flatMap((l) => {
          const producto = porId.get(l.id_producto);
          return producto ? [{ producto, cantidad: l.cantidad }] : [];
        }));
        if (recuperado.ajustadas) {
          this.avisoCarrito.set('Se actualizó el carrito: productos agotados o retirados y cantidades sin stock se ajustaron. Revisa precios y cantidades antes de cotizar.');
          if (!this.carritoLocal.guardar(sujeto, recuperado.lineas, lectura.modificado_en ?? Date.now()))
            this.avisoCarrito.set('Se ajustó el carrito, pero no se pudo guardar el cambio en este dispositivo.');
        } else if (lectura.lineas.length) {
          this.avisoCarrito.set('Carrito recuperado con precios y existencias actuales. Revisa el subtotal orientativo antes de cotizar.');
        }
        return;
      }
      if (!this.carrito().length) return;
      const productos = await this.obtenerProductosPorIds(this.carrito().map((l) => l.producto.id));
      if (sujeto !== this.sesion.sujeto) return;
      if (productos === null) { this.avisoCarrito.set('No se pudo revisar el carrito con el servidor. Vuelva a intentarlo.'); return; }
      if (JSON.stringify(lineasAnteriores) !== JSON.stringify(this.carrito().map((l) => ({ id: l.producto.id, cantidad: l.cantidad })))) return;
      this.ajustarCarrito(productos);
    } finally { this.revalidandoCarrito = false; }
  }

  verDetalleProducto(id: number): void {
    if (this.procesando()) return;
    this.origenDetalleProducto = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.ultimoIdDetalle = id;
    this.detalleProducto.set(null);
    this.avisoDetalleProducto.set('');
    this.vista.set('detalle');
    afterNextRender(() => this.tituloDetalleProducto()?.nativeElement.focus(), { injector: this.injector });
    void this.cargarDetalleProducto(id);
  }

  async cargarDetalleProducto(id: number, enSegundoPlano = false): Promise<void> {
    const actual = ++this.consultaDetalleProducto;
    this.ultimoIdDetalle = id;
    if (!enSegundoPlano) this.cargandoDetalleProducto.set(true);
    if (!enSegundoPlano) this.avisoDetalleProducto.set('');
    try {
      const detalle = await this.catalogoPublico.obtenerProducto(String(id));
      if (actual !== this.consultaDetalleProducto) return;
      const producto = this.convertirProducto(detalle);
      if (JSON.stringify(producto) !== JSON.stringify(this.detalleProducto())) this.detalleProducto.set(producto);
    } catch (error) {
      if (actual !== this.consultaDetalleProducto) return;
      if (!enSegundoPlano || error instanceof CatalogoError && error.estado === 404) this.detalleProducto.set(null);
      this.avisoDetalleProducto.set(error instanceof CatalogoError && error.estado === 404
        ? enSegundoPlano ? 'Este producto ya no está disponible.' : 'Producto no encontrado.'
        : 'No se pudo consultar el producto. Inténtelo de nuevo.');
    } finally {
      if (actual === this.consultaDetalleProducto && !enSegundoPlano) this.cargandoDetalleProducto.set(false);
    }
  }

  volverDelDetalle(): void {
    this.vista.set('catalogo');
    void this.refrescarCatalogo();
    const origen = this.origenDetalleProducto;
    this.origenDetalleProducto = null;
    afterNextRender(() => origen?.focus(), { injector: this.injector });
  }

  private fallar(mensaje: string): void {
    this.mensaje.set(mensaje);
    this.estado.set('error');
  }
}
