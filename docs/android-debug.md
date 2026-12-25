# Depuración en Android contra el Backend local

El Backend oficial escucha solo en `127.0.0.1:3000`. Estos pasos son solo de depuración.

## Web
`npm start` sirve en `http://localhost:8100` y `src/proxy.conf.json` reenvía `/api` e `/imagenes` a `127.0.0.1:3000`. No cambia `environment.prod.ts`.

## Android (emulador)
1. Compruebe openssl: `openssl version`. En Windows con Git: `$env:OPENSSL_BIN="C:\Program Files\Git\usr\bin\openssl.exe"`.
2. Opcional: `PROXY_TLS_DIR` con una carpeta fuera del repositorio (por defecto, la carpeta temporal del usuario).
3. Inicie el proxy: `node scripts/proxy-tls-local.mjs`. Escucha en `https://127.0.0.1:8443` y reenvía a `http://127.0.0.1:3000` (cuerpo máximo 6 MB, sin registrar contenido).
4. Copie `proxy_localhost.cer` (certificado público DER, generado en esa carpeta) a `android/app/src/debug/res/raw/proxy_localhost.cer`. La clave privada nunca se copia al repositorio.
5. Compile la variante `android-debug` (`npm run build -- --configuration android-debug`, `npx cap sync android`) e instale el APK debug.
6. Con el emulador activo: `adb reverse tcp:8443 tcp:8443`.

## Seguridad
- `android/app/src/debug/res/xml/network_security_config.xml` solo existe en el source set debug y confía únicamente en ese certificado para `localhost`; release no lo hereda.
- No se instala una CA de usuario ni se permite tráfico sin cifrar.
- El certificado dura 30 días; borre la carpeta de `PROXY_TLS_DIR` para regenerarlo y vuelva a copiar el `.cer`.

## Pruebas del proxy
`node --test scripts/proxy-tls-local.spec.mjs`
