/* 声笺后台前端：原生 JS，无外部依赖；所有动态内容用 DOM API 写入，避免 XSS */
(() => {
  'use strict'

  const $ = (sel) => document.querySelector(sel)

  const STATUS = {
    scheduled: { label: '预约中', tone: 'neutral' },
    live: { label: '进行中', tone: 'danger', live: true },
    processing: { label: '识别中', tone: 'warning' },
    partial_ready: { label: '部分完成', tone: 'warning' },
    ended_unexpected: { label: '异常结束', tone: 'warning' },
    ready: { label: '已完成', tone: 'success' },
    expired: { label: '已清理', tone: 'muted' }
  }

  const ACTION_META = {
    login_ok: ['登录成功', 'success'],
    login_fail: ['登录失败', 'danger'],
    login_locked: ['登录锁定', 'warning'],
    logout: ['退出登录', 'neutral'],
    password_change: ['修改密码', 'accent'],
    password_change_fail: ['改密失败', 'danger'],
    user_reset_password: ['重置用户密码', 'accent'],
    user_delete: ['删除用户', 'danger'],
    meeting_end: ['结束会议', 'warning'],
    meeting_purge: ['清理会议', 'warning'],
    meeting_delete: ['删除会议', 'danger'],
    ai_config_update: ['更新 AI 配置', 'accent'],
    ai_config_test: ['测试 AI 连接', 'neutral']
  }

  const AI_PRESETS = {
    deepseek: { baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
    qwen: { baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
    siliconflow: { baseUrl: 'https://api.siliconflow.cn/v1', model: 'deepseek-ai/DeepSeek-V3' }
  }

  const state = {
    csrf: '',
    username: '',
    tab: 'users',
    overview: null,
    users: [],
    meetings: [],
    audit: [],
    ai: null,
    userQuery: '',
    meetingQuery: '',
    meetingFilter: 'all',
    confirmResolve: null
  }

  let loading = false

  /* ---------- DOM 辅助 ---------- */

  function el(tag, cls, text) {
    const node = document.createElement(tag)
    if (cls) node.className = cls
    if (text !== undefined && text !== null) node.textContent = String(text)
    return node
  }

  function svgIcon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.setAttribute('class', 'ico')
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use')
    use.setAttribute('href', '#i-' + name)
    svg.appendChild(use)
    return svg
  }

  function iconButton(iconName, title, onClick, options = {}) {
    const btn = el('button', 'icon-btn' + (options.danger ? ' danger' : ''))
    btn.type = 'button'
    btn.title = title
    btn.setAttribute('aria-label', title)
    btn.disabled = Boolean(options.disabled)
    btn.appendChild(svgIcon(iconName))
    if (!options.disabled) btn.addEventListener('click', onClick)
    return btn
  }

  function tag(text, tone, extra) {
    return el('span', 'tag ' + (tone || 'neutral') + (extra ? ' ' + extra : ''), text)
  }

  function emptyState(text) {
    return el('div', 'empty', text)
  }

  /* ---------- 格式化 ---------- */

  function pad(n) {
    return String(n).padStart(2, '0')
  }

  function fmtDateTime(value) {
    if (!value) return '—'
    const d = value instanceof Date ? value : new Date(typeof value === 'number' ? value : String(value))
    if (Number.isNaN(d.getTime())) return '—'
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
  }

  function fmtDuration(sec) {
    const total = Math.max(0, Math.round(Number(sec) || 0))
    const h = Math.floor(total / 3600)
    const m = Math.floor((total % 3600) / 60)
    const s = total % 60
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`
  }

  /* ---------- Toast ---------- */

  function toast(message, tone) {
    const host = $('#toasts')
    const node = el('div', 'toast' + (tone ? ' ' + tone : ''), message)
    host.appendChild(node)
    setTimeout(() => {
      node.remove()
    }, 3200)
  }

  /* ---------- 请求 ---------- */

  async function request(path, options = {}) {
    const method = options.method || 'GET'
    const headers = { Accept: 'application/json' }
    if (options.body !== undefined) headers['Content-Type'] = 'application/json'
    if (method !== 'GET' && state.csrf) headers['X-CSRF-Token'] = state.csrf
    let res
    try {
      res = await fetch('/api' + path, {
        method,
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        credentials: 'same-origin',
        cache: 'no-store'
      })
    } catch (err) {
      return { ok: false, status: 0, data: { error: '无法连接后台服务' } }
    }
    let data = {}
    try {
      data = await res.json()
    } catch (err) {
      data = {}
    }
    return { ok: res.ok, status: res.status, data: data || {} }
  }

  async function api(path, options) {
    const result = await request(path, options)
    if (result.status === 401) {
      showLogin()
      throw new Error(result.data.error || '请重新登录')
    }
    if (!result.ok) throw new Error(result.data.error || '请求失败')
    return result.data
  }

  /* ---------- 登录 / 退出 ---------- */

  function showLogin() {
    state.csrf = ''
    state.username = ''
    document.querySelectorAll('dialog[open]').forEach((dlg) => {
      try { dlg.close() } catch (err) { /* 忽略 */ }
    })
    $('#app-view').classList.add('hidden')
    $('#login-view').classList.remove('hidden')
    $('#login-error').textContent = ''
    setTimeout(() => {
      const input = $('#login-user')
      if (input) input.focus()
    }, 0)
  }

  function enterApp() {
    $('#login-view').classList.add('hidden')
    $('#app-view').classList.remove('hidden')
    $('#who').textContent = state.username ? '@' + state.username : ''
    loadAll(false)
  }

  async function onLogin(event) {
    event.preventDefault()
    const username = $('#login-user').value.trim()
    const password = $('#login-pass').value
    const errorEl = $('#login-error')
    errorEl.textContent = ''
    if (!username || !password) {
      errorEl.textContent = '请输入账号和密码'
      return
    }
    const btn = $('#login-btn')
    btn.disabled = true
    btn.textContent = '登录中…'
    try {
      const result = await request('/login', { method: 'POST', body: { username, password } })
      if (!result.ok) {
        errorEl.textContent = result.data.error || '登录失败'
        return
      }
      state.csrf = result.data.csrf
      state.username = result.data.username
      $('#login-pass').value = ''
      enterApp()
    } finally {
      btn.disabled = false
      btn.textContent = '登录'
    }
  }

  async function onLogout() {
    const ok = await confirmDialog({ title: '退出登录', message: '确定退出后台？', okText: '退出' })
    if (!ok) return
    try {
      await api('/logout', { method: 'POST' })
    } catch (err) {
      /* 会话已失效也直接回登录页 */
    }
    showLogin()
  }

  /* ---------- 加载数据 ---------- */

  async function loadAll(silent) {
    if (loading) return
    loading = true
    const btn = $('#btn-refresh')
    btn.classList.add('spin')
    btn.disabled = true
    try {
      const [overview, users, meetings] = await Promise.all([
        api('/overview'),
        api('/users'),
        api('/meetings')
      ])
      state.overview = overview
      state.users = users.items || []
      state.meetings = meetings.items || []
      renderOverview()
      renderUsers()
      renderMeetings()
      if (state.tab === 'audit') await loadAudit()
      if (state.tab === 'ai' && !silent) await loadAiConfig()
    } catch (err) {
      if (!silent) toast(err.message || '加载失败', 'error')
    } finally {
      loading = false
      btn.classList.remove('spin')
      btn.disabled = false
    }
  }

  async function loadAudit() {
    try {
      const data = await api('/audit')
      state.audit = data.items || []
      renderAudit()
    } catch (err) {
      toast(err.message || '加载日志失败', 'error')
    }
  }

  async function loadAiConfig() {
    try {
      const data = await api('/ai-config')
      state.ai = data.config || null
      renderAiConfig()
    } catch (err) {
      const errorEl = $('#ai-error')
      if (errorEl) errorEl.textContent = err.message || '加载 AI 配置失败'
      toast(err.message || '加载 AI 配置失败', 'error')
    }
  }

  /* ---------- 渲染：AI 配置 ---------- */

  function renderAiConfig() {
    const cfg = state.ai
    if (!cfg) return
    $('#ai-enabled').checked = Boolean(cfg.enabled)
    $('#ai-base-url').value = cfg.baseUrl || ''
    $('#ai-model').value = cfg.model || ''
    $('#ai-timeout').value = String(Math.round((Number(cfg.timeoutMs) || 60000) / 1000))
    $('#ai-api-key').value = ''
    $('#ai-clear-key').checked = false
    $('#ai-preset').value = ''
    $('#ai-error').textContent = ''
    const hint = $('#ai-key-hint')
    if (cfg.hasKey) {
      hint.textContent = `已保存 API Key：${cfg.keyHint}（留空保持不变 · ${cfg.externalReady ? '配置已生效' : '保存并启用后生效'}）`
    } else {
      hint.textContent = cfg.enabled ? '尚未配置 API Key，请填写后保存' : '尚未配置 API Key；启用外部 API 前需要填写'
    }
  }

  async function onAiSave(event) {
    event.preventDefault()
    const errorEl = $('#ai-error')
    errorEl.textContent = ''
    const apiKey = String($('#ai-api-key').value || '').trim()
    const clearKey = $('#ai-clear-key').checked
    if (clearKey && apiKey) {
      errorEl.textContent = '不能同时填写新 API Key 并勾选清除密钥'
      return
    }
    const timeoutSec = Number($('#ai-timeout').value)
    if (!Number.isFinite(timeoutSec) || timeoutSec < 10 || timeoutSec > 300) {
      errorEl.textContent = '单次请求超时需为 10–300 秒'
      return
    }
    const body = {
      enabled: $('#ai-enabled').checked,
      baseUrl: $('#ai-base-url').value.trim(),
      model: $('#ai-model').value.trim(),
      timeoutMs: Math.round(timeoutSec * 1000),
      apiKey,
      clearKey
    }
    const btn = $('#ai-save')
    btn.disabled = true
    btn.textContent = '保存中…'
    try {
      const data = await api('/ai-config', { method: 'POST', body })
      state.ai = data.config || null
      renderAiConfig()
      toast(state.ai && state.ai.externalReady ? '外部大模型 API 配置已保存并生效' : 'AI 配置已保存', 'ok')
      if (state.tab === 'audit') loadAudit()
    } catch (err) {
      errorEl.textContent = err.message || '保存失败'
    } finally {
      btn.disabled = false
      btn.textContent = '保存配置'
    }
  }

  async function onAiTest() {
    const errorEl = $('#ai-error')
    errorEl.textContent = ''
    const btn = $('#ai-test')
    btn.disabled = true
    btn.textContent = '测试中…'
    try {
      const data = await api('/ai-config/test', { method: 'POST' })
      toast(`连接成功：${data.model} · ${data.latencyMs}ms`, 'ok')
      if (state.tab === 'audit') loadAudit()
    } catch (err) {
      errorEl.textContent = err.message || '连接测试失败'
      toast('连接测试失败', 'error')
    } finally {
      btn.disabled = false
      btn.textContent = '测试连接'
    }
  }

  function onAiPresetChange() {
    const preset = AI_PRESETS[$('#ai-preset').value]
    if (!preset) return
    $('#ai-base-url').value = preset.baseUrl
    $('#ai-model').value = preset.model
    $('#ai-enabled').checked = true
    $('#ai-error').textContent = ''
  }

  /* ---------- 渲染：概览 ---------- */

  function renderOverview() {
    const ov = state.overview
    if (!ov) return
    const by = (ov.meetings && ov.meetings.byStatus) || {}
    const live = Number(by.live) || 0
    const done = (Number(by.ready) || 0) + (Number(by.partial_ready) || 0) +
      (Number(by.processing) || 0) + (Number(by.ended_unexpected) || 0)
    $('#stat-users').textContent = String(ov.users)
    $('#stat-live').textContent = String(live)
    $('#stat-live-dot').classList.toggle('hidden', live === 0)
    $('#stat-scheduled').textContent = String(Number(by.scheduled) || 0)
    $('#stat-done').textContent = String(done)
    $('#stat-expired').textContent = String(Number(by.expired) || 0)
    $('#badge-users').textContent = String(ov.users)
    $('#badge-meetings').textContent = String((ov.meetings && ov.meetings.total) || 0)
  }

  /* ---------- 渲染：用户 ---------- */

  function renderUsers() {
    const list = $('#users-list')
    list.replaceChildren()
    const keyword = state.userQuery.trim().toLowerCase()
    const items = state.users.filter((u) =>
      !keyword ||
      String(u.username || '').toLowerCase().includes(keyword) ||
      String(u.displayName || '').toLowerCase().includes(keyword))
    $('#users-count').textContent = `共 ${items.length} 位用户`
    if (!items.length) {
      list.appendChild(emptyState(keyword ? '没有匹配的用户' : '还没有注册用户'))
      return
    }
    items.forEach((u) => list.appendChild(userRow(u)))
  }

  function userRow(user) {
    const row = el('div', 'card-row row user-row')
    const name = user.displayName || user.username || '?'
    row.appendChild(el('span', 'avatar', String(name).trim().charAt(0).toUpperCase() || '?'))

    const main = el('div', 'row-main')
    const title = el('div', 'row-title')
    title.appendChild(el('strong', '', user.username))
    if (user.displayName && user.displayName !== user.username) {
      title.appendChild(el('span', 'sub', user.displayName))
    }
    main.appendChild(title)
    const retention = Number(user.retentionDays) === 0 ? '永久' : `${Number(user.retentionDays) || 90} 天`
    main.appendChild(el('div', 'row-meta', `注册于 ${fmtDateTime(user.createdAt)} · 录音保留 ${retention}`))
    row.appendChild(main)

    const owned = el('div', 'row-stat')
    owned.appendChild(el('b', '', String(user.ownedMeetings || 0)))
    owned.appendChild(el('span', '', '主持'))
    row.appendChild(owned)

    const joined = el('div', 'row-stat')
    joined.appendChild(el('b', '', String(user.memberMeetings || 0)))
    joined.appendChild(el('span', '', '参与'))
    row.appendChild(joined)

    const actions = el('div', 'row-actions')
    actions.appendChild(iconButton('key', '重置登录密码', () => runUserReset(user)))
    actions.appendChild(iconButton('trash', '删除用户', () => runUserDelete(user), { danger: true }))
    row.appendChild(actions)
    return row
  }

  async function runUserReset(user) {
    const ok = await confirmDialog({
      title: '重置登录密码',
      message: `确定重置用户「${user.username}」的登录密码？将生成 12 位临时密码，原密码立即失效。`,
      okText: '重置密码',
      danger: false
    })
    if (!ok) return
    try {
      const data = await api(`/users/${encodeURIComponent(user.id)}/reset-password`, { method: 'POST' })
      $('#reset-msg').textContent = `用户「${data.username}」的新密码如下，请转交给用户：`
      $('#reset-secret').textContent = data.password
      $('#dlg-reset').showModal()
      toast('密码已重置', 'ok')
    } catch (err) {
      toast(err.message || '重置失败', 'error')
    }
  }

  async function runUserDelete(user) {
    const extra = []
    if (user.ownedMeetings) extra.push(`名下 ${user.ownedMeetings} 场会议（含录音与文字）`)
    if (user.memberMeetings) extra.push(`${user.memberMeetings} 个会议成员身份`)
    const message = extra.length
      ? `将永久删除用户「${user.username}」，同时清除其${extra.join('、')}。此操作不可恢复。`
      : `将永久删除用户「${user.username}」。此操作不可恢复。`
    const ok = await confirmDialog({ title: '删除用户', message, okText: '删除用户' })
    if (!ok) return
    try {
      await api(`/users/${encodeURIComponent(user.id)}`, { method: 'DELETE' })
      toast(`已删除用户 ${user.username}`, 'ok')
      await loadAll(true)
    } catch (err) {
      toast(err.message || '删除失败', 'error')
    }
  }

  /* ---------- 渲染：会议 ---------- */

  function matchesMeetingFilter(meeting, filter) {
    if (filter === 'all') return true
    if (filter === 'done') return ['processing', 'partial_ready', 'ready'].includes(meeting.status)
    return meeting.status === filter
  }

  function renderMeetings() {
    const list = $('#meetings-list')
    list.replaceChildren()
    const keyword = state.meetingQuery.trim().toLowerCase()
    const items = state.meetings.filter((m) => {
      if (!matchesMeetingFilter(m, state.meetingFilter)) return false
      if (!keyword) return true
      return [m.title, m.id, m.ownerUsername, m.ownerDisplayName]
        .some((value) => String(value || '').toLowerCase().includes(keyword))
    })
    const total = state.meetings.length
    $('#meetings-count').textContent = items.length === total ? `共 ${total} 场会议` : `显示 ${items.length} / 共 ${total} 场`
    if (!items.length) {
      list.appendChild(emptyState(keyword || state.meetingFilter !== 'all' ? '没有匹配的会议' : '还没有会议'))
      return
    }
    items.forEach((m) => list.appendChild(meetingRow(m)))
  }

  function meetingRow(meeting) {
    const meta = STATUS[meeting.status] || { label: meeting.status || '未知', tone: 'neutral' }
    const row = el('div', 'card-row row meeting-row')

    const tagWrap = el('div', 'row-tag')
    tagWrap.appendChild(tag(meta.label, meta.tone, meta.live ? 'live' : ''))
    row.appendChild(tagWrap)

    const main = el('div', 'row-main')
    const title = el('div', 'row-title')
    title.appendChild(el('strong', '', meeting.title || '未命名会议'))
    title.appendChild(el('span', 'sub mono', meeting.id))
    main.appendChild(title)

    const owner = meeting.ownerUsername
      ? `主持人 ${meeting.ownerDisplayName || meeting.ownerUsername}（@${meeting.ownerUsername}）`
      : '主持人 已注销'
    let metaText = `${owner} · 创建 ${fmtDateTime(meeting.createdAt)}`
    if (meeting.status === 'live') metaText += ` · 开始 ${fmtDateTime(meeting.startedMs || meeting.createdAt)}`
    main.appendChild(el('div', 'row-meta', metaText))

    const details = [`成员 ${meeting.members}`, meeting.recording ? '录音 开' : '录音 关']
    if (meeting.locked) details.push('已锁定')
    if (meeting.totalTracks > 0) details.push(`识别 ${meeting.doneTracks}/${meeting.totalTracks}`)
    main.appendChild(el('div', 'row-meta', details.join(' · ')))
    row.appendChild(main)

    const side = el('div', 'meeting-side')
    let sideValue = fmtDuration(meeting.durationSec)
    let sideLabel = '时长'
    if (meeting.status === 'scheduled') {
      sideValue = '—'
      sideLabel = '未开始'
    } else if (meeting.status === 'live') {
      sideValue = fmtDuration(Math.max(0, Math.round((Date.now() - (Number(meeting.startedMs) || Date.now())) / 1000)))
      sideLabel = '已进行'
    }
    side.appendChild(el('b', 'mono', sideValue))
    side.appendChild(el('span', '', sideLabel))
    row.appendChild(side)

    const actions = el('div', 'row-actions')
    if (meeting.status === 'live') {
      actions.appendChild(iconButton('stop', '强制结束会议', () => runMeetingEnd(meeting), { danger: true }))
    }
    if (['ready', 'partial_ready', 'ended_unexpected'].includes(meeting.status)) {
      actions.appendChild(iconButton('eraser', '清理录音与文字（标记为已清理）', () => runMeetingPurge(meeting)))
    }
    actions.appendChild(iconButton(
      'trash',
      meeting.status === 'live' ? '进行中的会议需先结束才能删除' : '删除会议',
      () => runMeetingDelete(meeting),
      { danger: true, disabled: meeting.status === 'live' }
    ))
    row.appendChild(actions)
    return row
  }

  async function runMeetingEnd(meeting) {
    const ok = await confirmDialog({
      title: '强制结束会议',
      message: `将立即结束会议「${meeting.title}」，并把状态标记为「异常结束」。正在参会的客户端可能需要重新进入页面才能看到状态变化。`,
      okText: '结束会议'
    })
    if (!ok) return
    try {
      await api(`/meetings/${encodeURIComponent(meeting.id)}/end`, { method: 'POST' })
      toast('会议已强制结束', 'ok')
      await loadAll(true)
    } catch (err) {
      toast(err.message || '操作失败', 'error')
    }
  }

  async function runMeetingPurge(meeting) {
    const ok = await confirmDialog({
      title: '清理会议内容',
      message: `将清理会议「${meeting.title}」的录音、字幕与导出（状态变为「已清理」），只保留标题与基本信息。此操作不可恢复。`,
      okText: '清理内容'
    })
    if (!ok) return
    try {
      await api(`/meetings/${encodeURIComponent(meeting.id)}/purge`, { method: 'POST' })
      toast('已清理会议内容', 'ok')
      await loadAll(true)
    } catch (err) {
      toast(err.message || '操作失败', 'error')
    }
  }

  async function runMeetingDelete(meeting) {
    const ok = await confirmDialog({
      title: '删除会议',
      message: `将永久删除会议「${meeting.title}」及其录音、字幕、导出等全部数据。此操作不可恢复。`,
      okText: '删除会议'
    })
    if (!ok) return
    try {
      await api(`/meetings/${encodeURIComponent(meeting.id)}`, { method: 'DELETE' })
      toast('会议已删除', 'ok')
      await loadAll(true)
    } catch (err) {
      toast(err.message || '删除失败', 'error')
    }
  }

  /* ---------- 渲染：操作日志 ---------- */

  function renderAudit() {
    const list = $('#audit-list')
    list.replaceChildren()
    $('#audit-count').textContent = `最近 ${state.audit.length} 条操作记录`
    if (!state.audit.length) {
      list.appendChild(emptyState('暂无操作记录'))
      return
    }
    state.audit.forEach((item) => {
      const meta = ACTION_META[item.action] || [item.action || '未知操作', 'neutral']
      const row = el('div', 'card-row row audit-row')
      row.appendChild(el('span', 'audit-time', fmtDateTime(item.at)))
      const tagWrap = el('div', 'row-tag')
      tagWrap.appendChild(tag(meta[0], meta[1]))
      row.appendChild(tagWrap)
      const main = el('div', 'audit-main')
      if (item.target) {
        main.appendChild(el('b', '', item.target))
        main.appendChild(document.createTextNode(' · '))
      }
      main.appendChild(document.createTextNode(item.detail || '—'))
      row.appendChild(main)
      row.appendChild(el('span', 'audit-actor', item.actor ? '@' + item.actor : '未登录'))
      list.appendChild(row)
    })
  }

  /* ---------- 确认框 ---------- */

  function confirmDialog(options) {
    const dlg = $('#dlg-confirm')
    $('#confirm-title').textContent = options.title || '确认操作'
    $('#confirm-msg').textContent = options.message || ''
    const ok = $('#confirm-ok')
    ok.textContent = options.okText || '确认'
    ok.className = 'btn ' + (options.danger === false ? 'primary' : 'danger')
    dlg.returnValue = 'cancel'
    return new Promise((resolve) => {
      state.confirmResolve = resolve
      dlg.showModal()
    })
  }

  /* ---------- 栏目切换 ---------- */

  function switchTab(tab) {
    state.tab = tab
    document.querySelectorAll('#tabs .tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tab)
    })
    ;['users', 'meetings', 'ai', 'audit'].forEach((name) => {
      $('#panel-' + name).classList.toggle('hidden', name !== tab)
    })
    if (tab === 'audit') loadAudit()
    if (tab === 'ai') loadAiConfig()
  }

  /* ---------- 修改密码 ---------- */

  function openPasswordDialog() {
    $('#password-form').reset()
    $('#pw-error').textContent = ''
    $('#dlg-password').showModal()
    setTimeout(() => $('#pw-current').focus(), 0)
  }

  async function onPasswordSubmit(event) {
    event.preventDefault()
    const current = $('#pw-current').value
    const next = $('#pw-next').value
    const confirm = $('#pw-confirm').value
    const errorEl = $('#pw-error')
    errorEl.textContent = ''
    if (next.length < 12) {
      errorEl.textContent = '新密码至少 12 位'
      return
    }
    if (next !== confirm) {
      errorEl.textContent = '两次输入的新密码不一致'
      return
    }
    const btn = $('#pw-submit')
    btn.disabled = true
    try {
      await api('/password', { method: 'POST', body: { current, next } })
      $('#dlg-password').close()
      toast('密码已更新，其它设备上的会话已失效', 'ok')
    } catch (err) {
      errorEl.textContent = err.message || '修改失败'
    } finally {
      btn.disabled = false
    }
  }

  async function copyResetPassword() {
    const text = $('#reset-secret').textContent || ''
    let copied = false
    try {
      await navigator.clipboard.writeText(text)
      copied = true
    } catch (err) {
      /* 回退到选区复制 */
    }
    if (!copied) {
      try {
        const range = document.createRange()
        range.selectNodeContents($('#reset-secret'))
        const selection = window.getSelection()
        selection.removeAllRanges()
        selection.addRange(range)
        copied = document.execCommand('copy')
      } catch (err) {
        copied = false
      }
    }
    toast(copied ? '已复制密码' : '复制失败，请手动选择复制', copied ? 'ok' : 'error')
  }

  /* ---------- 事件绑定与启动 ---------- */

  function bindEvents() {
    $('#login-form').addEventListener('submit', onLogin)
    $('#btn-refresh').addEventListener('click', () => loadAll(false))
    $('#btn-logout').addEventListener('click', onLogout)
    $('#btn-password').addEventListener('click', openPasswordDialog)
    $('#pw-cancel').addEventListener('click', () => $('#dlg-password').close())
    $('#password-form').addEventListener('submit', onPasswordSubmit)
    $('#reset-close').addEventListener('click', () => $('#dlg-reset').close())
    $('#reset-copy').addEventListener('click', copyResetPassword)
    $('#ai-form').addEventListener('submit', onAiSave)
    $('#ai-test').addEventListener('click', onAiTest)
    $('#ai-preset').addEventListener('change', onAiPresetChange)

    $('#dlg-confirm').addEventListener('close', () => {
      const resolve = state.confirmResolve
      state.confirmResolve = null
      if (resolve) resolve($('#dlg-confirm').returnValue === 'ok')
    })

    $('#tabs').addEventListener('click', (event) => {
      const btn = event.target.closest('.tab')
      if (btn && btn.dataset.tab) switchTab(btn.dataset.tab)
    })

    $('#users-search').addEventListener('input', (event) => {
      state.userQuery = event.target.value
      renderUsers()
    })
    $('#meetings-search').addEventListener('input', (event) => {
      state.meetingQuery = event.target.value
      renderMeetings()
    })
    $('#meeting-filters').addEventListener('click', (event) => {
      const chip = event.target.closest('.chip')
      if (!chip || !chip.dataset.filter) return
      state.meetingFilter = chip.dataset.filter
      document.querySelectorAll('#meeting-filters .chip').forEach((item) => {
        item.classList.toggle('active', item === chip)
      })
      renderMeetings()
    })

    /* 页面可见时每 30 秒静默刷新一次；有弹窗时不打扰 */
    setInterval(() => {
      if (!state.csrf || document.hidden) return
      if (document.querySelector('dialog[open]')) return
      loadAll(true)
    }, 30000)
  }

  async function boot() {
    bindEvents()
    const result = await request('/session')
    if (result.ok && result.data.authenticated) {
      state.csrf = result.data.csrf
      state.username = result.data.username
      enterApp()
    } else {
      showLogin()
    }
  }

  document.addEventListener('DOMContentLoaded', boot)
})()
