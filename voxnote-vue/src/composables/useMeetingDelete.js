import { ref } from 'vue'
import { showToast } from 'fluidpill'
import { API } from '../data/api'
import { activeMeeting } from '../data/session'

/* 删除会议确认弹窗与提交逻辑 */
export function useMeetingDelete({ meeting, router }) {
  const deleteOpen = ref(false)
  const deleting = ref(false)

  async function confirmDelete() {
    if (deleting.value || !meeting.value) return
    deleting.value = true
    try {
      await API.deleteMeeting(meeting.value.id)
      activeMeeting.set('')
      deleteOpen.value = false
      showToast({ message: '会议已删除', tone: 'success' })
      router.replace('/')
    } catch (e) {
      showToast({ message: e.message, tone: 'error' })
    } finally {
      deleting.value = false
    }
  }

  return { deleteOpen, deleting, confirmDelete }
}
