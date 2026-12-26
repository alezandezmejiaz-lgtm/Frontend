import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { TestBed } from '@angular/core/testing';

import { routes } from '../app.routes';
import { CatalogoPage } from './catalogo.page';

describe('Ruta informativa de catálogo sin integración Backend', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('la ruta home redirige al catálogo sin página de plantilla y la raíz sigue yendo a acceso', () => {
    const home = routes.find((ruta) => ruta.path === 'home');
    expect(home?.redirectTo).toBe('catalogo');
    expect(home?.pathMatch).toBe('full');
    expect(home?.loadComponent).toBeUndefined();
    expect(routes.find((ruta) => ruta.path === '')).toMatchObject({ redirectTo: 'acceso', pathMatch: 'full' });
    expect(routes.find((ruta) => ruta.path === 'catalogo')?.loadComponent).toBeDefined();
    expect(routes.find((ruta) => ruta.path === 'acceso')?.loadComponent).toBeDefined();
  });

  it('monta el aviso sin productos ni llamadas fetch/XHR durante la navegación de prueba', async () => {
    const llamadasFetch = vi.fn();
    vi.stubGlobal('fetch', llamadasFetch);
    const enviosXHR = vi.spyOn(XMLHttpRequest.prototype, 'send').mockImplementation(() => {
      throw new Error('Envío XHR bloqueado durante la prueba.');
    });
    TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
    const navegador = await RouterTestingHarness.create();
    await navegador.navigateByUrl('/catalogo', CatalogoPage);

    const vista = navegador.routeNativeElement;
    expect(vista?.querySelectorAll('h1')).toHaveLength(1);
    expect(vista?.querySelector('h1')?.textContent).toContain('Catálogo de Licorería Junín Currinchero');
    expect(vista?.querySelector('h2')?.textContent).toContain('Catálogo y búsqueda');
    expect(vista?.textContent).toContain('Catálogo no disponible');
    expect(vista?.textContent).toContain('Todavía no podemos mostrar productos');
    expect(vista?.querySelectorAll('.catalogo__producto')).toHaveLength(0);
    expect(vista?.querySelector('ion-button')).toBeNull();
    expect(vista?.querySelector('a')?.getAttribute('href')).toBe('/acceso');
    expect(llamadasFetch).not.toHaveBeenCalled();
    expect(enviosXHR).not.toHaveBeenCalled();
  });

  it('navegar a /home termina en /catalogo con el aviso, sin la plantilla y sin usar fetch/XHR', async () => {
    const llamadasFetch = vi.fn();
    vi.stubGlobal('fetch', llamadasFetch);
    const enviosXHR = vi.spyOn(XMLHttpRequest.prototype, 'send').mockImplementation(() => {
      throw new Error('Envío XHR bloqueado durante la prueba.');
    });
    TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
    const navegador = await RouterTestingHarness.create();
    await navegador.navigateByUrl('/home', CatalogoPage);

    expect(TestBed.inject(Router).url).toBe('/catalogo');
    const vista = navegador.routeNativeElement;
    expect(vista?.textContent).toContain('Catálogo no disponible');
    expect(vista?.textContent).not.toContain('Tu aplicación ha sido creada correctamente');
    expect(vista?.querySelector('.confirmation__catalogo')).toBeNull();
    expect(llamadasFetch).not.toHaveBeenCalled();
    expect(enviosXHR).not.toHaveBeenCalled();
  });

  it('la raíz y /home no cambian el flujo de acceso: la raíz sigue en /acceso', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
    const navegador = await RouterTestingHarness.create();
    await navegador.navigateByUrl('/');
    expect(TestBed.inject(Router).url).toBe('/acceso');
  });
});
