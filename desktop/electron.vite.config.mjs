import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import vue from '@vitejs/plugin-vue'

/* 渲染层直接复用仓库内现有的 voxnote-vue 工程：
 * 不改动其源码与 vite.config.js，索引页与入口仍指向 ../voxnote-vue。
 * 渲染层依赖（vue / vue-router / fluidpill）按 importer 路径解析，
 * 因此需要先在 voxnote-vue 目录执行过 npm install。
 */
const desktopRoot = fileURLToPath(new URL('.', import.meta.url))
const rendererRoot = resolve(desktopRoot, '../voxnote-vue')

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: { outDir: 'out/main' }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: { outDir: 'out/preload' }
  },
  renderer: {
    root: rendererRoot,
    /* .env 系列放在 desktop 目录，生产包靠 .env.production 指向 ECS 接口 */
    envDir: desktopRoot,
    // 生产态通过 file:// 加载，必须使用相对基址
    base: './',
    plugins: [vue()],
    server: {
      // 与现有前端开发端口保持一致
      port: 5180,
      strictPort: true
    },
    build: {
      outDir: resolve(desktopRoot, 'out/renderer'),
      emptyOutDir: true,
      rollupOptions: {
        input: resolve(rendererRoot, 'index.html')
      }
    }
  }
})
