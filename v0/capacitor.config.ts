import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.runsmart.coach',
  appName: 'CoachRunner',
  webDir: 'capacitor-fallback',
  server: {
    url: 'https://www.runsmart-ai.com',
    allowNavigation: [
      'runsmart-ai.com',
      '*.runsmart-ai.com',
      '*.vercel.app',
      '*.supabase.co',
      'connect.garmin.com',
      '*.garmin.com',
    ],
  },
  ios: {
    path: '../apps/ios',
    scheme: 'App',
    contentInset: 'automatic',
  },
};

export default config;
