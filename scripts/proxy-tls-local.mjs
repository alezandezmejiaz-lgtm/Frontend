import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ESCUCHA_HOST = '127.0.0.1';
export const ESCUCHA_PUERTO = 8443;
export const DESTINO_HOST = '127.0.0.1';
export const DESTINO_PUERTO = 3000;
export const MAXIMO_CUERPO_BYTES = 6 * 1024 * 1024;

const RAIZ_REPOSITORIO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CABECERAS_DE_SALTO = new Set(['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade']);

const responderError = (res, estado, codigo) => {
  if (res.headersSent) { res.destroy(); return; }
  res.writeHead(estado, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify({ error: codigo }));
};

const rutaSinConsulta = (url) => (url ?? '/').split('?')[0].slice(0, 200);

export function crearServidorProxy({ destinoHost = DESTINO_HOST, destinoPuerto = DESTINO_PUERTO, tls = null, maximoCuerpo = MAXIMO_CUERPO_BYTES, registrar = () => undefined } = {}) {
  const manejar = (req, res) => {
    const declarado = Number(req.headers['content-length']);
    if (Number.isFinite(declarado) && declarado > maximoCuerpo) {
      registrar(`${req.method} ${rutaSinConsulta(req.url)} -> 413`);
      req.resume();
      responderError(res, 413, 'cuerpo_demasiado_grande');
      return;
    }
    const cabeceras = {};
    for (const [nombre, valor] of Object.entries(req.headers)) {
      if (!CABECERAS_DE_SALTO.has(nombre)) cabeceras[nombre] = valor;
    }
    cabeceras.host = `${destinoHost}:${destinoPuerto}`;
    let recibidos = 0;
    let excedido = false;
    const saliente = http.request({ host: destinoHost, port: destinoPuerto, method: req.method, path: req.url, headers: cabeceras }, (respuesta) => {
      const devueltas = {};
      for (const [nombre, valor] of Object.entries(respuesta.headers)) {
        if (!CABECERAS_DE_SALTO.has(nombre)) devueltas[nombre] = valor;
      }
      registrar(`${req.method} ${rutaSinConsulta(req.url)} -> ${respuesta.statusCode}`);
      res.writeHead(respuesta.statusCode ?? 502, respuesta.statusMessage, devueltas);
      respuesta.pipe(res);
    });
    saliente.on('error', () => {
      if (excedido) return;
      registrar(`${req.method} ${rutaSinConsulta(req.url)} -> 502`);
      responderError(res, 502, 'destino_no_disponible');
    });
    req.on('data', (fragmento) => {
      recibidos += fragmento.length;
      if (recibidos > maximoCuerpo && !excedido) {
        excedido = true;
        saliente.destroy();
        registrar(`${req.method} ${rutaSinConsulta(req.url)} -> 413`);
        responderError(res, 413, 'cuerpo_demasiado_grande');
        req.resume();
      }
    });
    req.on('aborted', () => saliente.destroy());
    req.pipe(saliente);
  };
  return tls ? https.createServer({ key: tls.key, cert: tls.cert }, manejar) : http.createServer(manejar);
}

export function carpetaCertificado(entorno = process.env) {
  const indicada = entorno.PROXY_TLS_DIR && entorno.PROXY_TLS_DIR.trim() ? entorno.PROXY_TLS_DIR.trim() : path.join(os.tmpdir(), 'currinchero-proxy-tls');
  const carpeta = path.resolve(indicada);
  const relativa = path.relative(RAIZ_REPOSITORIO, carpeta);
  if (relativa === '' || (!relativa.startsWith('..') && !path.isAbsolute(relativa))) {
    throw new Error('PROXY_TLS_DIR debe estar fuera del repositorio: el certificado y la clave no se guardan en el repositorio.');
  }
  return carpeta;
}

export function prepararCertificado({ carpeta, entorno = process.env, ejecutar = execFileSync } = {}) {
  const destino = carpeta ?? carpetaCertificado(entorno);
  const clave = path.join(destino, 'proxy_localhost.key.pem');
  const certificado = path.join(destino, 'proxy_localhost.cert.pem');
  const publico = path.join(destino, 'proxy_localhost.cer');
  if (!fs.existsSync(clave) || !fs.existsSync(certificado)) {
    const openssl = entorno.OPENSSL_BIN && entorno.OPENSSL_BIN.trim() ? entorno.OPENSSL_BIN.trim() : 'openssl';
    fs.mkdirSync(destino, { recursive: true, mode: 0o700 });
    try {
      ejecutar(openssl, ['version'], { stdio: 'ignore' });
    } catch {
      throw new Error('No se encontró openssl. Instálelo o indique su ruta en OPENSSL_BIN (por ejemplo, "C:\\Program Files\\Git\\usr\\bin\\openssl.exe"). Compruebe con: openssl version');
    }
    try {
      ejecutar(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '30', '-subj', '/CN=localhost',
        '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1', '-addext', 'basicConstraints=critical,CA:FALSE',
        '-keyout', clave, '-out', certificado], { stdio: 'ignore' });
      ejecutar(openssl, ['x509', '-in', certificado, '-outform', 'DER', '-out', publico], { stdio: 'ignore' });
    } catch {
      throw new Error('openssl no pudo generar el certificado de depuración.');
    }
    try { fs.chmodSync(clave, 0o600); } catch { return { clave, certificado, publico }; }
  }
  return { clave, certificado, publico };
}

export function iniciar({ entorno = process.env, registrar = (linea) => console.log(linea) } = {}) {
  const archivos = prepararCertificado({ entorno });
  const servidor = crearServidorProxy({ tls: { key: fs.readFileSync(archivos.clave), cert: fs.readFileSync(archivos.certificado) }, registrar });
  servidor.listen(ESCUCHA_PUERTO, ESCUCHA_HOST, () => {
    registrar(`Proxy TLS de depuración en https://${ESCUCHA_HOST}:${ESCUCHA_PUERTO} -> http://${DESTINO_HOST}:${DESTINO_PUERTO}`);
    registrar(`Certificado público (DER) para la variante debug: ${archivos.publico}`);
  });
  return servidor;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    iniciar();
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'No se pudo iniciar el proxy TLS.');
    process.exitCode = 1;
  }
}
