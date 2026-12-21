/* 版本更新说明：供更新后首次启动弹窗、设置 → 关于、帮助中心底部查看。
 * 约定：发版时在最前面追加新版本，并只保留最近 5 个版本（新 → 旧）。
 * 每条记录包含：版本号、日期、一句话标题、按「新增 / 改进 / 修复」分组的条目。 */
export const CHANGELOG = [
  {
    version: '0.1.13',
    date: '2026-12-21',
    title: '帮助中心更清晰，新增版本更新说明',
    groups: [
      {
        label: '新增',
        tone: 'new',
        items: [
          '更新后首次打开自动展示本次更新内容，可在「设置 → 关于」或帮助中心底部查看更新说明',
          '更新说明保留最近 5 个版本，包含新增、改进与修复记录'
        ]
      },
      {
        label: '改进',
        tone: 'improve',
        items: ['帮助中心改为不透明背景，在亮色 / 暗色主题与彩色壁纸下内容都清晰可读']
      }
    ]
  },
  {
    version: '0.1.12',
    date: '2026-12-20',
    title: '国内下载与自动更新提速',
    groups: [
      {
        label: '改进',
        tone: 'improve',
        items: [
          '安装包下载与自动更新优先走腾讯 CNB 国内 CDN，国内下载更快；不可用时自动回退 GitHub / Cloudflare 代理',
          '下载前多源测速择优，低速自动切换下载源，每个安装包都校验 SHA-256',
          '发版流程增加 CNB 自动发布与源码镜像同步，发布失败不影响 GitHub Release'
        ]
      }
    ]
  },
  {
    version: '0.1.11',
    date: '2026-12-20',
    title: '导出与回放修复，帮助中心上线',
    groups: [
      {
        label: '新增',
        tone: 'new',
        items: ['应用内帮助中心：使用流程、特性导览、快捷键与常见问题，会中打开不打断会议']
      },
      {
        label: '改进',
        tone: 'improve',
        items: [
          '音频导出支持 MP4（AAC）/ MKV（无损封装）/ WebM（原始分轨）与自定义导出目录',
          '离开会议前增加确认，避免误触退出'
        ]
      },
      {
        label: '修复',
        tone: 'fix',
        items: [
          '修复混音回放时长与定位偏差',
          '修复实时字幕归属与成员端同步问题',
          '修复 OBS 联动与增强降噪单声道异常'
        ]
      }
    ]
  },
  {
    version: '0.1.10',
    date: '2026-12-20',
    title: '模型手动导入与托盘 / 图标修复',
    groups: [
      {
        label: '新增',
        tone: 'new',
        items: [
          '实时字幕模型包改为界面提供下载地址 + 应用内导入，支持 .gguf 或整包 .zip，导入时校验大小与 SHA-256',
          '自动检查更新：启动后检查、每 4 小时检查一次，发现新版本弹窗提示并支持立即更新'
        ]
      },
      {
        label: '修复',
        tone: 'fix',
        items: [
          '修复点最小化后缩到任务栏的问题，统一收进系统托盘',
          '修复打包后任务栏与托盘图标不是软件 logo 的问题',
          'OBS 密码改为密文保存与显示'
        ]
      }
    ]
  },
  {
    version: '0.1.9',
    date: '2026-12-20',
    title: '全新窗口外框与置顶悬浮窗',
    groups: [
      {
        label: '新增',
        tone: 'new',
        items: [
          '自绘玻璃标题栏，支持最小化 / 最大化 / 关闭',
          '会中最小化或隐藏到托盘时自动呼出 240×74 置顶悬浮窗，显示当前发言人、头像与实时音量条',
          '关闭主窗口可选择每次询问 / 最小化到托盘 / 直接退出，会中退出前强制确认'
        ]
      },
      {
        label: '改进',
        tone: 'improve',
        items: ['悬浮窗支持一键切换置顶与返回主窗口']
      }
    ]
  }
]

export const LATEST_CHANGELOG_VERSION = CHANGELOG[0].version

export function findChangelog(version) {
  const normalized = String(version || '').replace(/^v/i, '')
  if (!normalized) return null
  return CHANGELOG.find((item) => item.version === normalized) || null
}
