import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  plugins: [vue()],
  /* 桌面端内嵌用相对路径；由接口服务托管网页版时用 VOXNOTE_SPA_BASE=/ 构建 */
  base: process.env.VOXNOTE_SPA_BASE || './',
  server: { port: 5180 },
  build: { outDir: 'dist', assetsDir: 'assets' }
})
