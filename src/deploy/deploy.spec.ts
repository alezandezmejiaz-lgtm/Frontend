import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const cabeceras = readFileSync('src/deploy/_headers.plantilla', 'utf8');
const redirecciones = readFileSync('src/deploy/_redirects', 'utf8');

const estiloEnLineaExigidoPorBuildAngularIonic = "style-src 'self' 'unsafe-inline'";
const hashScriptEnLineaGeneradoPorBuildAngular = 'sha256-LMY6wYoFV9I4wWzxaq1N/dTpl4iurQktw706UCHK3vM=';

describe('plantillas de Cloudflare Pages', () => {
  it('aplica seguridad y no almacena respuestas de datos personales', () => {
    for (const cabecera of [
      'Strict-Transport-Security: max-age=31536000; includeSubDomains',
      'X-Content-Type-Options: nosniff',
      'X-Frame-Options: DENY',
      'Referrer-Policy: strict-origin-when-cross-origin',
      'Permissions-Policy: camera=(), microphone=(self), geolocation=(self), payment=()',
      'Cross-Origin-Opener-Policy: same-origin',
    ]) expect(cabeceras).toContain(`  ${cabecera}`);
    expect(cabeceras).toMatch(/^\/\*\r?\n/);
    expect(cabeceras).toContain('Content-Security-Policy: default-src \'self\'');
    expect(cabeceras).toContain('frame-ancestors \'none\'; base-uri \'self\'; form-action \'self\'');
    for (const ruta of ['/*', '/index.html', '/*.json', '/api/*', '/imagenes/*']) {
      expect(cabeceras).toContain(`${ruta}\n  Cache-Control: no-store`);
    }
    for (const ruta of ['/main-*', '/styles-*', '/chunk-*', '/worker-*', '/media/*']) {
      expect(cabeceras).toContain(`${ruta}\n  Cache-Control: public, max-age=31536000, immutable`);
    }
    expect(cabeceras).not.toMatch(/\/assets\/\*\s+Cache-Control: public/);
  });

  it('limita orígenes, permite teselas OSM y evita scripts evaluables o inseguros', () => {
    const csp = cabeceras.match(/^  Content-Security-Policy: (.+)$/m)?.[1];
    expect(csp).toBeDefined();
    expect(csp).toContain("script-src 'self' " + `'${hashScriptEnLineaGeneradoPorBuildAngular}'` + ' https://js.pusher.com;');
    expect(csp).toContain(estiloEnLineaExigidoPorBuildAngularIonic);
    expect(csp).toContain("img-src 'self' data: blob: https://tile.openstreetmap.org");
    expect(csp).toContain("connect-src 'self' __API_ORIGEN__ __API_ORIGEN_WS__ https://*.pushnotifications.pusher.com;");
    expect(csp?.match(/__API_ORIGEN__/g)).toHaveLength(1);
    expect(csp).not.toContain('unsafe-eval');
    expect(csp).not.toContain("script-src 'self' 'unsafe-inline'");
    expect(cabeceras.match(/https:\/\/[^\s;'\"]+/g)).toEqual([
      'https://js.pusher.com', 'https://tile.openstreetmap.org', 'https://*.pushnotifications.pusher.com',
    ]);
    expect(cabeceras).not.toMatch(/(api[_-]?key|secret|password|token)\s*[:=]/i);
  });

  it('mantiene el fallback de navegación SPA exacto', () => {
    expect(redirecciones).toBe('/* /index.html 200\n');
  });

  it('comprueba el hash del script inline del build cuando www/index.html existe', () => {
    if (!existsSync('www/index.html')) return;
    const indice = readFileSync('www/index.html', 'utf8');
    const scripts = [...indice.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)]
      .map((match) => match[1]).filter(Boolean);
    expect(scripts.length).toBeGreaterThan(0);
    for (const script of scripts) {
      const hash = `sha256-${createHash('sha256').update(script).digest('base64')}`;
      expect(cabeceras).toContain(`'${hash}'`);
    }
  });
});
