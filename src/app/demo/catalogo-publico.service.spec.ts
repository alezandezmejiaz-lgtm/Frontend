import { TestBed } from '@angular/core/testing';
import { CatalogoPublicoService, CatalogoError } from './catalogo-publico.service';

const categoria = { id_categoria: '9', nombre: 'Vinos', descripcion: null, imagen_url: null };
const producto = { id_producto: '1', nombre: 'Producto ficticio', descripcion: null, marca: null, presentacion: '750 ml',
  precio: '12.50', imagen_url: null, id_categoria: '9', categoria: 'Vinos', disponible: true, stock_maximo_compra: 5 };
const simular = (cuerpo: unknown, estado = 200) => new Response(JSON.stringify(cuerpo), { status: estado });

describe('CatalogoPublicoService · contrato 2.1.3', () => {
  beforeEach(() => { TestBed.configureTestingModule({}); });
  afterEach(() => vi.restoreAllMocks());

  it('lista categorías desde /api/categorias y valida su forma', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch').mockResolvedValue(simular({ datos: [categoria] }));
    const api = TestBed.inject(CatalogoPublicoService);
    expect(await api.listarCategorias()).toEqual([categoria]);
    expect(fetchDoble.mock.calls[0][0]).toBe('/api/categorias');
    expect(fetchDoble.mock.calls[0][1]?.headers).toBeUndefined();
  });

  it('descarta una lista de categorías con forma inválida', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(simular({ datos: [{ ...categoria, nombre: 1 }] }));
    await expect(TestBed.inject(CatalogoPublicoService).listarCategorias()).rejects.toMatchObject({ estado: 503, codigo: 'respuesta_invalida' });
  });

  it('listarProductos envía q, categoria, disponible, orden, pagina y limite sin credenciales', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => simular({ datos: [producto], paginacion: { pagina: 2, limite: 10, total: 11 } }));
    const api = TestBed.inject(CatalogoPublicoService);
    const resultado = await api.listarProductos({ q: 'ron añejo', categoria: '9', disponible: true, orden: 'precio_asc', pagina: 2, limite: 10 });
    expect(resultado).toEqual({ datos: [producto], paginacion: { pagina: 2, limite: 10, total: 11 } });
    expect(fetchDoble.mock.calls[0][0]).toBe(`/api/productos?${new URLSearchParams({ q: 'ron añejo', categoria: '9', disponible: 'true', orden: 'precio_asc', pagina: '2', limite: '10' })}`);
    expect(await api.listarProductos()).toEqual({ datos: [producto], paginacion: { pagina: 2, limite: 10, total: 11 } });
    expect(fetchDoble.mock.calls[1][0]).toBe('/api/productos');
  });

  it('rechaza filtros fuera de contrato sin llamar a la red', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch');
    const api = TestBed.inject(CatalogoPublicoService);
    await expect(api.listarProductos({ q: '' })).rejects.toMatchObject({ estado: 400, codigo: 'entrada_invalida' });
    await expect(api.listarProductos({ q: 'a'.repeat(41) })).rejects.toMatchObject({ estado: 400, codigo: 'entrada_invalida' });
    await expect(api.listarProductos({ categoria: '0' })).rejects.toMatchObject({ estado: 400, codigo: 'entrada_invalida' });
    await expect(api.listarProductos({ pagina: 0 })).rejects.toMatchObject({ estado: 400, codigo: 'entrada_invalida' });
    await expect(api.listarProductos({ limite: 51 })).rejects.toMatchObject({ estado: 400, codigo: 'entrada_invalida' });
    expect(fetchDoble).not.toHaveBeenCalled();
  });

  it('descarta una lista de productos con forma inválida y conserva 400/404/503 del servidor', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(simular({ datos: [{ ...producto, precio: 12.5 }], paginacion: { pagina: 1, limite: 20, total: 1 } }))
      .mockResolvedValueOnce(simular({ error: 'entrada_invalida' }, 400))
      .mockResolvedValueOnce(simular({ error: 'no_disponible' }, 503));
    const api = TestBed.inject(CatalogoPublicoService);
    await expect(api.listarProductos()).rejects.toMatchObject({ estado: 503, codigo: 'respuesta_invalida' });
    await expect(api.listarProductos()).rejects.toMatchObject({ estado: 400, codigo: 'entrada_invalida' });
    await expect(api.listarProductos()).rejects.toMatchObject({ estado: 503, codigo: 'no_disponible' });
  });

  it('obtenerProducto valida el ID, consulta /api/productos/:id y conserva 404', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(simular(producto)).mockResolvedValueOnce(simular({ error: 'no_encontrado' }, 404));
    const api = TestBed.inject(CatalogoPublicoService);
    expect(await api.obtenerProducto('1')).toEqual(producto);
    expect(fetchDoble.mock.calls[0][0]).toBe('/api/productos/1');
    await expect(api.obtenerProducto('5')).rejects.toMatchObject({ estado: 404, codigo: 'no_encontrado' });
    await expect(api.obtenerProducto('../1')).rejects.toMatchObject({ estado: 400, codigo: 'entrada_invalida' });
    expect(fetchDoble).toHaveBeenCalledTimes(2);
  });

  it('destacados consulta ruta pública sin credenciales y respeta el orden y el vacío', async () => {
    const otro = { ...producto, id_producto: '2', nombre: 'Otro producto' };
    const fetchDoble = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(simular({ datos: [otro, producto] }))
      .mockResolvedValueOnce(simular({ datos: [] }));
    const api = TestBed.inject(CatalogoPublicoService);
    expect(await api.listarDestacados()).toEqual([otro, producto]);
    expect(await api.listarDestacados()).toEqual([]);
    expect(fetchDoble.mock.calls.map(([ruta]) => ruta)).toEqual(['/api/productos/destacados', '/api/productos/destacados']);
    expect(fetchDoble.mock.calls[0][1]?.headers).toBeUndefined();
  });

  it('destacados descarta respuestas inválidas y comunica fallos al consumidor', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(simular({ datos: Array(9).fill(producto) }))
      .mockResolvedValueOnce(simular({ datos: [{ ...producto, precio: 5 }] }))
      .mockResolvedValueOnce(simular({ error: 'no_disponible' }, 503))
      .mockRejectedValueOnce(new TypeError('offline'));
    const api = TestBed.inject(CatalogoPublicoService);
    await expect(api.listarDestacados()).rejects.toMatchObject({ codigo: 'respuesta_invalida' });
    await expect(api.listarDestacados()).rejects.toMatchObject({ codigo: 'respuesta_invalida' });
    await expect(api.listarDestacados()).rejects.toMatchObject({ estado: 503, codigo: 'no_disponible' });
    await expect(api.listarDestacados()).rejects.toMatchObject({ estado: 0, codigo: 'sin_conexion' });
  });

  it('una falla de red se distingue de una respuesta mal formada', async () => {
    const api = TestBed.inject(CatalogoPublicoService);
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce(new Response('{', { status: 200 }));
    await expect(api.listarCategorias()).rejects.toMatchObject({ estado: 0, codigo: 'sin_conexion' });
    await expect(api.listarCategorias()).rejects.toMatchObject({ estado: 503, codigo: 'respuesta_invalida' });
  });
});
