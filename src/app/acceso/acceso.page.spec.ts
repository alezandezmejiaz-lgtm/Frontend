import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';

import { AccesoPage } from './acceso.page';

describe('AccesoPage (solo demostración)', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
  });

  it('no aplica la reserva de barras Android al anfitrión web', () => {
    const fixture = TestBed.createComponent(AccesoPage);
    fixture.detectChanges();
    expect(fixture.componentInstance.nativo).toBe(false);
    expect((fixture.nativeElement as HTMLElement).classList.contains('acceso-nativo')).toBe(false);
  });

  it('no precarga credenciales ni envía datos a la red', () => {
    const fetchEspia = vi.spyOn(globalThis, 'fetch');
    try {
      const pagina = TestBed.createComponent(AccesoPage).componentInstance;
      expect(pagina.formulario.controls.correo.value).toBe('');
      expect(pagina.formulario.controls.contrasena.value).toBe('');
      pagina.enviar();
      expect(pagina.error('correo')).toBe('Este campo es obligatorio.');
      expect(fetchEspia).not.toHaveBeenCalled();
    } finally {
      fetchEspia.mockRestore();
    }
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

  it('limpia la contraseña sin mostrar error tras el aviso; un nuevo envío vuelve a validarla', () => {
    vi.useFakeTimers();
    const fixture = TestBed.createComponent(AccesoPage);
    try {
      const pagina = fixture.componentInstance;
      fixture.detectChanges();
      pagina.formulario.patchValue({ correo: 'ejemplo@test.local', contrasena: 'clave-segura' });
      pagina.enviar();
      expect(pagina.procesando()).toBe(true);
      vi.advanceTimersByTime(800);
      fixture.detectChanges();
      expect(pagina.aviso()).toBe('inicio');
      expect(pagina.formulario.controls.contrasena.value).toBe('');
      expect(pagina.formulario.controls.contrasena.touched).toBe(false);
      expect(pagina.enviado()).toBe(false);
      expect(pagina.error('contrasena')).toBeNull();
      expect(fixture.nativeElement.querySelector('#error-contrasena')).toBeNull();
      pagina.enviar();
      expect(pagina.error('contrasena')).toBe('Este campo es obligatorio.');
    } finally {
      fixture.destroy();
      vi.useRealTimers();
    }
  });
});
