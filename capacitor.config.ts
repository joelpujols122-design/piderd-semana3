import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.piderd.app',
  appName: 'PideRD',
  webDir: 'www',
  appendUserAgent: ' PideRD/1.3.0 (UAPA ISW-307)',
  // HTTP para el servidor local de la práctica.
  server: { androidScheme: 'http' },
};
export default config;
