// Exclusivo de `npm run build -- --configuration android-debug` + APK debug.
// adb reverse tcp:8443 tcp:8443 conecta localhost del emulador al proxy TLS local.
export const environment = {
  production: false,
  apiBaseUrl: 'https://localhost:8443/api',
  pushBeamsInstanceId: '',
};
