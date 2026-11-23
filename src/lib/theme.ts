import { useEffect, useState } from 'preact/hooks'

// Display theme: follow the phone, or force dark (night, bars) or light (bright sun).
// index.html applies a saved choice before the first paint; this keeps it in step afterwards.

export type Theme = 'auto' | 'dark' | 'light'
const KEY = 'theme'
const EVENT = 'trip:theme'
const BG = { dark: '#0b0c0e', light: '#f2f1ec' }

export function getTheme(): Theme {
  try { const t = localStorage.getItem(KEY); return t === 'dark' || t === 'light' ? t : 'auto' } catch { return 'auto' }
}

/** The theme actually showing, for code that needs a concrete value (map style, canvas colours). */
export function resolvedTheme(t = getTheme()): 'dark' | 'light' {
  return t !== 'auto' ? t : matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
}

export function applyTheme(t = getTheme()) {
  const root = document.documentElement
  if (t === 'auto') delete root.dataset.theme
  else root.dataset.theme = t
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', BG[resolvedTheme(t)])
}

export function setTheme(t: Theme) {
  try { t === 'auto' ? localStorage.removeItem(KEY) : localStorage.setItem(KEY, t) } catch { /* private mode: this visit only */ }
  applyTheme(t)
  dispatchEvent(new CustomEvent(EVENT))
}

/** [chosen theme, resolved dark/light, setter]; re-renders when either changes. */
export function useTheme() {
  const [, bump] = useState(0)
  useEffect(() => {
    const on = () => { applyTheme(); bump((n) => n + 1) }
    const mq = matchMedia('(prefers-color-scheme: light)')
    addEventListener(EVENT, on)
    mq.addEventListener('change', on)
    return () => { removeEventListener(EVENT, on); mq.removeEventListener('change', on) }
  }, [])
  return [getTheme(), resolvedTheme(), setTheme] as const
}
