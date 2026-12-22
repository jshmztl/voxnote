import { createApp } from 'vue'
import FluidPill from 'fluidpill'
import './styles/index.css'
import App from './App.vue'
import router from './router'
import Icon from './components/Icon.vue'
import UserAvatar from './components/UserAvatar.vue'
import { initAccentTheme } from './composables/useAppAccent'

initAccentTheme()

/* 窗口隐藏 / 最小化到托盘时给根节点打标记，暂停背景色团动画 */
function syncWindowVisibility() {
  if (typeof document === 'undefined') return
  document.documentElement.classList.toggle('is-window-hidden', document.hidden)
}
syncWindowVisibility()
document.addEventListener('visibilitychange', syncWindowVisibility)
window.addEventListener('pagehide', () => document.documentElement.classList.add('is-window-hidden'))
window.addEventListener('pageshow', syncWindowVisibility)

const app = createApp(App)
  .use(FluidPill)
  .component('Icon', Icon)
  .component('UserAvatar', UserAvatar)
  .use(router)

/* 等首个路由解析完再挂载：悬浮窗等裸路由首帧就能拿到正确 route.name */
router.isReady().then(() => app.mount('#app'))
