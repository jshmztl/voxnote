/* POC 诊断结果渲染（普通脚本，dev / file:// / app:// 三处共用） */
(function (global) {
  'use strict'

  var STATUS_TEXT = {
    PASS: '通过',
    FAIL: '失败',
    BLOCKED: '缺凭据',
    SKIP: '跳过',
    INFO: '信息'
  }

  function el(tag, className, text) {
    var node = document.createElement(tag)
    if (className) node.className = className
    if (text !== undefined) node.textContent = text
    return node
  }

  function mount(info) {
    var root = document.getElementById('poc')
    if (!root) return
    root.innerHTML = ''

    var head = el('header', 'poc-head')
    var h1 = el('h1', '', 'TRTC Web SDK × Electron 兼容性 POC')
    var meta = el('div', 'poc-meta')
    var versions = info.versions || {}
    var chips = [
      '加载方式：' + (info.mode || '?'),
      '权限处理器：' + (info.perm || '?'),
      '假麦克风：' + (info.fakeMic ? '开' : '关'),
      '入会身份：' + (info.userId || '?') + ' / 房间 ' + (info.roomId || '?'),
      '凭据：' + (info.hasCredential ? '已注入' : '未配置'),
      'Electron ' + (versions.electron || '?'),
      'Chromium ' + (versions.chrome || '?'),
      '平台 ' + (info.platform || '?')
    ]
    chips.forEach(function (text) { meta.appendChild(el('span', 'chip', text)) })
    head.appendChild(h1)
    head.appendChild(meta)
    root.appendChild(head)

    var summary = el('div', 'poc-summary', '正在运行诊断…')
    summary.id = 'poc-summary'
    root.appendChild(summary)

    var list = el('div', 'poc-list')
    list.id = 'poc-list'
    root.appendChild(list)

    var foot = el('div', 'poc-foot')
    foot.appendChild(el('span', '', '结果仅显示在本页与开发者控制台，不落盘、不上报；BLOCKED / SKIP = 缺凭据或缺环境，不能算通过。'))
    root.appendChild(foot)

    render([])
  }

  function render(results) {
    var list = document.getElementById('poc-list')
    var summary = document.getElementById('poc-summary')
    if (!list) return
    list.innerHTML = ''

    var counts = { PASS: 0, FAIL: 0, BLOCKED: 0, SKIP: 0, INFO: 0 }
    results.forEach(function (item) {
      counts[item.status] = (counts[item.status] || 0) + 1
      var row = el('div', 'row status-' + String(item.status).toLowerCase())
      var badge = el('span', 'badge', item.status)
      var body = el('div', 'row-body')
      var title = el('div', 'row-title', item.title + (item.id ? '  ·  ' + item.id : ''))
      var detail = el('div', 'row-detail', item.detail || '')
      body.appendChild(title)
      body.appendChild(detail)
      if (item.data) {
        var details = el('details', 'row-data')
        details.appendChild(el('summary', '', '查看原始数据'))
        var pre = el('pre', '', JSON.stringify(item.data, null, 2))
        details.appendChild(pre)
        body.appendChild(details)
      }
      row.appendChild(badge)
      row.appendChild(body)
      list.appendChild(row)
    })

    if (summary) {
      summary.textContent = '通过 ' + counts.PASS + ' · 失败 ' + counts.FAIL +
        ' · 缺凭据 ' + counts.BLOCKED + ' · 跳过 ' + counts.SKIP + ' · 信息 ' + counts.INFO +
        (results.length ? '' : '（等待结果…）')
    }
  }

  global.__POC_UI__ = { mount: mount, render: render, statusText: STATUS_TEXT }
})(window)
