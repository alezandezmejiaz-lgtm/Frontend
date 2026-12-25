import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { crearServidorProxy, carpetaCertificado, prepararCertificado, MAXIMO_CUERPO_BYTES } from './proxy-tls-local.mjs';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const escuchar = (servidor) => new Promise((resolver) => servidor.listen(0, '127.0.0.1', () => resolver(servidor.address().port)));
const cerrar = (servidor) => new Promise((resolver) => { servidor.closeAllConnections?.(); servidor.close(() => resolver()); });

const solicitar = (cliente, opciones, cuerpo) => new Promise((resolver, rechazar) => {
  const req = cliente.request({ host: '127.0.0.1', ...opciones }, (res) => {
    const trozos = [];
    res.on('data', (t) => trozos.push(t));
    res.on('end', () => resolver({ estado: res.statusCode, cabeceras: res.headers, cuerpo: Buffer.concat(trozos) }));
  });
  req.on('error', rechazar);
  if (cuerpo) req.write(cuerpo);
  req.end();
});

async function entorno({ maximoCuerpo } = {}) {
  const recibidas = [];
  const destino = http.createServer((req, res) => {
    const trozos = [];
    req.on('data', (t) => trozos.push(t));
    req.on('end', () => {
      const cuerpo = Buffer.concat(trozos);
      recibidas.push({ metodo: req.method, url: req.url, cabeceras: req.headers, cuerpo });
      res.writeHead(201, { 'Content-Type': 'application/octet-stream', 'X-Respuesta': 'si', 'Cache-Control': 'no-store' });
      res.end(createHash('sha256').update(cuerpo).digest('hex'));
    });
  });
  const puertoDestino = await escuchar(destino);
  const registros = [];
  const proxy = crearServidorProxy({ destinoPuerto: puertoDestino, maximoCuerpo, registrar: (linea) => registros.push(linea) });
  const puertoProxy = await escuchar(proxy);
  return { recibidas, registros, puertoProxy, destino, proxy, puertoDestino };
}

test('reenvía método, ruta con consulta, cabeceras y cuerpo, y devuelve estado y cabeceras del destino', async () => {
  const ctx = await entorno();
  try {
    const cuerpo = Buffer.from(JSON.stringify({ mensaje: 'secreto-de-prueba' }));
    const r = await solicitar(http, { port: ctx.puertoProxy, method: 'POST', path: '/api/asistentes/aac-001/consultas?x=1', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-de-prueba', Origin: 'https://localhost', 'Content-Length': cuerpo.length } }, cuerpo);
    assert.equal(r.estado, 201);
    assert.equal(r.cabeceras['x-respuesta'], 'si');
    assert.equal(ctx.recibidas.length, 1);
    const recibida = ctx.recibidas[0];
    assert.equal(recibida.metodo, 'POST');
    assert.equal(recibida.url, '/api/asistentes/aac-001/consultas?x=1');
    assert.equal(recibida.cabeceras.authorization, 'Bearer token-de-prueba');
    assert.equal(recibida.cabeceras.origin, 'https://localhost');
    assert.equal(recibida.cabeceras.host, `127.0.0.1:${ctx.puertoDestino}`);
    assert.deepEqual(recibida.cuerpo, cuerpo);
  } finally { await cerrar(ctx.proxy); await cerrar(ctx.destino); }
});

test('conserva un cuerpo binario multipart de 5 MB íntegro', async () => {
  const ctx = await entorno();
  try {
    const binario = Buffer.alloc(5 * 1024 * 1024);
    for (let i = 0; i < binario.length; i++) binario[i] = (i * 31) & 0xff;
    const frontera = '----prueba';
    const cuerpo = Buffer.concat([
      Buffer.from(`--${frontera}\r\nContent-Disposition: form-data; name="duracion_ms"\r\n\r\n1000\r\n--${frontera}\r\nContent-Disposition: form-data; name="audio"; filename="a.webm"\r\nContent-Type: audio/webm\r\n\r\n`),
      binario,
      Buffer.from(`\r\n--${frontera}--\r\n`),
    ]);
    const r = await solicitar(http, { port: ctx.puertoProxy, method: 'POST', path: '/api/asistentes/aac-001/voz/mensajes', headers: { 'Content-Type': `multipart/form-data; boundary=${frontera}`, 'Content-Length': cuerpo.length } }, cuerpo);
    assert.equal(r.estado, 201);
    assert.equal(r.cuerpo.toString(), createHash('sha256').update(cuerpo).digest('hex'));
    assert.deepEqual(ctx.recibidas[0].cuerpo.subarray(0, 64), cuerpo.subarray(0, 64));
  } finally { await cerrar(ctx.proxy); await cerrar(ctx.destino); }
});

test('un cuerpo mayor de 6 MB se rechaza con 413 y no llega al destino', async () => {
  const ctx = await entorno();
  try {
    const exceso = Buffer.alloc(MAXIMO_CUERPO_BYTES + 1);
    const declarado = await solicitar(http, { port: ctx.puertoProxy, method: 'POST', path: '/api/x', headers: { 'Content-Length': exceso.length } }, exceso).catch(() => ({ estado: 413 }));
    assert.equal(declarado.estado, 413);
    const sinLongitud = await new Promise((resolver) => {
      const req = http.request({ host: '127.0.0.1', port: ctx.puertoProxy, method: 'POST', path: '/api/x', headers: { 'Transfer-Encoding': 'chunked' } }, (res) => { res.resume(); res.on('end', () => resolver(res.statusCode)); });
      req.on('error', () => resolver(413));
      req.write(exceso);
      req.end();
    });
    assert.equal(sinLongitud, 413);
    assert.equal(ctx.recibidas.length, 0);
  } finally { await cerrar(ctx.proxy); await cerrar(ctx.destino); }
});

test('un cuerpo de exactamente 6 MB se acepta', async () => {
  const ctx = await entorno();
  try {
    const exacto = Buffer.alloc(MAXIMO_CUERPO_BYTES, 7);
    const r = await solicitar(http, { port: ctx.puertoProxy, method: 'POST', path: '/api/x', headers: { 'Content-Length': exacto.length } }, exacto);
    assert.equal(r.estado, 201);
    assert.equal(ctx.recibidas[0].cuerpo.length, MAXIMO_CUERPO_BYTES);
  } finally { await cerrar(ctx.proxy); await cerrar(ctx.destino); }
});

test('si el destino no responde devuelve 502 sin detalles', async () => {
  const proxy = crearServidorProxy({ destinoPuerto: 1 });
  const puerto = await escuchar(proxy);
  try {
    const r = await solicitar(http, { port: puerto, method: 'GET', path: '/api/negocio' });
    assert.equal(r.estado, 502);
    assert.deepEqual(JSON.parse(r.cuerpo.toString()), { error: 'destino_no_disponible' });
  } finally { await cerrar(proxy); }
});

test('el registro solo contiene método, ruta sin consulta y estado; nunca cuerpo ni cabeceras', async () => {
  const ctx = await entorno();
  try {
    await solicitar(http, { port: ctx.puertoProxy, method: 'POST', path: '/api/usuarios/sesion?clave=oculta', headers: { Authorization: 'Bearer token-secreto', 'Content-Length': 11 } }, Buffer.from('contrasenia1'.slice(0, 11)));
    assert.deepEqual(ctx.registros, ['POST /api/usuarios/sesion -> 201']);
    const texto = ctx.registros.join('\n');
    assert.ok(!texto.includes('oculta') && !texto.includes('token-secreto') && !texto.includes('contrasenia'));
  } finally { await cerrar(ctx.proxy); await cerrar(ctx.destino); }
});

test('PROXY_TLS_DIR dentro del repositorio se rechaza y por defecto usa la carpeta temporal', () => {
  assert.throws(() => carpetaCertificado({ PROXY_TLS_DIR: path.join(RAIZ, 'certificados') }), /fuera del repositorio/);
  assert.throws(() => carpetaCertificado({ PROXY_TLS_DIR: RAIZ }), /fuera del repositorio/);
  assert.equal(carpetaCertificado({}), path.join(os.tmpdir(), 'currinchero-proxy-tls'));
  assert.equal(carpetaCertificado({ PROXY_TLS_DIR: os.tmpdir() }), path.resolve(os.tmpdir()));
});

test('sin openssl falla con un mensaje claro y no deja certificados', () => {
  const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'proxy-sin-openssl-'));
  try {
    const ejecutar = () => { throw new Error('ENOENT'); };
    assert.throws(() => prepararCertificado({ carpeta, entorno: {}, ejecutar }), /No se encontró openssl.*OPENSSL_BIN/);
    assert.deepEqual(fs.readdirSync(carpeta), []);
  } finally { fs.rmSync(carpeta, { recursive: true, force: true }); }
});

const opensslDisponible = (() => {
  const candidatos = [process.env.OPENSSL_BIN, 'openssl', 'C:\\Program Files\\Git\\usr\\bin\\openssl.exe'].filter(Boolean);
  for (const candidato of candidatos) {
    try { execFileSync(candidato, ['version'], { stdio: 'ignore' }); return candidato; } catch { continue; }
  }
  return null;
})();

test('genera el certificado fuera del repositorio y el proxy sirve HTTPS verificable con ese certificado', { skip: opensslDisponible === null && 'openssl no disponible' }, async () => {
  const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'proxy-tls-prueba-'));
  const ctx = await entorno();
  let tls;
  try {
    const archivos = prepararCertificado({ carpeta, entorno: { OPENSSL_BIN: opensslDisponible } });
    for (const archivo of Object.values(archivos)) assert.ok(fs.existsSync(archivo));
    assert.ok(path.relative(RAIZ, carpeta).startsWith('..'));
    const reutilizado = prepararCertificado({ carpeta, entorno: { OPENSSL_BIN: opensslDisponible } });
    assert.deepEqual(reutilizado, archivos);
    const certificado = fs.readFileSync(archivos.certificado);
    tls = crearServidorProxy({ destinoPuerto: ctx.puertoDestino, tls: { key: fs.readFileSync(archivos.clave), cert: certificado } });
    const puerto = await escuchar(tls);
    const r = await solicitar(https, { port: puerto, method: 'GET', path: '/api/negocio', servername: 'localhost', ca: certificado, headers: { Host: 'localhost' } });
    assert.equal(r.estado, 201);
  } finally {
    if (tls) await cerrar(tls);
    await cerrar(ctx.proxy); await cerrar(ctx.destino);
    fs.rmSync(carpeta, { recursive: true, force: true });
  }
});
