import { ref } from 'vue'
import { showToast } from 'fluidpill'

/* 专有词表：本地保存规则，批量替换当前筛选范围 */
export function useGlossary({ visibleSegments, canEditSeg, stateOf, commitChanges }) {
  const GLOSSARY_KEY = 'voxnote-glossary'
  const glossaryOpen = ref(false)
  const glossary = ref(loadGlossary())
  const glossaryDraft = ref({ from: '', to: '' })

  function loadGlossary() {
    try {
      const raw = localStorage.getItem(GLOSSARY_KEY)
      const list = raw ? JSON.parse(raw) : []
      return Array.isArray(list)
        ? list.filter((item) => item && typeof item.from === 'string' && item.from)
        : []
    } catch (e) {
      return []
    }
  }

  function persistGlossary() {
    try {
      localStorage.setItem(GLOSSARY_KEY, JSON.stringify(glossary.value))
    } catch (e) {
      /* 隐私模式下写不进去，词表只在本次会话生效 */
    }
  }

  function addGlossaryRule() {
    const from = glossaryDraft.value.from.trim()
    const to = glossaryDraft.value.to.trim()
    if (!from || !to) {
      showToast({ message: '错误词和正确词都要填', tone: 'warning' })
      return
    }
    if (glossary.value.some((item) => item.from === from)) {
      showToast({ message: '这条规则已存在', tone: 'warning' })
      return
    }
    glossary.value = [...glossary.value, { from, to }]
    glossaryDraft.value = { from: '', to: '' }
    persistGlossary()
  }

  function removeGlossaryRule(index) {
    glossary.value = glossary.value.filter((_, item) => item !== index)
    persistGlossary()
  }

  function replaceByGlossary(text) {
    let out = String(text || '')
    glossary.value.forEach((rule) => {
      out = out.split(rule.from).join(rule.to)
    })
    return out
  }

  async function applyGlossary() {
    if (!glossary.value.length) {
      showToast({ message: '词表还是空的，先加一条规则', tone: 'warning' })
      return
    }
    const changes = []
    let lockedCount = 0
    visibleSegments.value.forEach((seg) => {
      /* 参会者只替换自己的片段，其余交给主持人处理 */
      if (!canEditSeg(seg)) return
      if (seg.locked) {
        lockedCount += 1
        return
      }
      const base = seg.final || seg.post || ''
      const next = replaceByGlossary(base)
      if (next && next !== base) {
        changes.push({
          id: seg.id,
          revision: seg.revision,
          fields: ['final', 'locked'],
          before: stateOf(seg, ['final', 'locked']),
          after: { final: next, locked: false }
        })
      }
    })
    if (!changes.length) {
      showToast({
        message: lockedCount
          ? `当前范围没有可替换的未锁定片段（${lockedCount} 段已锁定）`
          : '当前范围没有命中词表的片段',
        tone: 'info'
      })
      return
    }
    const result = await commitChanges(`应用词表 ${changes.length} 段`, changes)
    if (result) {
      glossaryOpen.value = false
      if (lockedCount) {
        showToast({ message: `${lockedCount} 段已锁定，未自动替换`, tone: 'info' })
      }
    }
  }

  return {
    glossaryOpen,
    glossary,
    glossaryDraft,
    addGlossaryRule,
    removeGlossaryRule,
    replaceByGlossary,
    applyGlossary
  }
}
