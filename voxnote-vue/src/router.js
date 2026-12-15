import { createRouter, createWebHashHistory } from 'vue-router'
import MeetingListView from './views/MeetingListView.vue'
import MeetingDetailView from './views/MeetingDetailView.vue'
import DeviceView from './views/DeviceView.vue'
import RoomView from './views/RoomView.vue'
import TimelineView from './views/TimelineView.vue'
import ExportView from './views/ExportView.vue'
import SettingsView from './views/SettingsView.vue'
import LoginView from './views/LoginView.vue'
import { isLoggedIn } from './data/auth'

const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/login', name: 'login', component: LoginView, meta: { bare: true } },
    { path: '/', name: 'meetings', component: MeetingListView },
    { path: '/meetings/:id', name: 'meeting-detail', component: MeetingDetailView },
    { path: '/device', name: 'device', component: DeviceView },
    { path: '/room', name: 'room', component: RoomView },
    { path: '/timeline', name: 'timeline', component: TimelineView },
    { path: '/export', name: 'export', component: ExportView },
    { path: '/settings', name: 'settings', component: SettingsView },
    { path: '/:pathMatch(.*)*', redirect: '/' }
  ],
  scrollBehavior: () => ({ top: 0 })
})

router.beforeEach((to) => {
  if (to.name === 'login') {
    return isLoggedIn() ? { name: 'meetings' } : true
  }
  if (!isLoggedIn()) {
    return { name: 'login' }
  }
  return true
})

export default router
