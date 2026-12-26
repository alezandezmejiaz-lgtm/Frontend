import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { CatalogoExploradorComponent, type ProductoCatalogoVista } from './catalogo-explorador.component';
import { procesarEnWorker } from './catalogo-filtrado';
import type { RespuestaFiltro, SolicitudFiltro } from './catalogo-filtrado';

// Datos exclusivamente sintéticos para pruebas de interfaz; nunca se sirven como catálogo real.
const productos: ProductoCatalogoVista[] = [
  {
    id: 'a',
    nombre: 'Ámbar',
    descripcion: 'Presentación pequeña',
    categoria: 'Bebidas',
    precio: 12,
    disponible: true,
  },
  {
    id: 'b',
    nombre: 'Tinto',
    descripcion: 'Presentación grande',
    categoria: 'Vinos',
    precio: 20,
    disponible: false,
  },
  {
    id: 'c',
    nombre: 'Lima',
    descripcion: 'Edición de prueba',
    categoria: 'Bebidas',
    precio: 8,
    disponible: true,
  },
];

const milProductos: ProductoCatalogoVista[] = Array.from({ length: 1000 }, (_, indice) => ({
  ...productos[0],
  id: `producto-${indice}`,
  nombre: `Producto sintético ${indice}`,
}));

class WorkerControlado {
  static instancias: WorkerControlado[] = [];
  onmessage: ((evento: MessageEvent<RespuestaFiltro>) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessageerror: (() => void) | null = null;
  solicitudes: SolicitudFiltro[] = [];
  terminado = false;

  constructor() {
    WorkerControlado.instancias.push(this);
  }

  postMessage(solicitud: SolicitudFiltro): void {
    this.solicitudes.push(solicitud);
  }

  terminate(): void {
    this.terminado = true;
  }

  responder(respuesta: RespuestaFiltro): void {
    this.onmessage?.(new MessageEvent<RespuestaFiltro>('message', { data: respuesta }));
  }
}

async function esperarResultado(fixture: ComponentFixture<CatalogoExploradorComponent>): Promise<void> {
  await vi.waitFor(() => {
    fixture.detectChanges();
    expect(fixture.componentInstance.procesando).toBe(false);
  });
  fixture.detectChanges();
}

describe('CatalogoExploradorComponent (aislado, sin API)', () => {
  beforeEach(() => TestBed.configureTestingModule({ imports: [CatalogoExploradorComponent], providers: [provideRouter([])] }));
  afterEach(() => {
    vi.unstubAllGlobals();
    WorkerControlado.instancias = [];
  });

  it('muestra carga sin fabricar productos', () => {
    const fixture = TestBed.createComponent(CatalogoExploradorComponent);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Cargando catálogo');
    expect(fixture.nativeElement.querySelectorAll('.catalogo__producto')).toHaveLength(0);
  });

  it('distingue error y solicita reintentar sin ejecutar peticiones', () => {
    const fixture = TestBed.createComponent(CatalogoExploradorComponent);
    fixture.componentRef.setInput('estado', 'error');
    fixture.detectChanges();
    const avisos = vi.fn();
    fixture.componentInstance.reintentarSolicitado.subscribe(avisos);
    fixture.nativeElement.querySelector('ion-button').click();
    expect(avisos).toHaveBeenCalledOnce();
    expect(fixture.nativeElement.textContent).toContain('Comprueba tu conexión');
  });

  it('muestra un vacío real si no recibió productos', () => {
    const fixture = TestBed.createComponent(CatalogoExploradorComponent);
    fixture.componentRef.setInput('estado', 'listo');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Aún no hay productos');
  });

  it('filtra sin acentos y combina categoría, disponibilidad y orden sin mutar la entrada', async () => {
    const fixture = TestBed.createComponent(CatalogoExploradorComponent);
    fixture.componentRef.setInput('estado', 'listo');
    fixture.componentRef.setInput('productos', productos);
    fixture.detectChanges();
    await esperarResultado(fixture);

    const componente = fixture.componentInstance;
    const buscar = fixture.nativeElement.querySelector('#catalogo-busqueda') as HTMLInputElement;
    buscar.value = 'ambar';
    buscar.dispatchEvent(new Event('input'));
    await esperarResultado(fixture);
    expect(componente.resultados.map((item) => item.id)).toEqual(['a']);

    buscar.value = '';
    buscar.dispatchEvent(new Event('input'));
    const categoria = fixture.nativeElement.querySelector('#catalogo-categoria') as HTMLSelectElement;
    categoria.value = 'Bebidas';
    categoria.dispatchEvent(new Event('change'));
    const disponibilidad = fixture.nativeElement.querySelector('#catalogo-disponibilidad') as HTMLSelectElement;
    disponibilidad.value = 'disponibles';
    disponibilidad.dispatchEvent(new Event('change'));
    const orden = fixture.nativeElement.querySelector('#catalogo-orden') as HTMLSelectElement;
    orden.value = 'precio-asc';
    orden.dispatchEvent(new Event('change'));
    await esperarResultado(fixture);
    expect(componente.resultados.map((item) => item.id)).toEqual(['c', 'a']);
    expect(productos.map((item) => item.id)).toEqual(['a', 'b', 'c']);
    expect(fixture.nativeElement.textContent).not.toContain('Tinto');
  });

  it('ofrece restablecer los filtros al no encontrar coincidencias', async () => {
    const fixture = TestBed.createComponent(CatalogoExploradorComponent);
    fixture.componentRef.setInput('estado', 'listo');
    fixture.componentRef.setInput('productos', productos);
    fixture.componentInstance.busqueda = 'sin coincidencias';
    fixture.detectChanges();
    await esperarResultado(fixture);
    expect(fixture.nativeElement.textContent).toContain('No hay coincidencias');
    fixture.nativeElement.querySelector('.catalogo__restablecer').click();
    await esperarResultado(fixture);
    expect(fixture.nativeElement.querySelectorAll('.catalogo__producto')).toHaveLength(3);
  });

  it('muestra progreso y resultados en lotes cuando Worker no existe', async () => {
    vi.stubGlobal('Worker', undefined);
    const fixture = TestBed.createComponent(CatalogoExploradorComponent);
    fixture.componentRef.setInput('estado', 'listo');
    fixture.componentRef.setInput('productos', productos);
    fixture.detectChanges();

    expect(fixture.componentInstance.modoProcesamiento).toBe('hilo');
    expect(fixture.nativeElement.textContent).toContain('Procesando catálogo');
    expect(fixture.nativeElement.querySelector('progress').getAttribute('value')).toBe('0');
    await esperarResultado(fixture);
    expect(fixture.nativeElement.querySelectorAll('.catalogo__producto')).toHaveLength(3);
    expect(fixture.componentInstance.progreso).toBe(100);
  });

  it('cancela el Worker anterior y agrupa una ráfaga de filtros sobre 1000 productos', async () => {
    vi.stubGlobal('Worker', WorkerControlado);
    const fixture = TestBed.createComponent(CatalogoExploradorComponent);
    fixture.componentRef.setInput('estado', 'listo');
    fixture.componentRef.setInput('productos', milProductos);
    fixture.detectChanges();
    const anterior = WorkerControlado.instancias[0];
    expect(anterior.solicitudes[0].productos).toHaveLength(1000);

    for (let indice = 0; indice < 40; indice++) {
      fixture.componentInstance.busqueda = `consulta-${indice}`;
      fixture.componentInstance.actualizarFiltros();
    }
    expect(anterior.terminado).toBe(true);
    expect(WorkerControlado.instancias).toHaveLength(1);
    await vi.waitFor(() => expect(WorkerControlado.instancias).toHaveLength(2));
    const ultimo = WorkerControlado.instancias[1];
    expect(ultimo.solicitudes).toHaveLength(1);
    expect(ultimo.solicitudes[0].productos).toHaveLength(1000);
    expect(ultimo.solicitudes[0].filtros.busqueda).toBe('consulta-39');

    anterior.responder({ id: anterior.solicitudes[0].id, resultados: milProductos, categorias: ['Bebidas'] });
    anterior.onerror?.();
    expect(fixture.componentInstance.procesando).toBe(true);
    ultimo.responder(procesarEnWorker(ultimo.solicitudes[0]));
    fixture.detectChanges();
    expect(fixture.componentInstance.resultados).toHaveLength(0);
    expect(fixture.componentInstance.procesando).toBe(false);
  });

  it('usa el último filtro y el indicador al fallar un Worker activo', async () => {
    vi.stubGlobal('Worker', WorkerControlado);
    const fixture = TestBed.createComponent(CatalogoExploradorComponent);
    fixture.componentRef.setInput('estado', 'listo');
    fixture.componentRef.setInput('productos', milProductos);
    fixture.detectChanges();
    const buscar = fixture.nativeElement.querySelector('#catalogo-busqueda') as HTMLInputElement;
    buscar.value = 'Producto sintético 999';
    buscar.dispatchEvent(new Event('input'));
    expect(WorkerControlado.instancias[0].terminado).toBe(true);
    await vi.waitFor(() => expect(WorkerControlado.instancias).toHaveLength(2));
    WorkerControlado.instancias[1].onmessageerror?.();
    fixture.detectChanges();
    expect(fixture.componentInstance.modoProcesamiento).toBe('hilo');
    expect(fixture.nativeElement.textContent).toContain('Filtrando en el dispositivo');
    await esperarResultado(fixture);
    expect(fixture.componentInstance.resultados.map((producto) => producto.id)).toEqual(['producto-999']);
    expect(WorkerControlado.instancias[1].terminado).toBe(true);
  });

  it('sustituye productos con un Worker ocupado e ignora respuestas del catálogo anterior', () => {
    vi.stubGlobal('Worker', WorkerControlado);
    const fixture = TestBed.createComponent(CatalogoExploradorComponent);
    fixture.componentRef.setInput('estado', 'listo');
    fixture.componentRef.setInput('productos', milProductos);
    fixture.detectChanges();
    const anterior = WorkerControlado.instancias[0];
    const nuevos: ProductoCatalogoVista[] = [{ ...productos[2], id: 'nuevo' }];
    fixture.componentRef.setInput('productos', nuevos);
    fixture.detectChanges();
    expect(anterior.terminado).toBe(true);
    expect(WorkerControlado.instancias).toHaveLength(2);
    const actual = WorkerControlado.instancias[1];
    expect(actual.solicitudes[0].productos).toBe(nuevos);
    anterior.responder({ id: anterior.solicitudes[0].id, resultados: milProductos, categorias: ['Bebidas'] });
    expect(fixture.componentInstance.procesando).toBe(true);
    actual.responder(procesarEnWorker(actual.solicitudes[0]));
    fixture.detectChanges();
    expect(fixture.componentInstance.resultados.map((producto) => producto.id)).toEqual(['nuevo']);
    fixture.destroy();
    expect(actual.terminado).toBe(true);
  });

  it('cancela el Worker y el filtro pendiente al destruir la vista', async () => {
    vi.stubGlobal('Worker', WorkerControlado);
    const fixture = TestBed.createComponent(CatalogoExploradorComponent);
    fixture.componentRef.setInput('estado', 'listo');
    fixture.componentRef.setInput('productos', milProductos);
    fixture.detectChanges();
    const anterior = WorkerControlado.instancias[0];
    fixture.componentInstance.busqueda = 'nueva búsqueda';
    fixture.componentInstance.actualizarFiltros();
    fixture.destroy();
    expect(anterior.terminado).toBe(true);
    await new Promise<void>((resolver) => setTimeout(resolver, 160));
    expect(WorkerControlado.instancias).toHaveLength(1);
    anterior.responder({ id: anterior.solicitudes[0].id, resultados: milProductos, categorias: [] });
    expect(fixture.componentInstance.resultados).toHaveLength(0);
  });

  it('recupera la imagen al cambiar su URL para el mismo producto', async () => {
    vi.stubGlobal('Worker', undefined);
    const fixture = TestBed.createComponent(CatalogoExploradorComponent);
    fixture.componentRef.setInput('estado', 'listo');
    fixture.componentRef.setInput('productos', [{ ...productos[0], imagenUrl: '/imagen-antigua.jpg' }]);
    fixture.detectChanges();
    await esperarResultado(fixture);
    const imagen = fixture.nativeElement.querySelector('img') as HTMLImageElement;
    imagen.dispatchEvent(new Event('error'));
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Imagen no disponible');

    fixture.componentRef.setInput('productos', [{ ...productos[0], imagenUrl: '/imagen-nueva.jpg' }]);
    fixture.detectChanges();
    await esperarResultado(fixture);
    expect(fixture.nativeElement.querySelector('img').getAttribute('src')).toBe('/imagen-nueva.jpg');
  });

  it('filtra y ordena en la función ejecutada por el Worker sin mutar los datos', () => {
    const respuesta = procesarEnWorker({
      id: 42,
      productos,
      filtros: { busqueda: '', categoria: 'Bebidas', disponibilidad: 'disponibles', orden: 'precio-asc' },
    });
    expect(respuesta.id).toBe(42);
    expect(respuesta.resultados.map((producto) => producto.id)).toEqual(['c', 'a']);
    expect(respuesta.categorias).toEqual(['Bebidas', 'Vinos']);
    expect(productos.map((producto) => producto.id)).toEqual(['a', 'b', 'c']);
  });

  it('limita el renderizado a 24 productos y permite mostrar la siguiente tanda', async () => {
    vi.stubGlobal('Worker', undefined);
    const muchos = Array.from({ length: 30 }, (_, indice) => ({
      ...productos[0],
      id: String(indice),
      nombre: `Prueba ${indice}`,
    }));
    const fixture = TestBed.createComponent(CatalogoExploradorComponent);
    fixture.componentRef.setInput('estado', 'listo');
    fixture.componentRef.setInput('productos', muchos);
    fixture.detectChanges();
    await esperarResultado(fixture);
    expect(fixture.nativeElement.querySelectorAll('.catalogo__producto')).toHaveLength(24);
    fixture.nativeElement.querySelector('.catalogo__restablecer').click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('.catalogo__producto')).toHaveLength(30);
  });
});
