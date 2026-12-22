import { ref, computed } from 'vue'
import { showToast } from 'fluidpill'
import { API } from '../data/api'

/* 校对增强：批量提交、撤销重做、多选与批量定稿 / 解锁 */
export function useTranscriptHistory({ segments, visibleSegments, canEditSeg, isHostRole, onReload }) {
  const multi = ref(false)
  const checked = ref([])
  const historyStack = ref([])
  const redoStack = ref([])
  const batchBusy = ref(false)

  const checkedSegments = computed(() => segments.value.filter((seg) => checked.value.includes(seg.id)))
  const checkedCount = computed(() => checked.value.length)
  const canUndo = computed(() => historyStack.value.length > 0)
  const canRedo = computed(() => redoStack.value.length > 0)

  /* 把服务端回传的字段写回本地片段，保持 revision / locked / pid 一致 */
  function applySaved(seg, data) {
    if (!seg || !data) return
    if (typeof data.final === 'string') seg.final = data.final
    if (typeof data.revision === 'number') seg.revision = data.revision
    if (typeof data.start === 'number') seg.start = data.start
    if (typeof data.end === 'number') seg.end = data.end
    if (typeof data.locked === 'boolean') seg.locked = data.locked
    if (typeof data.pid === 'string') seg.pid = data.pid
  }

  /* 片段里参与撤销/修订的字段快照 */
  function stateOf(seg, fields) {
    const state = {}
    fields.forEach((key) => {
      if (key === 'final') {
        state.final = seg.final || ''
        state.post = seg.post || ''
      } else if (key === 'locked') state.locked = Boolean(seg.locked)
      else if (key === 'pid') state.pid = seg.pid || ''
      else if (key === 'start') state.start = seg.start
      else if (key === 'end') state.end = seg.end
    })
    return state
  }

  /* 快照 → 接口条目；撤销定稿时没有旧正文就退回识别原文，避免提交空文本 */
  function itemFromState(id, fields, state, revision) {
    const item = { id }
    if (typeof revision === 'number') item.revision = revision
    if (fields.includes('final')) {
      const text = (state.final || state.post || '').trim()
      if (text) item.finalText = text
    }
    if (fields.includes('locked')) {
      if (state.locked === false) item.locked = false
      else if (!item.finalText) item.locked = true
    }
    if (fields.includes('pid') && state.pid) item.pid = state.pid
    if (fields.includes('start') && typeof state.start === 'number') {
      item.start = state.start
      item.end = state.end
    }
    return item
  }

  /* 统一提交：一次批量请求 + 一条撤销记录；失败条目只提示不中断 */
  async function commitChanges(label, changes) {
    if (!changes.length) {
      showToast({ message: '没有需要更新的片段', tone: 'info' })
      return null
    }
    const items = changes.map((row) => itemFromState(row.id, row.fields, row.after, row.revision))
    const entries = changes.map((row) => ({
      id: row.id,
      fields: row.fields,
      before: row.before,
      after: row.after
    }))
    batchBusy.value = true
    try {
      const data = await API.saveSegmentsBatch(items)
      const updated = data.updated || []
      updated.forEach((row) => {
        const seg = segments.value.find((item) => item.id === row.id)
        if (seg) applySaved(seg, row)
      })
      if (updated.length) {
        historyStack.value.push({ label, entries })
        redoStack.value = []
      }
      const skipped = data.skipped || []
      if (skipped.length) {
        showToast({
          message: `${label}：成功 ${updated.length} 段，失败 ${skipped.length} 段（${skipped[0].message}）`,
          tone: 'warning'
        })
        /* 冲突或已锁定：拉一次服务端最新数据，避免界面继续基于旧版本改 */
        if (skipped.some((item) => item.code === 40901 || item.code === 40902)) onReload()
      } else {
        showToast({ message: `${label}：共 ${updated.length} 段`, tone: 'success' })
      }
      return { updated, skipped }
    } catch (e) {
      showToast({ message: e.message, tone: 'error' })
      return null
    } finally {
      batchBusy.value = false
    }
  }

  /* 撤销：把记录里的「改前」快照回写；redo 反向再做一遍 */
  async function undo() {
    const entry = historyStack.value.pop()
    if (!entry) {
      showToast({ message: '没有可撤销的操作', tone: 'info' })
      return
    }
    const items = entry.entries.map((row) => {
      const seg = segments.value.find((item) => item.id === row.id)
      return itemFromState(row.id, row.fields, row.before, seg ? seg.revision : undefined)
    })
    batchBusy.value = true
    try {
      const data = await API.saveSegmentsBatch(items)
      const updated = data.updated || []
      updated.forEach((row) => {
        const seg = segments.value.find((item) => item.id === row.id)
        if (seg) applySaved(seg, row)
      })
      if (updated.length) redoStack.value.push(entry)
      const skipped = data.skipped || []
      if (skipped.length) {
        showToast({ message: `撤销失败 ${skipped.length} 段：${skipped[0].message}`, tone: 'warning' })
        onReload()
      } else {
        showToast({ message: `已撤销：${entry.label}`, tone: 'success' })
      }
    } catch (e) {
      historyStack.value.push(entry)
      showToast({ message: e.message, tone: 'error' })
    } finally {
      batchBusy.value = false
    }
  }

  async function redo() {
    const entry = redoStack.value.pop()
    if (!entry) {
      showToast({ message: '没有可重做的操作', tone: 'info' })
      return
    }
    const items = entry.entries.map((row) => {
      const seg = segments.value.find((item) => item.id === row.id)
      return itemFromState(row.id, row.fields, row.after, seg ? seg.revision : undefined)
    })
    batchBusy.value = true
    try {
      const data = await API.saveSegmentsBatch(items)
      const updated = data.updated || []
      updated.forEach((row) => {
        const seg = segments.value.find((item) => item.id === row.id)
        if (seg) applySaved(seg, row)
      })
      if (updated.length) historyStack.value.push(entry)
      const skipped = data.skipped || []
      if (skipped.length) {
        showToast({ message: `重做失败 ${skipped.length} 段：${skipped[0].message}`, tone: 'warning' })
        onReload()
      } else {
        showToast({ message: `已重做：${entry.label}`, tone: 'success' })
      }
    } catch (e) {
      redoStack.value.push(entry)
      showToast({ message: e.message, tone: 'error' })
    } finally {
      batchBusy.value = false
    }
  }

  /* ---------- 多选与批量操作 ---------- */

  function toggleMulti() {
    multi.value = !multi.value
    if (!multi.value) checked.value = []
  }

  function toggleChecked(id) {
    if (checked.value.includes(id)) checked.value = checked.value.filter((item) => item !== id)
    else checked.value = [...checked.value, id]
  }

  /* 全选当前筛选范围（说话人 / 低置信度 / 搜索词都算） */
  function checkAllVisible() {
    const ids = visibleSegments.value.map((seg) => seg.id)
    const all = ids.every((id) => checked.value.includes(id))
    checked.value = all
      ? checked.value.filter((id) => !ids.includes(id))
      : Array.from(new Set([...checked.value, ...ids]))
  }

  async function batchFinalize() {
    const changes = checkedSegments.value
      .filter((seg) => !seg.locked && canEditSeg(seg))
      .map((seg) => {
        const text = (seg.final || seg.post || '').trim()
        if (!text) return null
        return {
          id: seg.id,
          revision: seg.revision,
          fields: ['final', 'locked'],
          before: stateOf(seg, ['final', 'locked']),
          after: { final: text, locked: true }
        }
      })
      .filter(Boolean)
    if (!changes.length) {
      showToast({ message: '选中的片段都已定稿，或没有可定稿的正文', tone: 'info' })
      return
    }
    const result = await commitChanges(`批量定稿 ${changes.length} 段`, changes)
    if (result && result.updated.length) {
      checked.value = []
      multi.value = false
    }
  }

  async function batchUnlock() {
    if (!isHostRole.value) {
      showToast({ message: '只有主持人可以解锁已定稿片段', tone: 'warning' })
      return
    }
    const changes = checkedSegments.value
      .filter((seg) => seg.locked)
      .map((seg) => ({
        id: seg.id,
        revision: seg.revision,
        fields: ['locked'],
        before: stateOf(seg, ['locked']),
        after: { locked: false }
      }))
    if (!changes.length) {
      showToast({ message: '选中的片段都不是锁定状态', tone: 'info' })
      return
    }
    const result = await commitChanges(`批量解锁 ${changes.length} 段`, changes)
    if (result && result.updated.length) checked.value = []
  }

  return {
    multi,
    checked,
    batchBusy,
    checkedSegments,
    checkedCount,
    canUndo,
    canRedo,
    stateOf,
    commitChanges,
    undo,
    redo,
    toggleMulti,
    toggleChecked,
    checkAllVisible,
    batchFinalize,
    batchUnlock
  }
}
