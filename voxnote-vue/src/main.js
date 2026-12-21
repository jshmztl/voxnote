import { createApp } from 'vue'
import FluidPill from 'fluidpill'
import 'fluidpill/style.css'
import './styles/app.css'
import App from './App.vue'
import router from './router'
import Icon from './components/Icon.vue'
import UserAvatar from './components/UserAvatar.vue'
import { initAccentTheme } from './composables/useAppAccent'

initAccentTheme()

const app = createApp(App)
  .use(FluidPill)
  .component('Icon', Icon)
  .component('UserAvatar', UserAvatar)
  .use(router)

/* 等首个路由解析完再挂载：悬浮窗等裸路由首帧就能拿到正确 route.name */
router.isReady().then(() => app.mount('#app'))
