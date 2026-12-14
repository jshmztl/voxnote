import { createApp } from 'vue'
import FluidPill from 'fluidpill'
import 'fluidpill/style.css'
import './styles/app.css'
import App from './App.vue'
import router from './router'
import Icon from './components/Icon.vue'

createApp(App)
  .use(FluidPill)
  .component('Icon', Icon)
  .use(router)
  .mount('#app')
