import type { App } from '../../ctx'
import { DAYS } from '../../data/trip'
import type { Item } from '../../data/types'
import type { DayPlan } from '../plan'
import { instant } from '../time'
import type { ToolEnv } from './tools'

// Shared fakes for the assistant tests: a few ideas, a plan for Nov 1, and an in-memory browser.

export const item = (id: string, over: Partial<Item> = {}): Item => ({
  id, kind: 'place', title: id.replace(/-/g, ' '), city: 'tokyo', area: 'Shibuya', lat: 35.659, lon: 139.7, tags: ['food'],
  summary: 'A place.', dates: [], confidence: 'verified', hours: '10:00-22:00', ...over,
})

export const ITEMS: Item[] = [
  item('tokyo-ramen', { title: 'Ramen Street', tags: ['food'], price: '¥1,200', area: 'Tokyo Station', lat: 35.681, lon: 139.767 }),
  item('tokyo-ghibli-museum', { title: 'Ghibli Museum', area: 'Mitaka', tags: ['anime', 'culture'], lat: 35.696, lon: 139.570, hours: '10:00-18:00',
    only_dates: true, dates: [{ date: '2027-10-31', end_date: '2027-11-02', start: '10:00', end: '18:00' }], booking: 'required' }),
  item('tokyo-bar', { title: 'Golden | Gai', tags: ['nightlife', 'themed-bar'], hours: '19:00-04:00', lat: 35.694, lon: 139.704, area: 'Shinjuku' }),
  item('seoul-market', { title: 'Gwangjang Market', city: 'seoul', area: 'Jongno', lat: 37.57, lon: 127.0 }),
  item('tokyo-tip', { title: 'Suica tip', advice: true, lat: null, lon: null }),
]

export const NOV2 = '2027-11-01'
export const TOKYO_EVENING = instant(NOV2, '20:05', 'tokyo')

export function planFor(date: string, items: Item[]): DayPlan {
  const day = DAYS.find((d) => d.date === date)!
  const bar = items.find((i) => i.id === 'tokyo-bar')!
  return {
    day, more: items.slice(0, 2), sun: { sunrise: 360, sunset: 1006 },
    entries: [
      { key: 'sun', kind: 'sun', start: 360, end: 360, label: 'Sunrise', why: [] },
      { key: 'bar', kind: 'item', start: 1260, end: 1350, label: bar.title, item: bar, slot: 'night', pinned: true, why: ['Starred'] },
    ],
  }
}

export function fakeApp(over: Partial<App> = {}): App {
  const items = over.items ?? ITEMS
  const starred = new Set<string>(['tokyo-ramen'])
  return {
    items, byId: new Map(items.map((i) => [i.id, i])), plans: new Map([[NOV2, planFor(NOV2, items)]]), weather: new Map(),
    visitedOn: new Map([['tokyo-ramen', ['2022-11-05']]]), starred, done: new Set(),
    toggleStar: (id) => { starred.has(id) ? starred.delete(id) : starred.add(id) },
    toggleDone: () => {}, openItem: () => {}, now: TOKYO_EVENING, user: 'alex', canEdit: true, wide: false, docked: false, setDock: () => {},
    lens: { id: 'group', name: 'alex', group: true, mine: true, label: 'Group plan' }, setLens: () => {}, planEditable: true,
    ...over,
  }
}

export const fakeEnv = (over: Partial<App> = {}, fix = { lat: 35.6595, lon: 139.7005 }): ToolEnv =>
  ({ app: fakeApp(over), rsvp: { 'tokyo-bar': ['kenji'] }, locate: async () => fix })

/** localStorage and window events for modules that use them (custom plans, I'm in). */
export function fakeBrowser() {
  const store = new Map<string, string>()
  const ls = {
    getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, String(v)) },
    removeItem: (k: string) => { store.delete(k) }, clear: () => store.clear(), key: () => null, length: 0,
  }
  Object.assign(globalThis, { localStorage: ls, dispatchEvent: () => true })
  return store
}
