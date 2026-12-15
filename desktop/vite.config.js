import { defineConfig } from 'vite'

// POC 独立工程：与 voxnote-vue 的构建完全隔离，只是复用同样的端口条件。
export default defineConfig({
  root: 'renderer',
  base: './',
  server: {
    port: Number(process.env.POC_DEV_PORT || 5180),
    strictPort: true,
    host: '127.0.0.1',
    // 仅为验证"非 localhost 的 http 是否安全上下文"允许用内网 IP 访问
    allowedHosts: true
  },
  build: {
    outDir: '../dist',
    emptyOutDir: true,
    assetsDir: 'assets',
    target: 'chrome130'
  }
})
