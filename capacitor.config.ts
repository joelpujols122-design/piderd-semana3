import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.piderd.app',
  appName: 'PideRD',
  webDir: 'www',
  // HTTP para el servidor local de la práctica.
  server: { androidScheme: 'http' },
};
export default config;
