import { createRouter, createWebHashHistory } from 'vue-router'
import MeetingListView from './views/MeetingListView.vue'
import MeetingDetailView from './views/MeetingDetailView.vue'
import DeviceView from './views/DeviceView.vue'
import PreJoinView from './views/PreJoinView.vue'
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
    /* 时间轴校对与导出是单场会议内的操作，必须带会议 ID */
    { path: '/meetings/:id/timeline', name: 'timeline', component: TimelineView },
    { path: '/meetings/:id/export', name: 'export', component: ExportView },
    { path: '/prejoin/:id', name: 'prejoin', component: PreJoinView },
    { path: '/device', name: 'device', component: DeviceView },
    /* 会议室必须带会议 ID，且要先经过会前预览，导航里不再直达 */
    { path: '/room/:id', name: 'room', component: RoomView },
    { path: '/room', redirect: '/' },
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
