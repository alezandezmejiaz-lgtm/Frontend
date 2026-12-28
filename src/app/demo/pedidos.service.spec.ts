import { TestBed } from '@angular/core/testing';
import { PedidosService, PedidoError, type Cotizacion } from './pedidos.service';
import { SesionService } from '../acceso/sesion.service';
import { Capacitor } from '@capacitor/core';
import { apiUrl } from './api-base';

// DOBLES DECLARADOS de E17/E1: respuestas simuladas; no son pruebas de integración real con Backend.
const c: Cotizacion = {
  token: 'cotizacion.firmada', id_cotizacion: 'compra', emitida_en: '2026-12-17T10:00:00.000Z',
  vigente_hasta: '2026-12-17T10:10:00.000Z', hora_servidor: '2026-12-17T10:00:00.000Z',
  vigencia_segundos: 600, modalidad_entrega: 'retiro',
  detalles: [{ id_producto: '12', nombre: 'Producto de prueba', cantidad: 2, precio_unitario: '12.50', subtotal: '25.00' }],
  subtotal: '25.00', costo_entrega: '0.00', total_cotizado: '25.00', avisos: [{ id_producto: '12', aviso: 'sin_existencias', disponible: 0 }],
};
const pedido = { id_pedido: '19', codigo: 'PED-EJEMPLO', estado: 'pendiente', total: '25.00', fecha_pedido: '2026-12-17T10:00:00.000Z' };
const simular = (cuerpo: unknown, estado = 200, headers?: HeadersInit) =>
  new Response(JSON.stringify(cuerpo), { status: estado, headers });

describe('PedidosService · contrato Rev. 4', () => {
  const invalidarDoble = vi.fn();
  const credencialDoble = { token: 'jwt-en-memoria', generacion: 1 };
  const sesion = {
    get credencial() { return credencialDoble.token; },
    invalidar: invalidarDoble,
    capturarCredencial: vi.fn(() => ({ ...credencialDoble })),
    credencialVigente: vi.fn((c: { token: string; generacion: number }) => c.token === credencialDoble.token && c.generacion === credencialDoble.generacion),
    invalidarSiVigente: vi.fn((c: { token: string; generacion: number }) => {
      if (c.token !== credencialDoble.token || c.generacion !== credencialDoble.generacion) return false;
      invalidarDoble();
      return true;
    }),
  };
  beforeEach(() => {
    credencialDoble.token = 'jwt-en-memoria';
    credencialDoble.generacion = 1;
    TestBed.configureTestingModule({ providers: [{ provide: SesionService, useValue: sesion }] });
  });
  afterEach(() => { vi.restoreAllMocks(); sesion.invalidar.mockClear(); sesion.invalidarSiVigente.mockClear(); });

  it('E17 envía solo líneas, retiro y cotización anterior; no manda precios ni token en URL', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch').mockResolvedValue(simular({ cotizacion: c }));
    const resultado = await TestBed.inject(PedidosService).cotizar([{ id_producto: '12', cantidad: 2 }], 'anterior.firmada');
    expect(resultado).toEqual({ cotizacion: c });
    const [url, opciones] = fetchDoble.mock.calls[0];
    expect(url).toBe('/api/cotizaciones');
    expect(JSON.parse(opciones?.body as string)).toEqual({ modalidad_entrega: 'retiro', detalles: [{ id_producto: '12', cantidad: 2 }], cotizacion_anterior: 'anterior.firmada' });
    expect(opciones?.headers).toEqual(expect.objectContaining({ Authorization: 'Bearer jwt-en-memoria' }));
  });

  it('E17 y E1 a domicilio envían la dirección seleccionada y muestran importes del servidor sin recalcular', async () => {
    const domicilio: Cotizacion = { ...c, modalidad_entrega: 'domicilio', costo_entrega: '3.15', total_cotizado: '28.15' };
    const fetchDoble = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(simular({ cotizacion: domicilio }))
      .mockResolvedValueOnce(simular({ pedido: { ...pedido, total: '28.15' }, idempotente: false }, 201));
    const api = TestBed.inject(PedidosService);
    const resultado = await api.cotizar([{ id_producto: '12', cantidad: 2 }], undefined, { modalidad_entrega: 'domicilio', id_direccion: '4' });
    expect(JSON.parse(fetchDoble.mock.calls[0][1]?.body as string)).toEqual({ modalidad_entrega: 'domicilio', detalles: [{ id_producto: '12', cantidad: 2 }], id_direccion: '4' });
    expect('cotizacion' in resultado && resultado.cotizacion).toMatchObject({ costo_entrega: '3.15', total_cotizado: '28.15', id_direccion: '4' });
    if (!('cotizacion' in resultado)) throw new Error('cotizacion_esperada');
    await api.registrar(resultado.cotizacion, '');
    expect(JSON.parse(fetchDoble.mock.calls[1][1]?.body as string)).toEqual({ cotizacion: domicilio.token, total_cotizado: '28.15', metodo_pago: 'efectivo', id_direccion: '4' });
    expect(fetchDoble.mock.calls[1][0]).toBe('/api/pedidos');
  });

  it('requiere dirección válida para domicilio y conserva errores del Backend', async () => {
    const api = TestBed.inject(PedidosService);
    await expect(api.registrar({ ...c, modalidad_entrega: 'domicilio' }, '')).rejects.toMatchObject({ codigo: 'entrada_invalida' });
    await expect(api.cotizar(c.detalles, undefined, { modalidad_entrega: 'domicilio', id_direccion: '../4' })).rejects.toMatchObject({ codigo: 'entrada_invalida' });
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(simular({ error: 'fuera_de_cobertura' }, 422))
      .mockResolvedValueOnce(simular({ error: 'direccion_sin_ubicacion' }, 422))
      .mockResolvedValueOnce(simular({ error: 'cobertura_no_configurada' }, 409));
    for (const codigo of ['fuera_de_cobertura', 'direccion_sin_ubicacion', 'cobertura_no_configurada']) {
      await expect(api.cotizar([{ id_producto: '12', cantidad: 2 }], undefined, { modalidad_entrega: 'domicilio', id_direccion: '4' })).rejects.toMatchObject({ codigo });
    }
  });

  it('E1 usa token y total cotizado, reconoce 201 pendiente y 200 idempotente', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(simular({ pedido, idempotente: false }, 201))
      .mockResolvedValueOnce(simular({ pedido, idempotente: true }, 200));
    const servicio = TestBed.inject(PedidosService);
    expect((await servicio.registrar(c, 'Dejar en caja')).idempotente).toBe(false);
    expect((await servicio.registrar(c, 'Dejar en caja')).idempotente).toBe(true);
    expect(JSON.parse(fetchDoble.mock.calls[0][1]?.body as string)).toEqual({ cotizacion: c.token, total_cotizado: '25.00', metodo_pago: 'efectivo', observaciones: 'Dejar en caja' });
  });

  it('401 invalida sesión; 409 y 422 conservan códigos, 503 y desconexión se distinguen', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(simular({ error: 'sesion_no_valida' }, 401))
      .mockResolvedValueOnce(simular({ error: 'cotizacion_caducada', detalle: { vigente_hasta: c.vigente_hasta } }, 409))
      .mockResolvedValueOnce(simular({ error: 'edad_no_verificada' }, 422))
      .mockResolvedValueOnce(simular({ error: 'no_disponible' }, 503, { 'Retry-After': '3' }))
      .mockRejectedValueOnce(new TypeError('offline'));
    const servicio = TestBed.inject(PedidosService);
    for (const codigo of ['sesion_no_valida', 'cotizacion_caducada', 'edad_no_verificada', 'no_disponible', 'sin_conexion']) {
      await expect(servicio.registrar(c, '')).rejects.toMatchObject({ codigo });
    }
    expect(sesion.invalidar).toHaveBeenCalledOnce();
    expect(fetchDoble).toHaveBeenCalledTimes(5);
    expect(new PedidoError(503, 'no_disponible', undefined, 3).retryAfter).toBe(3);
  });

  it('422 edad_no_verificada del registro conserva estado y código y no invalida la sesión', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(simular({ error: 'edad_no_verificada' }, 422));
    await expect(TestBed.inject(PedidosService).registrar(c, '')).rejects.toMatchObject({ estado: 422, codigo: 'edad_no_verificada' });
    expect(sesion.invalidar).not.toHaveBeenCalled();
  });

  it('contactoNegocio lee GET /api/negocio sin credencial y solo devuelve dirección y teléfono textuales', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch').mockResolvedValue(simular({
      nombre_comercial: 'Licorería', direccion: ' Calle Ficticia 1 ', telefono: '0999999999', horarios: { zona: 'America/Guayaquil', dias: [] },
    }));
    const contacto = await TestBed.inject(PedidosService).contactoNegocio();
    expect(contacto).toEqual({ direccion: 'Calle Ficticia 1', telefono: '0999999999' });
    const [url, opciones] = fetchDoble.mock.calls[0];
    expect(url).toBe('/api/negocio');
    expect(opciones?.headers).toBeUndefined();
    expect(sesion.capturarCredencial).not.toHaveBeenCalled();
  });

  it('contactoNegocio devuelve nulos con campos nulos, vacíos o no textuales, errores HTTP, cuerpo inválido y desconexión', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(simular({ direccion: null, telefono: null }))
      .mockResolvedValueOnce(simular({ direccion: '   ', telefono: 7 }))
      .mockResolvedValueOnce(simular({ direccion: 'a\nb', telefono: 'x'.repeat(201) }))
      .mockResolvedValueOnce(simular({ error: 'no_disponible' }, 503))
      .mockResolvedValueOnce(simular(['x']))
      .mockResolvedValueOnce(new Response('no es json', { status: 200 }))
      .mockRejectedValueOnce(new TypeError('offline'));
    const api = TestBed.inject(PedidosService);
    for (let i = 0; i < 7; i++) expect(await api.contactoNegocio()).toEqual({ direccion: null, telefono: null });
    expect(fetchDoble).toHaveBeenCalledTimes(7);
  });

  it('informacionNegocio reutiliza GET público y conserva horarios sin completar campos no configurados', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch').mockResolvedValue(simular({ nombre_comercial: 'Licorería',
      direccion: null, telefono: '0991234567', horarios: { zona: 'America/Guayaquil', dias: [
        { dia: 0, abre: null, cierra: null }, { dia: 1, abre: '00:00', cierra: '24:00' }, { dia: 8, abre: '00:00', cierra: '24:00' },
      ] },
    }));
    expect(await TestBed.inject(PedidosService).informacionNegocio()).toEqual({ direccion: null, telefono: '0991234567',
      horarios: { zona: 'America/Guayaquil', dias: [
        { dia: 0, abre: null, cierra: null }, { dia: 1, abre: '00:00', cierra: '24:00' },
      ] },
    });
    expect(fetchDoble.mock.calls[0][0]).toBe('/api/negocio');
    expect(fetchDoble.mock.calls[0][1]?.headers).toBeUndefined();
  });

  it('revalida negocio con ETag, deduplica consultas simultáneas y conserva el dato ante 304', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ direccion: 'Junín', telefono: null }), {
        status: 200, headers: { ETag: '"negocio-1"' },
      }))
      .mockResolvedValueOnce(new Response(null, { status: 304 }));
    const api = TestBed.inject(PedidosService);
    const primera = await Promise.all([api.informacionNegocio(), api.informacionNegocio()]);
    expect(primera[0]).toEqual(primera[1]);
    expect(fetchDoble).toHaveBeenCalledTimes(1);
    expect(await api.informacionNegocio()).toEqual(primera[0]);
    expect(fetchDoble.mock.calls[1][1]).toMatchObject({ cache: 'no-cache', headers: { 'If-None-Match': '"negocio-1"' } });
  });

  it('E17 identifica pedido ya existente sin inventar un nuevo pedido', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(simular({ pedido_existente: pedido }));
    expect(await TestBed.inject(PedidosService).cotizar([{ id_producto: '12', cantidad: 2 }], c.token)).toEqual({ pedido_existente: pedido });
  });

  it('E2 lee lista propia paginada y E3 detalle propio; 404 no revela pedido ajeno', async () => {
    const detalle = { ...pedido, modalidad_entrega: 'retiro', subtotal: '25.00', costo_entrega: '0.00',
      observaciones: null, detalles: c.detalles, pago: { metodo: 'efectivo', estado: 'pendiente', monto: '25.00' },
      historial: [{ estado_anterior: null, estado_nuevo: 'pendiente', fecha_cambio: pedido.fecha_pedido }] };
    const fetchDoble = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(simular({ datos: [pedido], paginacion: { pagina: 1, limite: 20, total: 1 } }))
      .mockResolvedValueOnce(simular({ pedido: detalle }))
      .mockResolvedValueOnce(simular({ error: 'no_encontrado' }, 404));
    const servicio = TestBed.inject(PedidosService);
    expect((await servicio.listar()).paginacion.total).toBe(1);
    expect((await servicio.detalle('19')).pago.estado).toBe('pendiente');
    await expect(servicio.detalle('20')).rejects.toMatchObject({ estado: 404, codigo: 'no_encontrado' });
    expect(fetchDoble.mock.calls.map(([url]) => url)).toEqual([
      '/api/pedidos', '/api/pedidos/19', '/api/pedidos/20',
    ]);
    await expect(servicio.detalle('../20')).rejects.toMatchObject({ estado: 400, codigo: 'entrada_invalida' });
  });

  it('E2 filtra por estado, fechas y página sin credenciales ni titular en URL; valida rangos antes de enviar', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch').mockResolvedValue(simular({ datos: [], paginacion: { pagina: 2, limite: 20, total: 0 } }));
    const api = TestBed.inject(PedidosService);
    await api.listar({ estado: 'preparado', desde: '2026-12-01', hasta: '2026-12-23', pagina: 2 });
    expect(fetchDoble.mock.calls[0][0]).toBe('/api/pedidos?estado=preparado&desde=2026-12-01&hasta=2026-12-23&pagina=2');
    expect(fetchDoble.mock.calls[0][1]?.headers).toEqual(expect.objectContaining({ Authorization: 'Bearer jwt-en-memoria' }));
    for (const filtros of [{ desde: '2026-02-30' }, { desde: '2026-12-24', hasta: '2026-12-23' }, { pagina: 0 }])
      await expect(api.listar(filtros)).rejects.toMatchObject({ estado: 400, codigo: 'entrada_invalida' });
    expect(fetchDoble).toHaveBeenCalledOnce();
  });

  it('cancela solo con ID canónico y motivo opcional, valida acuse e idempotencia sin inventar historial', async () => {
    const cancelado = { ...pedido, estado: 'cancelado' };
    const fetchDoble = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(simular({ pedido: cancelado, idempotente: false }))
      .mockResolvedValueOnce(simular({ pedido: cancelado, idempotente: true }));
    const api = TestBed.inject(PedidosService);
    expect((await api.cancelar('19', ' Solicitud propia ')).idempotente).toBe(false);
    expect((await api.cancelar('19')).idempotente).toBe(true);
    expect(fetchDoble.mock.calls.map(([url]) => url)).toEqual(['/api/pedidos/19/cancelacion', '/api/pedidos/19/cancelacion']);
    expect(JSON.parse(fetchDoble.mock.calls[0][1]?.body as string)).toEqual({ motivo: 'Solicitud propia' });
    expect(fetchDoble.mock.calls[1][1]?.body).toBeUndefined();
    await expect(api.cancelar('../20')).rejects.toMatchObject({ estado: 400, codigo: 'entrada_invalida' });
    await expect(api.cancelar('19', ' ')).rejects.toMatchObject({ estado: 400, codigo: 'entrada_invalida' });
    expect(fetchDoble).toHaveBeenCalledTimes(2);
  });

  it('cancela sin revelar titularidad, conserva 409 y 503 y el 401 invalida la sesión', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(simular({ error: 'no_encontrado' }, 404))
      .mockResolvedValueOnce(simular({ error: 'transicion_no_permitida' }, 409))
      .mockResolvedValueOnce(simular({ error: 'estado_cambiado' }, 409))
      .mockResolvedValueOnce(simular({ error: 'conflicto_concurrencia' }, 503))
      .mockResolvedValueOnce(new Response(null, { status: 401 }));
    const api = TestBed.inject(PedidosService);
    for (const [estado, codigo] of [[404, 'no_encontrado'], [409, 'transicion_no_permitida'], [409, 'estado_cambiado'], [503, 'conflicto_concurrencia'], [401, 'sesion_no_valida']] as const)
      await expect(api.cancelar('19')).rejects.toMatchObject({ estado, codigo });
    expect(sesion.invalidar).toHaveBeenCalledOnce();
  });

  it('base compartida same-origin: Bearer solo al /api previsto; Android sin HTTPS falla cerrado', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch').mockResolvedValue(simular({ cotizacion: c }));
    expect(apiUrl('/cotizaciones')).toBe('/api/cotizaciones');
    expect(apiUrl('/usuarios/perfil')).toBe('/api/usuarios/perfil');
    await TestBed.inject(PedidosService).cotizar([{ id_producto: '12', cantidad: 2 }]);
    expect(fetchDoble.mock.calls[0][0]).toBe('/api/cotizaciones');
    expect(fetchDoble.mock.calls[0][1]?.headers).toEqual(expect.objectContaining({ Authorization: 'Bearer jwt-en-memoria' }));
    const nativa = vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
    await expect(TestBed.inject(PedidosService).cotizar([{ id_producto: '12', cantidad: 2 }])).rejects.toMatchObject({ codigo: 'sin_conexion' });
    expect(fetchDoble).toHaveBeenCalledTimes(1);
    nativa.mockRestore();
  });

  it('401 sin cuerpo o con JSON mal formado invalida sesión antes de interpretar respuesta', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(new Response('{', { status: 401 }));
    const servicio = TestBed.inject(PedidosService);
    await expect(servicio.registrar(c, '')).rejects.toMatchObject({ estado: 401, codigo: 'sesion_no_valida' });
    await expect(servicio.registrar(c, '')).rejects.toMatchObject({ estado: 401, codigo: 'sesion_no_valida' });
    expect(sesion.invalidar).toHaveBeenCalledTimes(2);
  });

  it('datosBancarios consulta la cuenta configurada y distingue 404 de 503', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(simular({ banco: 'Banco Ficticio', titular: 'Beneficiario Ficticio', tipo_cuenta: 'Ahorros', numero_cuenta: '1234567890' }))
      .mockResolvedValueOnce(simular({ error: 'no_encontrado' }, 404))
      .mockResolvedValueOnce(simular({ error: 'no_disponible' }, 503));
    const api = TestBed.inject(PedidosService);
    expect(await api.datosBancarios()).toEqual({ banco: 'Banco Ficticio', titular: 'Beneficiario Ficticio', tipo_cuenta: 'Ahorros', numero_cuenta: '1234567890' });
    expect(fetchDoble.mock.calls[0][0]).toBe('/api/pagos/banca-movil/datos');
    await expect(api.datosBancarios()).rejects.toMatchObject({ estado: 404, codigo: 'no_encontrado' });
    await expect(api.datosBancarios()).rejects.toMatchObject({ estado: 503, codigo: 'no_disponible' });
  });

  it('registrarBancaMovil envía FormData multipart sin fijar Content-Type manualmente y recorta observaciones y referencia', async () => {
    const archivo = new File(['contenido'], 'comprobante.jpg', { type: 'image/jpeg' });
    const fetchDoble = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(simular({ pedido: { ...pedido, pago: { metodo: 'banca_movil', estado: 'en_verificacion', monto: '25.00' } }, idempotente: false }, 201))
      .mockResolvedValueOnce(simular({ pedido, idempotente: true }, 200));
    const api = TestBed.inject(PedidosService);
    const resultado = await api.registrarBancaMovil(c, '  Dejar en portería  ', '  REF-001  ', archivo);
    expect(resultado.idempotente).toBe(false);
    const [url, opciones] = fetchDoble.mock.calls[0];
    expect(url).toBe('/api/pedidos');
    expect(opciones?.body).toBeInstanceOf(FormData);
    expect((opciones?.headers as Record<string, string>)['Content-Type']).toBeUndefined();
    expect(opciones?.headers).toEqual(expect.objectContaining({ Authorization: 'Bearer jwt-en-memoria' }));
    const cuerpo = opciones?.body as FormData;
    expect(cuerpo.get('cotizacion')).toBe(c.token);
    expect(cuerpo.get('total_cotizado')).toBe(c.total_cotizado);
    expect(cuerpo.get('metodo_pago')).toBe('banca_movil');
    expect(cuerpo.get('referencia')).toBe('REF-001');
    expect(cuerpo.get('observaciones')).toBe('Dejar en portería');
    const enviado = cuerpo.get('comprobante') as File;
    expect(enviado).toBeInstanceOf(File);
    expect(enviado.name).toBe('comprobante.jpg');
    expect((await api.registrarBancaMovil(c, '', 'REF-002', archivo)).idempotente).toBe(true);
  });

  it('registrarBancaMovil rechaza referencia inválida sin llamar a la red; domicilio exige dirección', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch');
    const api = TestBed.inject(PedidosService);
    const archivo = new File(['x'], 'a.png', { type: 'image/png' });
    await expect(api.registrarBancaMovil(c, '', '', archivo)).rejects.toMatchObject({ estado: 400, codigo: 'entrada_invalida' });
    await expect(api.registrarBancaMovil(c, '', '   ', archivo)).rejects.toMatchObject({ estado: 400, codigo: 'entrada_invalida' });
    await expect(api.registrarBancaMovil(c, '', 'a'.repeat(101), archivo)).rejects.toMatchObject({ estado: 400, codigo: 'entrada_invalida' });
    await expect(api.registrarBancaMovil({ ...c, modalidad_entrega: 'domicilio' }, '', 'REF', archivo)).rejects.toMatchObject({ estado: 400, codigo: 'entrada_invalida' });
    expect(fetchDoble).not.toHaveBeenCalled();
  });

  it('registrarBancaMovil conserva 413, 415, 422 y 409 del Backend; 401 invalida la sesión', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(simular({ error: 'archivo_demasiado_grande' }, 413))
      .mockResolvedValueOnce(simular({ error: 'tipo_archivo_no_permitido' }, 415))
      .mockResolvedValueOnce(simular({ error: 'comprobante_requerido' }, 422))
      .mockResolvedValueOnce(simular({ error: 'metodo_pago_no_habilitado' }, 422))
      .mockResolvedValueOnce(simular({ error: 'cotizacion_caducada' }, 409))
      .mockResolvedValueOnce(new Response(null, { status: 401 }));
    const api = TestBed.inject(PedidosService);
    const archivo = new File(['x'], 'a.pdf', { type: 'application/pdf' });
    for (const [estado, codigo] of [[413, 'archivo_demasiado_grande'], [415, 'tipo_archivo_no_permitido'], [422, 'comprobante_requerido'],
      [422, 'metodo_pago_no_habilitado'], [409, 'cotizacion_caducada'], [401, 'sesion_no_valida']] as const) {
      await expect(api.registrarBancaMovil(c, '', 'REF', archivo)).rejects.toMatchObject({ estado, codigo });
    }
    expect(sesion.invalidar).toHaveBeenCalledOnce();
  });
});
