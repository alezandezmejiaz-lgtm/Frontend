import { TestBed } from '@angular/core/testing';
import { App } from '@capacitor/app';
import { EventosCatalogoService, type AvisoCatalogo } from './eventos-catalogo.service';

describe('EventosCatalogoService', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(App, 'addListener').mockResolvedValue({ remove: vi.fn() });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('abre una conexión con la URL de apiUrl, agrupa cambios y activa el sondeo tras tres fallos', () => {
    const flujos: FuenteDoble[] = [];
    class FuenteDoble {
      onopen: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readonly close = vi.fn();
      private cambio: ((evento: MessageEvent) => void) | null = null;
      constructor(readonly url: string) { flujos.push(this); }
      addEventListener(nombre: string, recibir: (evento: MessageEvent) => void): void {
        if (nombre === 'cambio') this.cambio = recibir;
      }
      emitir(recurso: 'catalogo' | 'negocio'): void {
        this.cambio?.(new MessageEvent('cambio', { data: JSON.stringify({ recurso, v: 1 }) }));
      }
    }
    vi.stubGlobal('EventSource', FuenteDoble);
    const servicio = TestBed.inject(EventosCatalogoService);
    const eventos: AvisoCatalogo[] = [];
    const recibir = (aviso: AvisoCatalogo) => eventos.push(aviso);
    const cancelar = servicio.suscribir(recibir);
    servicio.activar(recibir, true);
    expect(flujos).toHaveLength(1);
    expect(flujos[0].url).toBe('/api/catalogo/eventos');
    flujos[0].onopen?.();
    flujos[0].emitir('catalogo');
    flujos[0].emitir('catalogo');
    vi.advanceTimersByTime(250);
    expect(eventos.filter((aviso) => aviso === 'catalogo')).toHaveLength(1);
    flujos[0].onerror?.();
    flujos[0].onerror?.();
    flujos[0].onerror?.();
    expect(flujos[0].close).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(5000);
    expect(eventos).toContain('sondeo');
    expect(flujos).toHaveLength(2);
    flujos[1].onopen?.();
    eventos.length = 0;
    vi.advanceTimersByTime(5000);
    expect(eventos).not.toContain('sondeo');
    cancelar();
    expect(flujos[1].close).toHaveBeenCalledOnce();
  });

  it('sin EventSource solo sondea con vista visible y detiene toda actividad al ocultarla', () => {
    vi.stubGlobal('EventSource', undefined);
    const servicio = TestBed.inject(EventosCatalogoService);
    const eventos: AvisoCatalogo[] = [];
    const recibir = (aviso: AvisoCatalogo) => eventos.push(aviso);
    const cancelar = servicio.suscribir(recibir);
    servicio.activar(recibir, true);
    vi.advanceTimersByTime(5000);
    expect(eventos).toContain('sondeo');
    servicio.activar(recibir, false);
    eventos.length = 0;
    vi.advanceTimersByTime(10000);
    expect(eventos).toEqual([]);
    servicio.activar(recibir, true);
    vi.advanceTimersByTime(250);
    expect(eventos).toContain('catalogo');
    cancelar();
  });
});
