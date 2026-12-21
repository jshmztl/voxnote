import { createRouter, createWebHashHistory } from 'vue-router'
import MeetingListView from './views/MeetingListView.vue'
import MeetingDetailView from './views/MeetingDetailView.vue'
import DeviceView from './views/DeviceView.vue'
import PreJoinView from './views/PreJoinView.vue'
import RoomView from './views/RoomView.vue'
import TimelineView from './views/TimelineView.vue'
import ExportView from './views/ExportView.vue'
import SettingsView from './views/SettingsView.vue'
import ProfileView from './views/ProfileView.vue'
import LoginView from './views/LoginView.vue'
import InviteView from './views/InviteView.vue'
import FloatView from './views/FloatView.vue'
import { isLoggedIn } from './data/auth'
import { liveRoom } from './data/liveRoom'

const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/login', name: 'login', component: LoginView, meta: { bare: true } },
    /* 邀请链接：#/j/<邀请码>，未登录先登录再自动入会 */
    { path: '/j/:code', name: 'invite', component: InviteView, meta: { bare: true } },
    /* 桌面端会中置顶悬浮窗：独立轻量窗口加载，不校验登录态（只展示主窗口推送的状态） */
    { path: '/float', name: 'float', component: FloatView, meta: { bare: true, public: true } },
    { path: '/', name: 'meetings', component: MeetingListView },
    { path: '/meetings/:id', name: 'meeting-detail', component: MeetingDetailView },
    /* 后期工作台（合流混音 + 字幕校对 + 导出）与导出是单场会议内的操作，必须带会议 ID */
    { path: '/meetings/:id/timeline', name: 'timeline', component: TimelineView },
    { path: '/meetings/:id/export', name: 'export', component: ExportView },
    /* 旧版「合流回放」已并入后期工作台：保留旧链接并带上定位 / 自动试听参数 */
    {
      path: '/meetings/:id/replay',
      redirect: (to) => ({
        path: `/meetings/${to.params.id}/timeline`,
        query: {
          ...to.query,
          ...(to.query.t && to.query.play === undefined ? { play: '1' } : {})
        }
      })
    },
    { path: '/prejoin/:id', name: 'prejoin', component: PreJoinView },
    { path: '/device', name: 'device', component: DeviceView },
    /* 会议室必须带会议 ID，且要先经过会前预览，导航里不再直达 */
    { path: '/room/:id', name: 'room', component: RoomView },
    { path: '/room', redirect: '/' },
    { path: '/settings', name: 'settings', component: SettingsView },
    { path: '/profile', name: 'profile', component: ProfileView },
    { path: '/:pathMatch(.*)*', redirect: '/' }
  ],
  scrollBehavior: () => ({ top: 0 })
})

router.beforeEach((to, from) => {
  if (to.name === 'login') {
    return isLoggedIn() ? { name: 'meetings' } : true
  }
  /* 邀请落地页要先存下邀请码再跳登录，不能在这里被拦掉 */
  if (to.name === 'invite') return true
  if (to.meta.public === true) return true
  if (!isLoggedIn()) {
    return { name: 'login' }
  }
  /* 会议进行中：任何离开 /room 的导航都先拦下，由 AppShell 弹「留在会议 / 离开会议」确认，
   * 避免点侧边栏设置、会议列表等直接把会议退出（主持人还会把整场会议带崩）。
   * 会议自己确认后的离场（teardown）会先把 liveRoom.active 置回 false，不会被这里拦住 */
  if (from.name === 'room' && to.name !== 'room' && liveRoom.active) {
    liveRoom.pendingNav = to.fullPath
    return false
  }
  return true
})

export default router
