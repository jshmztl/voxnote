import { computed, ref, watch } from 'vue'
import { theme } from 'fluidpill'

/* 主题色预设：每套配色分别给出浅色 / 深色下的强调色、按钮前景色、渐变与氛围光。
 * 只覆盖少量 CSS 变量，FluidPill 组件与 Liquid Glass 材质会自动跟随。 */
export const accentItems = [
  {
    id: 'ocean',
    label: '蔚蓝',
    desc: '清澈专注的默认配色',
    swatch: ['#4DA6FF', '#007AFF'],
    light: {
      accent: '#007AFF',
      onAccent: '#FFFFFF',
      grad: 'linear-gradient(150deg, #4DA6FF, #007AFF 62%, #0062CC)',
      glow: 'rgba(0, 122, 255, 0.34)',
      blob: 'rgba(0, 122, 255, 0.22)'
    },
    dark: {
      accent: '#0A84FF',
      onAccent: '#FFFFFF',
      grad: 'linear-gradient(150deg, #5AB0FF, #0A84FF 62%, #0059B8)',
      glow: 'rgba(10, 132, 255, 0.42)',
      blob: 'rgba(10, 132, 255, 0.30)'
    }
  },
  {
    id: 'violet',
    label: '暮紫',
    desc: '柔和而有创造力的紫调',
    swatch: ['#A79BFF', '#6C5CE7'],
    light: {
      accent: '#6C5CE7',
      onAccent: '#FFFFFF',
      grad: 'linear-gradient(150deg, #A79BFF, #6C5CE7 62%, #4B3FCC)',
      glow: 'rgba(108, 92, 231, 0.34)',
      blob: 'rgba(108, 92, 231, 0.22)'
    },
    dark: {
      accent: '#9B8CFF',
      onAccent: '#140F33',
      grad: 'linear-gradient(150deg, #C2B8FF, #9B8CFF 62%, #5B4CE0)',
      glow: 'rgba(139, 123, 255, 0.42)',
      blob: 'rgba(139, 123, 255, 0.30)'
    }
  },
  {
    id: 'emerald',
    label: '松绿',
    desc: '沉静护眼的自然绿',
    swatch: ['#3FC7A3', '#0E8A6F'],
    light: {
      accent: '#0E8A6F',
      onAccent: '#FFFFFF',
      grad: 'linear-gradient(150deg, #3FC7A3, #0E8A6F 62%, #086651)',
      glow: 'rgba(14, 138, 111, 0.32)',
      blob: 'rgba(14, 138, 111, 0.20)'
    },
    dark: {
      accent: '#3DD6A8',
      onAccent: '#04241B',
      grad: 'linear-gradient(150deg, #7BEBCB, #3DD6A8 62%, #12876A)',
      glow: 'rgba(43, 191, 147, 0.40)',
      blob: 'rgba(43, 191, 147, 0.28)'
    }
  },
  {
    id: 'rose',
    label: '山茶',
    desc: '温暖醒目的莓果红',
    swatch: ['#FF8FB1', '#D6336C'],
    light: {
      accent: '#D6336C',
      onAccent: '#FFFFFF',
      grad: 'linear-gradient(150deg, #FF8FB1, #D6336C 62%, #A61E4D)',
      glow: 'rgba(214, 51, 108, 0.32)',
      blob: 'rgba(214, 51, 108, 0.20)'
    },
    dark: {
      accent: '#FF6B95',
      onAccent: '#2A0712',
      grad: 'linear-gradient(150deg, #FFB3C9, #FF6B95 62%, #C2255C)',
      glow: 'rgba(255, 107, 149, 0.40)',
      blob: 'rgba(255, 107, 149, 0.28)'
    }
  },
  {
    id: 'amber',
    label: '琥珀',
    desc: '明快有活力的暖橙',
    swatch: ['#FFC266', '#E08600'],
    light: {
      accent: '#B86A00',
      onAccent: '#FFFFFF',
      grad: 'linear-gradient(150deg, #FFC266, #E08600 62%, #A85F00)',
      glow: 'rgba(224, 134, 0, 0.32)',
      blob: 'rgba(224, 134, 0, 0.19)'
    },
    dark: {
      accent: '#F5A524',
      onAccent: '#2A1A00',
      grad: 'linear-gradient(150deg, #FFD08A, #F5A524 62%, #B8740A)',
      glow: 'rgba(245, 165, 36, 0.40)',
      blob: 'rgba(245, 165, 36, 0.26)'
    }
  },
  {
    id: 'graphite',
    label: '石墨',
    desc: '克制中性的专业灰',
    swatch: ['#94A3B8', '#4A5568'],
    light: {
      accent: '#4A5568',
      onAccent: '#FFFFFF',
      grad: 'linear-gradient(150deg, #94A3B8, #4A5568 62%, #2D3748)',
      glow: 'rgba(71, 85, 105, 0.30)',
      blob: 'rgba(71, 85, 105, 0.18)'
    },
    dark: {
      accent: '#B4C0D3',
      onAccent: '#0B1220',
      grad: 'linear-gradient(150deg, #D5DEEA, #B4C0D3 62%, #64748B)',
      glow: 'rgba(148, 163, 184, 0.36)',
      blob: 'rgba(148, 163, 184, 0.24)'
    }
  }
]

const STORAGE_KEY = 'voxnote-accent'
const DEFAULT_ID = 'ocean'

function readStoredAccent() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY)
    return accentItems.some((item) => item.id === stored) ? stored : DEFAULT_ID
  } catch (e) {
    return DEFAULT_ID
  }
}

export const accentId = ref(readStoredAccent())

/* 系统外观单独做响应式状态：主题设为「自动」时，系统切换深色也能同步更新预览与配色 */
const systemDark = ref(false)
if (typeof window !== 'undefined') {
  try {
    systemDark.value = window.matchMedia('(prefers-color-scheme: dark)').matches
  } catch (e) {
    systemDark.value = false
  }
}

function hexToRgb(hex) {
  const value = String(hex || '').replace('#', '').trim()
  const full = value.length === 3 ? value.split('').map((c) => c + c).join('') : value
  if (!/^[0-9a-f]{6}$/i.test(full)) return null
  return {
    r: parseInt(full.slice(0, 2), 16),
    g: parseInt(full.slice(2, 4), 16),
    b: parseInt(full.slice(4, 6), 16)
  }
}

function rgba(hex, alpha) {
  const rgb = hexToRgb(hex)
  if (!rgb) return `rgba(0, 122, 255, ${alpha})`
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha})`
}

function currentAccentItem() {
  return accentItems.find((item) => item.id === accentId.value) || accentItems[0]
}

function prefersDark() {
  return systemDark.value
}

function isDarkMode() {
  if (theme.value === 'dark') return true
  if (theme.value === 'light') return false
  return prefersDark()
}

/* 当前生效的调色板（随浅色 / 深色与系统配色变化） */
export const activeAccent = computed(() => {
  const item = currentAccentItem()
  return { ...item, mode: isDarkMode() ? item.dark : item.light }
})

/* 把当前主题色写入根节点内联 CSS 变量：优先级高于 FluidPill 的亮 / 暗令牌 */
export function applyAccentTheme() {
  if (typeof document === 'undefined') return
  const item = currentAccentItem()
  const dark = isDarkMode()
  const palette = dark ? item.dark : item.light
  const root = document.documentElement
  root.dataset.accent = item.id
  root.style.setProperty('--color-accent', palette.accent)
  root.style.setProperty('--color-accent-soft', rgba(palette.accent, dark ? 0.24 : 0.12))
  root.style.setProperty('--color-link', palette.accent)
  root.style.setProperty('--color-on-accent', palette.onAccent)
  root.style.setProperty('--color-switch-on', palette.accent)
  root.style.setProperty('--accent-grad', palette.grad)
  root.style.setProperty('--accent-glow', palette.glow)
  root.style.setProperty('--blob-a', palette.blob)
}

export const accentModel = computed({
  get: () => accentId.value,
  set: (value) => {
    const next = accentItems.some((item) => item.id === value) ? value : DEFAULT_ID
    accentId.value = next
    try {
      localStorage.setItem(STORAGE_KEY, next)
    } catch (e) {
      /* 隐私模式下忽略 */
    }
    applyAccentTheme()
  }
})

export function resetAccent() {
  accentModel.value = DEFAULT_ID
}

let initialized = false

/* 在 main.js 挂载前调用一次：应用已保存配色，并监听亮暗切换与系统配色变化 */
export function initAccentTheme() {
  if (initialized || typeof window === 'undefined') return
  initialized = true
  applyAccentTheme()
  watch([theme, accentId], applyAccentTheme)
  try {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => {
      systemDark.value = media.matches
      if (theme.value === 'auto') applyAccentTheme()
    }
    if (media.addEventListener) media.addEventListener('change', onChange)
    else if (media.addListener) media.addListener(onChange)
  } catch (e) {
    /* 老旧环境不支持 matchMedia 时只跟随 fluidpill 的 theme */
  }
}
