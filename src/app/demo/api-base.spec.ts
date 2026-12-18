import { imagenBackendUrl, resolverBaseApi } from './api-base';

describe('base API: web y Android', () => {
  it('web mantiene la ruta relativa y su proxy', () => {
    expect(resolverBaseApi('/api', false)).toBe('/api');
  });

  it('Android exige una URL HTTPS configurada y rechaza HTTP', () => {
    expect(() => resolverBaseApi('/api', true)).toThrow(/URL HTTPS/);
    expect(() => resolverBaseApi('http://localhost:8443/api', true)).toThrow(/HTTPS/);
  });

  it('Android debug usa localhost por adb reverse sin rebajar TLS', () => {
    expect(resolverBaseApi('https://localhost:8443/api', true)).toBe('https://localhost:8443/api');
    expect(() => resolverBaseApi('https://localhost:8443/api?token=x', true)).toThrow();
  });

  it('las imágenes del Backend aceptan la ruta relativa «imagenes/archivo» y la normalizada, y rechazan otras', () => {
    expect(imagenBackendUrl('imagenes/366dce70-9f16-4e93-977a-1c7a323dbf29.webp')).toBe('/imagenes/366dce70-9f16-4e93-977a-1c7a323dbf29.webp');
    expect(imagenBackendUrl('/imagenes/a.webp')).toBe('/imagenes/a.webp');
    for (const mala of ['imagenes/../x.webp', 'otra/a.webp', 'imagenes/a/b.webp', '//imagenes/a.webp', 'https://x/imagenes/a.webp', 'imagenes/', 'imagenes/..', '/imagenes/..', 'imagenes/.', 'imagenes/...', 'imagenes/a..webp', 'imagenes/.oculto.webp']) expect(() => imagenBackendUrl(mala)).toThrow();
  });
});
