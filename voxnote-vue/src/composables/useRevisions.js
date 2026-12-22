import { ref } from 'vue'
import { showToast } from 'fluidpill'
import { API } from '../data/api'

/* 修订历史：查询当前片段的最近改动，并可恢复到任意一版 */
export function useRevisions({ selected, canEditSelected, isHostRole, segments, stateOf, commitChanges }) {
  const revisionOpen = ref(false)
  const revisionLoading = ref(false)
  const revisions = ref([])

  async function openRevisions() {
    if (!selected.value) return
    revisionOpen.value = true
    revisionLoading.value = true
    revisions.value = []
    try {
      const list = await API.fetchSegmentRevisions(selected.value.id)
      revisions.value = Array.isArray(list) ? list : []
    } catch (e) {
      showToast({ message: e.message, tone: 'error' })
    } finally {
      revisionLoading.value = false
    }
  }

  /* 恢复某次修订：先把锁定解开，再整体回写该版本的字段，同样进撤销栈 */
  async function restoreRevision(rev) {
    const seg = selected.value
    if (!seg || !rev) return
    if (!canEditSelected.value) {
      showToast({ message: '只能编辑自己的片段', tone: 'warning' })
      return
    }
    if (seg.locked && !isHostRole.value) {
      showToast({ message: '只有主持人可以解锁已定稿片段', tone: 'warning' })
      return
    }
    const target = rev.after || {}
    if (seg.locked && typeof target.final === 'string' && target.final !== (seg.final || '')) {
      await commitChanges('解锁以恢复修订', [
        {
          id: seg.id,
          revision: seg.revision,
          fields: ['locked'],
          before: stateOf(seg, ['locked']),
          after: { locked: false }
        }
      ])
    }
    const current = segments.value.find((item) => item.id === seg.id) || seg
    const fields = ['final', 'locked', 'pid', 'start', 'end']
    const before = stateOf(current, fields)
    const after = { ...before, ...target }
    const result = await commitChanges(`恢复 r${rev.revision}`, [
      { id: current.id, revision: current.revision, fields, before, after }
    ])
    if (result && result.updated.length) revisionOpen.value = false
  }

  return { revisionOpen, revisionLoading, revisions, openRevisions, restoreRevision }
}
