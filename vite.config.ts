import { defineConfig } from 'vite';

// Vite 构建配置：使用相对路径以便 Capacitor WebView 本地加载资源
export default defineConfig({
  base: './',
  optimizeDeps: {
    // 排除自带 WASM/动态加载的 CAD 解析库，避免预打包破坏路径
    exclude: ['@wintaru/part-viewer', 'occt-import-js'],
  },
  build: {
    outDir: 'dist',
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 1500,
  },
});
