import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { noiseSuppressionAudioWorkletVitePlugin } from '@workadventure/noise-suppression/vite'

export default defineConfig({
  /* DeepFilterNet3 的 worklet 处理器 / wasm / 模型在开发态由该插件按原始文件提供 */
  plugins: [vue(), noiseSuppressionAudioWorkletVitePlugin()],
  /* 桌面端内嵌用相对路径；由接口服务托管网页版时用 VOXNOTE_SPA_BASE=/ 构建 */
  base: process.env.VOXNOTE_SPA_BASE || './',
  server: { port: 5180 },
  build: { outDir: 'dist', assetsDir: 'assets' }
})
