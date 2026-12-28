import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { TestBed } from '@angular/core/testing';

import { routes } from '../app.routes';
import { CatalogoPage } from './catalogo.page';
import { EventosCatalogoService, type AvisoCatalogo } from '../demo/eventos-catalogo.service';

const categoria = { id_categoria: '9', nombre: 'Vinos', descripcion: null, imagen_url: null };
const disponible = {
  id_producto: '1', nombre: 'Ámbar', descripcion: 'Cosecha de prueba', marca: null,
  presentacion: '750 ml', precio: '12.50', imagen_url: 'imagenes/ambar.jpg',
  id_categoria: '9', categoria: 'Vinos', disponible: true, stock_maximo_compra: 3,
};
const agotado = {
  ...disponible, id_producto: '2', nombre: 'Tinto', descripcion: 'Reserva de prueba',
  imagen_url: null, disponible: false, stock_maximo_compra: 0,
};
const json = (datos: unknown, status = 200) => new Response(JSON.stringify(datos), { status });

async function abrirCatalogo(ruta = '/catalogo'): Promise<RouterTestingHarness> {
  const navegador = await RouterTestingHarness.create();
  await navegador.navigateByUrl(ruta, CatalogoPage);
  return navegador;
}

async function esperarVista(navegador: RouterTestingHarness, texto: string): Promise<HTMLElement> {
  await vi.waitFor(() => {
    navegador.detectChanges();
    expect(navegador.routeNativeElement?.textContent).toContain(texto);
  });
  return navegador.routeNativeElement!;
}

describe('Catálogo público conectado al Backend', () => {
  let recibir: (aviso: AvisoCatalogo) => void = () => undefined;
  beforeEach(() => {
    vi.stubGlobal('Worker', undefined);
    TestBed.configureTestingModule({ providers: [provideRouter(routes), {
      provide: EventosCatalogoService,
      useValue: { suscribir: (callback: (aviso: AvisoCatalogo) => void) => { recibir = callback; return () => undefined; }, activar: () => undefined },
    }] });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('mantiene la raíz en acceso y /home como alias del catálogo', async () => {
    expect(routes.find((ruta) => ruta.path === 'home')).toMatchObject({ redirectTo: 'catalogo', pathMatch: 'full' });
    expect(routes.find((ruta) => ruta.path === '')).toMatchObject({ redirectTo: 'acceso', pathMatch: 'full' });
    const navegador = await RouterTestingHarness.create();
    await navegador.navigateByUrl('/');
    expect(TestBed.inject(Router).url).toBe('/acceso');
  });

  it('consulta productos y categorías sin sesión, muestra campos reales y entrada a acceso sin Authorization', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch').mockImplementation(async (ruta) =>
      String(ruta).startsWith('/api/categorias') ? json({ datos: [categoria] }) :
      json({ datos: [disponible, agotado], paginacion: { pagina: 1, limite: 50, total: 2 } }));
    const navegador = await abrirCatalogo('/home');
    expect(TestBed.inject(Router).url).toBe('/catalogo');
    const vista = await esperarVista(navegador, '2 productos encontrados');
    expect(vista.querySelectorAll('.catalogo__producto')).toHaveLength(2);
    expect(vista.textContent).toContain('Cosecha de prueba');
    expect(vista.textContent).toContain('Presentación: 750 ml');
    expect(vista.textContent).toContain('Vinos');
    expect(vista.textContent).toContain('$12,50');
    expect(vista.querySelector('img')?.getAttribute('src')).toBe('/imagenes/ambar.jpg');
    expect(vista.querySelector('img')?.getAttribute('alt')).toBe('Fotografía de Ámbar');
    expect(vista.textContent).toContain('Agotado');
    expect(vista.querySelectorAll('.catalogo__comprar')).toHaveLength(1);
    expect(vista.querySelector('.catalogo__comprar')?.textContent).toContain('Inicie sesión para comprar');
    expect(vista.querySelector('.catalogo__comprar')?.getAttribute('href')).toBe('/acceso');
    expect(fetchDoble).toHaveBeenCalledTimes(2);
    expect(fetchDoble.mock.calls.map(([ruta]) => String(ruta)).sort()).toEqual(['/api/categorias', '/api/productos?pagina=1&limite=50']);
    for (const [, opciones] of fetchDoble.mock.calls) {
      expect(opciones?.headers).toBeUndefined();
      expect(opciones?.credentials).toBeUndefined();
    }
  });

  it('presenta vacío real y no habilita compra cuando no hay productos', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (ruta) =>
      String(ruta).includes('/categorias') ? json({ datos: [] }) :
      json({ datos: [], paginacion: { pagina: 1, limite: 50, total: 0 } }));
    const vista = await esperarVista(await abrirCatalogo(), 'Aún no hay productos para mostrar');
    expect(vista.querySelectorAll('.catalogo__producto')).toHaveLength(0);
    expect(vista.querySelector('.catalogo__comprar')).toBeNull();
  });

  it.each(['503', 'red'])('avisa del error de API %s y permite reintentar', async (tipo) => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch').mockImplementation(async (ruta) => {
      if (String(ruta).includes('/categorias')) return json({ datos: [categoria] });
      if (tipo === 'red') throw new TypeError('sin conexión');
      return json({ error: 'no_disponible' }, 503);
    });
    const navegador = await abrirCatalogo();
    const vista = await esperarVista(navegador, 'No se pudo cargar el catálogo');
    expect(vista.querySelector('[role="alert"]')).not.toBeNull();
    expect(vista.querySelectorAll('.catalogo__producto')).toHaveLength(0);
    fetchDoble.mockImplementation(async (ruta) => String(ruta).includes('/categorias')
      ? json({ datos: [categoria] })
      : json({ datos: [disponible], paginacion: { pagina: 1, limite: 50, total: 1 } }));
    (vista.querySelector('ion-button') as HTMLElement).click();
    expect((await esperarVista(navegador, '1 producto encontrado')).querySelectorAll('.catalogo__producto')).toHaveLength(1);
  });

  it('combina búsqueda por texto y categoría en los datos públicos sin ocultar agotados por defecto', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (ruta) => String(ruta).includes('/categorias')
      ? json({ datos: [categoria, { ...categoria, id_categoria: '10', nombre: 'Cervezas' }] })
      : json({ datos: [disponible, agotado, { ...disponible, id_producto: '3', nombre: 'Rubia', id_categoria: '10', categoria: 'Cervezas' }], paginacion: { pagina: 1, limite: 50, total: 3 } }));
    const navegador = await abrirCatalogo();
    const vista = await esperarVista(navegador, '3 productos encontrados');
    const categoriaFiltro = vista.querySelector('#catalogo-categoria') as HTMLSelectElement;
    categoriaFiltro.value = 'Vinos';
    categoriaFiltro.dispatchEvent(new Event('change'));
    await esperarVista(navegador, '2 productos encontrados');
    const buscar = vista.querySelector('#catalogo-busqueda') as HTMLInputElement;
    buscar.value = 'tinto';
    buscar.dispatchEvent(new Event('input'));
    await esperarVista(navegador, '1 producto encontrado');
    expect(vista.querySelector('.catalogo__producto')?.textContent).toContain('Tinto');
    expect(vista.querySelector('.catalogo__producto')?.textContent).toContain('Agotado');
    expect(vista.querySelector('.catalogo__comprar')).toBeNull();
  });

  it('reúne todas las páginas antes de filtrar sin perder productos agotados', async () => {
    const fetchDoble = vi.spyOn(globalThis, 'fetch').mockImplementation(async (ruta) => {
      if (String(ruta).includes('/categorias')) return json({ datos: [categoria] });
      const pagina = new URL(String(ruta), 'https://ejemplo.test').searchParams.get('pagina');
      return json({ datos: pagina === '1' ? [disponible] : [agotado], paginacion: { pagina: Number(pagina), limite: 50, total: 2 } });
    });
    const vista = await esperarVista(await abrirCatalogo(), '2 productos encontrados');
    expect(vista.querySelectorAll('.catalogo__producto')).toHaveLength(2);
    expect(fetchDoble.mock.calls.map(([ruta]) => String(ruta))).toContain('/api/productos?pagina=2&limite=50');
  });

  it('actualiza productos y categorías con el aviso sin borrar búsqueda ni filtros', async () => {
    let nuevos = false;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (ruta) => String(ruta).includes('/categorias')
      ? json({ datos: [categoria] })
      : json({ datos: nuevos ? [{ ...agotado, nombre: 'Reserva nueva' }] : [disponible, agotado],
        paginacion: { pagina: 1, limite: 50, total: nuevos ? 1 : 2 } }));
    const navegador = await abrirCatalogo();
    const vista = await esperarVista(navegador, '2 productos encontrados');
    const buscar = vista.querySelector('#catalogo-busqueda') as HTMLInputElement;
    buscar.value = 'reserva';
    buscar.dispatchEvent(new Event('input'));
    nuevos = true;
    recibir('catalogo');
    await esperarVista(navegador, 'Reserva nueva');
    expect((vista.querySelector('#catalogo-busqueda') as HTMLInputElement).value).toBe('reserva');
  });
});
