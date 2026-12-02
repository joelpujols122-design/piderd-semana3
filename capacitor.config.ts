import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.piderd.app',
  appName: 'PideRD',
  webDir: 'www',
  // El APK de práctica se comunica con el servidor local de demostración.
  server: { androidScheme: 'http' },
};
export default config;
