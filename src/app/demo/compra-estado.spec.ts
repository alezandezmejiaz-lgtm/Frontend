import { EstadoCompra, type CompraGuardada } from './compra-estado';
import type { Cotizacion } from './pedidos.service';

// DOBLE declarado: token ficticio y Web Storage de jsdom. No hay Backend real.
const cotizacion = { token: 'dos.partes', total_cotizado: '25.00', detalles: [{ id_producto: '1', cantidad: 1 }] } as Cotizacion;
const compra: CompraGuardada = { fase: 'sin_enviar', cotizacion, observaciones: 'Dato privado' };

describe('EstadoCompra · memoria por titular, sin persistencia', () => {
  beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });
  afterEach(() => { localStorage.clear(); sessionStorage.clear(); });

  it('mantiene fases en la carga actual, sin guardar token, observaciones ni líneas en Web Storage', () => {
    const estado = new EstadoCompra();
    for (const fase of ['sin_enviar', 'enviando', 'resultado_desconocido', 'enviado'] as const) {
      estado.guardar('1', { ...compra, fase });
      expect(estado.leer('1')?.fase).toBe(fase);
      expect(localStorage.length).toBe(0);
      expect(sessionStorage.length).toBe(0);
    }
    expect(new EstadoCompra().leer('1')).toBeNull(); // Simula recarga de la aplicación.
  });

  it('401 reduce solo a token y fase en memoria; otro titular elimina el marcador de inmediato', () => {
    const estado = new EstadoCompra();
    estado.guardar('1', { ...compra, fase: 'enviando' });
    estado.reducirEnMemoria('1');
    expect(estado.leer('1')).toEqual({ token: cotizacion.token, fase: 'resultado_desconocido' });
    estado.vincular('2');
    expect(estado.leer('2')).toBeNull();
    estado.vincular('1');
    expect(estado.leer('1')).toBeNull();
    expect(localStorage.length + sessionStorage.length).toBe(0);
  });

  it('una reducción tardía del titular anterior nunca re-vincula ni borra la compra del actual', () => {
    const estado = new EstadoCompra();
    estado.guardar('1', { ...compra, fase: 'enviando' });
    estado.vincular('2');
    estado.guardar('2', { ...compra, fase: 'sin_enviar' });
    estado.reducirEnMemoria('1');
    expect(estado.leer('2')?.fase).toBe('sin_enviar');
  });

  it('tras cierre voluntario borra incluso el marcador incierto; estados resueltos no se retienen', () => {
    const estado = new EstadoCompra();
    estado.guardar('1', { ...compra, fase: 'resultado_desconocido' });
    estado.eliminar('1');
    expect(estado.leer('1')).toBeNull();
    estado.guardar('1', { ...compra, fase: 'enviado' });
    estado.reducirEnMemoria('1');
    expect(estado.leer('1')).toBeNull();
  });

  it('purga claves legacy de ambos almacenamientos sin borrar claves ajenas; valida titular', () => {
    localStorage.setItem('currinchero:compra:1', JSON.stringify(compra));
    sessionStorage.setItem('currinchero:compra:2', cotizacion.token);
    localStorage.setItem('otra-clave', 'conservar');
    const estado = new EstadoCompra();
    estado.vincular('1');
    expect(localStorage.getItem('currinchero:compra:1')).toBeNull();
    expect(sessionStorage.getItem('currinchero:compra:2')).toBeNull();
    expect(localStorage.getItem('otra-clave')).toBe('conservar');
    expect(() => estado.leer('../2')).toThrow('sesion_no_valida');
  });
});
