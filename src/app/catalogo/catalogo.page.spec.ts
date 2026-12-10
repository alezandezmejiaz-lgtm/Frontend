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

  it('preserva la ruta home y la redirección de inicio', () => {
    expect(routes.find((ruta) => ruta.path === 'home')?.loadComponent).toBeDefined();
    expect(routes.find((ruta) => ruta.path === '')?.redirectTo).toBe('acceso');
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
    expect(vista?.querySelector('a')?.getAttribute('href')).toBe('/home');
    expect(llamadasFetch).not.toHaveBeenCalled();
    expect(enviosXHR).not.toHaveBeenCalled();
  });

  it('navega desde el enlace de Home hasta el aviso sin usar fetch/XHR', async () => {
    const llamadasFetch = vi.fn();
    vi.stubGlobal('fetch', llamadasFetch);
    const enviosXHR = vi.spyOn(XMLHttpRequest.prototype, 'send').mockImplementation(() => {
      throw new Error('Envío XHR bloqueado durante la prueba.');
    });
    TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
    const navegador = await RouterTestingHarness.create();
    await navegador.navigateByUrl('/home');

    const enlace = navegador.routeNativeElement?.querySelector('.confirmation__catalogo') as HTMLAnchorElement;
    expect(enlace.getAttribute('href')).toBe('/catalogo');
    enlace.click();
    await vi.waitFor(() => expect(TestBed.inject(Router).url).toBe('/catalogo'));

    expect(navegador.routeNativeElement?.textContent).toContain('Catálogo no disponible');
    expect(llamadasFetch).not.toHaveBeenCalled();
    expect(enviosXHR).not.toHaveBeenCalled();
  });
});
