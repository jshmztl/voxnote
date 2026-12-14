import { createRouter, createWebHashHistory } from 'vue-router'
import MeetingListView from './views/MeetingListView.vue'
import MeetingDetailView from './views/MeetingDetailView.vue'
import DeviceView from './views/DeviceView.vue'
import RoomView from './views/RoomView.vue'
import TimelineView from './views/TimelineView.vue'
import ExportView from './views/ExportView.vue'
import SettingsView from './views/SettingsView.vue'

const router = createRouter({
  history: createWebHashHistory(),
  routes: [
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

export default router
