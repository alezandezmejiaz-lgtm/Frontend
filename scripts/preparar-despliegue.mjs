import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const aqui = path.dirname(fileURLToPath(import.meta.url));
const raiz = path.resolve(aqui, '..');
const salida = path.resolve(raiz, process.argv[2] ?? 'www');
const origen = (process.env.DESPLIEGUE_API_ORIGEN ?? '').trim();
if (!/^https:\/\/[a-z0-9.-]+(:\d{2,5})?$/i.test(origen)) {
  console.error('Defina DESPLIEGUE_API_ORIGEN con el origen HTTPS de la API (por ejemplo https://api.ejemplo.com), sin ruta final.');
  process.exit(1);
}
const plantilla = fs.readFileSync(path.join(raiz, 'src', 'deploy', '_headers.plantilla'), 'utf8');
if (!plantilla.includes('__API_ORIGEN__')) {
  console.error('La plantilla no contiene el marcador __API_ORIGEN__.');
  process.exit(1);
}
fs.writeFileSync(path.join(salida, '_headers'), plantilla.split('__API_ORIGEN_WS__').join(origen.replace(/^https:/, 'wss:')).split('__API_ORIGEN__').join(origen));
console.log('Cabeceras generadas en ' + path.join(salida, '_headers'));
