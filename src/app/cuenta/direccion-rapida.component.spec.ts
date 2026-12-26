import { TestBed } from '@angular/core/testing';
import { vi } from 'vitest';
import { DireccionRapidaComponent } from './direccion-rapida.component';
import { DireccionError, DireccionesService } from './direcciones.service';
import { CARGAR_LEAFLET } from '../mapa/mapa-punto.component';

describe('DireccionRapidaComponent · crear dirección dentro del flujo de compra', () => {
  const api = { guardar: vi.fn(), cobertura: vi.fn() };
  const nueva = { id_direccion: '7', direccion: 'Calle Nueva', referencia: null, latitud: '-0.93440000', longitud: '-80.21280000', principal: false };

  beforeEach(() => {
    api.guardar.mockReset().mockResolvedValue(nueva);
    api.cobertura.mockReset().mockResolvedValue(true);
    TestBed.configureTestingModule({ providers: [
      { provide: DireccionesService, useValue: api },
      { provide: CARGAR_LEAFLET, useValue: () => Promise.reject(new Error('no_disponible')) },
    ] });
  });
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

  function abrir(total = 1) {
    const fixture = TestBed.createComponent(DireccionRapidaComponent);
    fixture.componentRef.setInput('total', total);
    fixture.detectChanges();
    const guardada = vi.fn();
    const cancelada = vi.fn();
    const sesionVencida = vi.fn();
    fixture.componentInstance.guardada.subscribe(guardada);
    fixture.componentInstance.cancelada.subscribe(cancelada);
    fixture.componentInstance.sesionVencida.subscribe(sesionVencida);
    return { fixture, pagina: fixture.componentInstance, guardada, cancelada, sesionVencida, raiz: fixture.nativeElement as HTMLElement };
  }

  it('exige dirección escrita y ubicación, y no llama al Backend con datos incompletos', async () => {
    const { pagina, fixture, raiz } = abrir();
    await pagina.guardar();
    fixture.detectChanges();
    expect(api.guardar).not.toHaveBeenCalled();
    expect(raiz.textContent).toContain('Escriba una dirección válida');
    expect(raiz.textContent).toContain('indique el punto en el mapa o ambas coordenadas');
    pagina.direccion.set('Calle Nueva');
    pagina.cambiarCoordenada('latitud', '-0.9');
    await pagina.guardar();
    expect(pagina.errorUbicacion()).toContain('punto en el mapa o ambas coordenadas');
    pagina.cambiarCoordenada('longitud', 'abc');
    expect(pagina.errorUbicacion()).toContain('hasta 8 decimales');
    pagina.referencia.set('con\u0000control');
    await pagina.guardar();
    expect(pagina.errorReferencia()).toContain('referencia válida');
    expect(api.guardar).not.toHaveBeenCalled();
  });

  it('guarda con el punto del mapa y emite la dirección creada sin cambiar la dirección principal existente', async () => {
    const { pagina, guardada } = abrir(2);
    pagina.direccion.set('  Calle Nueva  ');
    pagina.referencia.set('  Frente al parque ');
    pagina.marcarPunto({ latitud: '-0.93440000', longitud: '-80.21280000' });
    expect(pagina.avisoMapa()).toContain('Punto elegido');
    await pagina.guardar();
    expect(api.guardar).toHaveBeenCalledOnce();
    expect(api.guardar).toHaveBeenCalledWith({
      direccion: 'Calle Nueva', referencia: 'Frente al parque', latitud: '-0.93440000', longitud: '-80.21280000', principal: false,
    });
    expect(guardada).toHaveBeenCalledWith(nueva);
    expect(pagina.guardando()).toBe(false);
  });

  it('la primera dirección del usuario se pide como principal y las coordenadas manuales se aceptan', async () => {
    const { pagina } = abrir(0);
    pagina.direccion.set('Calle Nueva');
    pagina.cambiarCoordenada('latitud', ' -0.9344 ');
    pagina.cambiarCoordenada('longitud', '-80.2128');
    await pagina.guardar();
    expect(api.guardar).toHaveBeenCalledWith(expect.objectContaining({ latitud: '-0.9344', longitud: '-80.2128', referencia: null, principal: true }));
  });

  it('consulta la cobertura informativa solo con el último punto y no bloquea el guardado si está fuera', async () => {
    vi.useFakeTimers();
    api.cobertura.mockResolvedValue(false);
    const { pagina } = abrir();
    pagina.marcarPunto({ latitud: '-0.93000000', longitud: '-80.21000000' });
    pagina.marcarPunto({ latitud: '-0.93440000', longitud: '-80.21280000' });
    expect(pagina.avisoCobertura()).toContain('Comprobando la cobertura');
    await vi.advanceTimersByTimeAsync(400);
    expect(api.cobertura).toHaveBeenCalledOnce();
    expect(api.cobertura).toHaveBeenCalledWith('-0.93440000', '-80.21280000');
    expect(pagina.avisoCobertura()).toContain('fuera de la cobertura de domicilio de Junín');
    pagina.direccion.set('Calle Lejana');
    await pagina.guardar();
    expect(api.guardar).toHaveBeenCalledOnce();
  });

  it('un fallo de la consulta de cobertura lo deja claro sin impedir guardar y una coordenada inválida no consulta', async () => {
    vi.useFakeTimers();
    api.cobertura.mockRejectedValue(new Error('red'));
    const { pagina } = abrir();
    pagina.cambiarCoordenada('latitud', 'x');
    pagina.cambiarCoordenada('longitud', '-80.2');
    await vi.advanceTimersByTimeAsync(400);
    expect(api.cobertura).not.toHaveBeenCalled();
    pagina.cambiarCoordenada('latitud', '-0.9');
    await vi.advanceTimersByTimeAsync(400);
    expect(pagina.avisoCobertura()).toContain('No se pudo verificar la cobertura');
  });

  it('muestra una ayuda no bloqueante cuando las coordenadas parecen estar fuera de Ecuador', async () => {
    const { pagina } = abrir();
    pagina.direccion.set('Calle Lejana');
    pagina.cambiarCoordenada('latitud', '40.4168');
    pagina.cambiarCoordenada('longitud', '-3.7038');
    expect(pagina.avisoRango()).toContain('fuera de Ecuador');
    await pagina.guardar();
    expect(api.guardar).toHaveBeenCalledOnce();
  });

  it.each([
    [400, 'entrada_invalida', 'Revise la dirección y las coordenadas'],
    [409, 'limite_direcciones', 'límite de 5 direcciones'],
    [422, 'fuera_de_cobertura', 'fuera de la cobertura'],
    [429, 'demasiados_intentos', 'Demasiadas solicitudes'],
    [0, 'sin_conexion', 'Sin conexión'],
  ])('error %i %s: mensaje en español y los datos escritos se conservan', async (estado, codigo, texto) => {
    api.guardar.mockRejectedValue(new DireccionError(estado, codigo));
    const { pagina, guardada, fixture, raiz } = abrir();
    pagina.direccion.set('Calle Nueva');
    pagina.cambiarCoordenada('latitud', '-0.9344');
    pagina.cambiarCoordenada('longitud', '-80.2128');
    await pagina.guardar();
    fixture.detectChanges();
    expect(raiz.querySelector('[role="alert"]')?.textContent).toContain(texto);
    expect(pagina.direccion()).toBe('Calle Nueva');
    expect(guardada).not.toHaveBeenCalled();
    expect(pagina.guardando()).toBe(false);
  });

  it('401 avisa a la página para volver a acceso sin mostrar un error genérico', async () => {
    api.guardar.mockRejectedValue(new DireccionError(401, 'sesion_no_valida'));
    const { pagina, sesionVencida } = abrir();
    pagina.direccion.set('Calle Nueva');
    pagina.cambiarCoordenada('latitud', '-0.9344');
    pagina.cambiarCoordenada('longitud', '-80.2128');
    await pagina.guardar();
    expect(sesionVencida).toHaveBeenCalledOnce();
    expect(pagina.aviso()).toBe('');
  });

  it('con cinco direcciones no permite agregar otra ni llama al Backend', async () => {
    const { pagina, fixture, raiz, cancelada } = abrir(5);
    fixture.detectChanges();
    expect(raiz.textContent).toContain('Alcanzó el límite de 5 direcciones');
    expect(raiz.querySelector('form')).toBeNull();
    await pagina.guardar();
    expect(api.guardar).not.toHaveBeenCalled();
    (Array.from(raiz.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Cerrar') as HTMLButtonElement).click();
    expect(cancelada).toHaveBeenCalledOnce();
  });

  it('evita un doble guardado y Cancelar no envía nada', async () => {
    let liberar: (valor: unknown) => void = () => undefined;
    api.guardar.mockImplementation(() => new Promise((resolver) => { liberar = resolver; }));
    const { pagina, guardada, raiz, cancelada, fixture } = abrir();
    pagina.direccion.set('Calle Nueva');
    pagina.cambiarCoordenada('latitud', '-0.9344');
    pagina.cambiarCoordenada('longitud', '-80.2128');
    const primero = pagina.guardar();
    await pagina.guardar();
    expect(api.guardar).toHaveBeenCalledOnce();
    liberar(nueva);
    await primero;
    expect(guardada).toHaveBeenCalledOnce();
    fixture.detectChanges();
    (Array.from(raiz.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Cancelar') as HTMLButtonElement).click();
    expect(cancelada).toHaveBeenCalledOnce();
  });
});
