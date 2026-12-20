/* 会议进行中的全局状态：
 * 供侧边导航、会中设置抽屉与路由守卫判断「现在是否在会议里」。
 * 会议页进房成功后标记 active；离场 / 卸载时清除。
 * 离开 /room 的导航如果发生在会议进行中，先由路由守卫拦下，
 * 把目标地址写进 pendingNav，交给 AppShell 弹确认框，确认后调用 RoomView 注册的 leaveHandler 收尾再跳转。 */
import { reactive } from 'vue'

export const liveRoom = reactive({
  active: false,
  id: '',
  title: '',
  isHost: false,
  /* 被路由守卫拦截、等待用户确认的目标地址；空字符串表示没有待确认的离开请求 */
  pendingNav: '',
  /* RoomView 注册的离场处理：保存录音 → 断开与清理 → 跳到目标地址 */
  leaveHandler: null
})

export function enterLiveRoom({ id = '', title = '', isHost = false } = {}) {
  liveRoom.active = true
  liveRoom.id = id
  liveRoom.title = title
  liveRoom.isHost = Boolean(isHost)
  liveRoom.pendingNav = ''
}

export function leaveLiveRoom() {
  liveRoom.active = false
  liveRoom.id = ''
  liveRoom.title = ''
  liveRoom.isHost = false
  liveRoom.pendingNav = ''
}

export function registerLeaveHandler(handler) {
  liveRoom.leaveHandler = typeof handler === 'function' ? handler : null
}
