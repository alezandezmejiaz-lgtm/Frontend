import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';

import { routes } from '../app.routes';
import { HomePage } from './home.page';

describe('HomePage', () => {
  let component: HomePage;
  let fixture: ComponentFixture<HomePage>;

  beforeEach(async () => {
    TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
    fixture = TestBed.createComponent(HomePage);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('ofrece acceso informativo al catálogo sin prometer productos', () => {
    const enlace = fixture.nativeElement.querySelector('.confirmation__catalogo') as HTMLAnchorElement;
    expect(enlace.getAttribute('href')).toBe('/catalogo');
    expect(enlace.textContent).toContain('Consultar estado del catálogo');
  });
});
