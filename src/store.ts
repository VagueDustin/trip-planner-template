import { useEffect, useState } from 'preact/hooks'
import { persist, STATE_EVENT } from './lib/sync'
import { nowFromUrl } from './lib/time'

// Stars and done marks: the owner's sync to the server (lib/sync.ts); everything else ships with the build.
function readSet(key: string): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(key) ?? '[]')) } catch { return new Set() }
}
const writeSet = (key: string, s: Set<string>) => persist(key, [...s])

export function useSetPref(key: string) {
  const [set, setSet] = useState(() => readSet(key))
  useEffect(() => {
    const on = () => setSet(readSet(key))
    addEventListener(STATE_EVENT, on)
    return () => removeEventListener(STATE_EVENT, on)
  }, [key])
  const toggle = (id: string) => {
    const next = new Set(readSet(key))
    next.has(id) ? next.delete(id) : next.add(id)
    writeSet(key, next); setSet(next)
  }
  return [set, toggle] as const
}

/** Live clock; ?now=YYYY-MM-DDTHH:MM starts it at a simulated trip time and keeps ticking. */
export function useNow(tickMs = 30000) {
  const [base] = useState(() => {
    const sim = nowFromUrl(location.search)
    return sim ? { offset: sim.getTime() - Date.now() } : { offset: 0 }
  })
  const [now, setNow] = useState(() => new Date(Date.now() + base.offset))
  useEffect(() => {
    const tick = () => setNow(new Date(Date.now() + base.offset))
    const id = setInterval(tick, tickMs)
    const vis = () => document.visibilityState === 'visible' && tick()
    document.addEventListener('visibilitychange', vis)
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', vis) }
  }, [])
  return now
}

export interface Route { view: 'today' | 'day' | 'days' | 'map' | 'explore' | 'been' | 'nearby' | 'kit' | 'ask' | 'chat' | 'item'; arg?: string; params: URLSearchParams }

export function parseRoute(hash: string): Route {
  const [path, query = ''] = hash.replace(/^#\/?/, '').split('?')
  const [view, arg] = path.split('/')
  const params = new URLSearchParams(query)
  const known = ['day', 'days', 'map', 'explore', 'been', 'nearby', 'kit', 'ask', 'chat', 'item'] as const
  return { view: (known as readonly string[]).includes(view) ? (view as Route['view']) : 'today', arg, params }
}

export function useRoute() {
  const [route, setRoute] = useState(() => parseRoute(location.hash))
  useEffect(() => {
    const on = () => { setRoute(parseRoute(location.hash)); window.scrollTo(0, 0) }
    addEventListener('hashchange', on)
    return () => removeEventListener('hashchange', on)
  }, [])
  return route
}

/** Laptop-width layout (left rail, two panes, docked assistant): the same breakpoint as index.css. */
export const WIDE = '(min-width: 1024px)'
export function useWide() {
  const [wide, setWide] = useState(() => matchMedia(WIDE).matches)
  useEffect(() => {
    const mq = matchMedia(WIDE)
    const on = () => setWide(mq.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  return wide
}
