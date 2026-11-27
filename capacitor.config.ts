import type { CapacitorConfig } from '@capacitor/cli';

// Capacitor 安卓原生封装配置
const config: CapacitorConfig = {
  appId: 'com.swviewer.mobile',
  appName: 'STEP看图',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
};

export default config;
