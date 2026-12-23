import { CarritoService } from './carrito.service';

describe('CarritoService', () => {
  const servicio = new CarritoService();
  const lineas = [{ id_producto: 1, cantidad: 3 }];

  beforeEach(() => localStorage.clear());
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); localStorage.clear(); });

  it('guarda únicamente fecha, ID y cantidad, sin mezclar titulares', () => {
    expect(servicio.guardar('1', lineas)).toBe(true);
    expect(JSON.parse(localStorage.getItem('currinchero:carrito:1')!)).toEqual({ modificado_en: expect.any(Number), lineas });
    expect(servicio.leer('2').lineas).toEqual([]);
    expect(servicio.leer(null).lineas).toEqual([]);
    expect(servicio.guardar('2', [{ id_producto: 2, cantidad: 1 }])).toBe(true);
    expect(servicio.limpiar('1')).toBe(true);
    expect(servicio.leer('1').lineas).toEqual([]);
    expect(servicio.leer('2').lineas).toEqual([{ id_producto: 2, cantidad: 1 }]);
  });

  it('vence exactamente a las 24 horas desde la última modificación y una revalidación no renueva el plazo', () => {
    vi.useFakeTimers();
    const inicio = new Date('2026-12-23T12:00:00.000Z').getTime();
    vi.setSystemTime(inicio);
    expect(servicio.guardar('1', lineas)).toBe(true);
    vi.setSystemTime(inicio + 24 * 60 * 60 * 1000 - 1);
    const lectura = servicio.leer('1');
    expect(lectura.lineas).toEqual(lineas);
    const resultado = servicio.revalidar(lectura.lineas, [{ id: 1, disponible: true, stock: 2, precio: 10 }]);
    expect(resultado).toEqual({ lineas: [{ id_producto: 1, cantidad: 2 }], ajustadas: true });
    expect(servicio.guardar('1', resultado.lineas, lectura.modificado_en!)).toBe(true);
    vi.setSystemTime(inicio + 24 * 60 * 60 * 1000);
    expect(servicio.leer('1')).toEqual({ lineas: [], modificado_en: null, aviso: expect.stringContaining('venció') });
    expect(localStorage.getItem('currinchero:carrito:1')).toBeNull();
  });

  it('elimina ausentes y agotados y reduce cantidades sin confiar en precio o stock persistidos', () => {
    expect(servicio.revalidar([{ id_producto: 1, cantidad: 4 }, { id_producto: 2, cantidad: 1 }, { id_producto: 3, cantidad: 2 }],
      [{ id: 1, disponible: true, precio: 12.5, stock: 2 }, { id: 3, disponible: false, precio: 3, stock: 9 }]))
      .toEqual({ lineas: [{ id_producto: 1, cantidad: 2 }], ajustadas: true });
  });

  it('descarta almacenamiento corrupto, contenido extra y cantidades inválidas', () => {
    const clave = 'currinchero:carrito:1';
    for (const valor of ['{', JSON.stringify({ modificado_en: Date.now(), lineas: [{ id_producto: 1, cantidad: 0 }] }),
      JSON.stringify({ modificado_en: Date.now(), lineas: [{ id_producto: 1, cantidad: 1, precio: 12 }] })]) {
      localStorage.setItem(clave, valor);
      expect(servicio.leer('1').aviso).toContain('dañado');
      expect(localStorage.getItem(clave)).toBeNull();
    }
    expect(servicio.guardar('1', [{ id_producto: 1, cantidad: 1000 }])).toBe(false);
  });
});
