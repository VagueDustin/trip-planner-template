import { HOTEL_ITEMS } from './hotel'
import { LOUNGE_ITEMS } from './lounges'
import { RIDE_ITEMS } from './rides'
import { CITIES } from './trip'
import type { City, Item } from './types'

// Every research file is bundled at build time; adding a file to research/ is enough.
const files = import.meta.glob<Item[]>('@trip/research/*.json', { eager: true, import: 'default' })

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/** Validate and normalise research items; bad rows are dropped with a console warning. */
export function normalise(raw: unknown[], source = 'data'): Item[] {
  const out: Item[] = []
  for (const r of raw as Partial<Item>[]) {
    if (!r || typeof r.id !== 'string' || typeof r.title !== 'string' || !CITIES.includes(r.city as City)) {
      console.warn(`[data] skipped invalid item in ${source}`, r)
      continue
    }
    const lat = num(r.lat), lon = num(r.lon)
    out.push({
      ...r,
      kind: r.kind === 'event' ? 'event' : 'place',
      lat: lat !== null && lon !== null ? lat : null,
      lon: lat !== null && lon !== null ? lon : null,
      tags: Array.isArray(r.tags) ? r.tags : [],
      dates: Array.isArray(r.dates) ? r.dates.filter((d) => d && /^\d{4}-\d\d-\d\d$/.test(d.date)) : [],
      summary: r.summary ?? '',
      confidence: r.confidence ?? 'unverified',
    } as Item)
  }
  return out
}

const key = (i: Item) => `${i.city}:${i.title.normalize('NFD').toLowerCase().replace(/[^a-z0-9]+/g, '')}`

function loadItems(): Item[] {
  const seen = new Map<string, Item>()
  for (const [path, rows] of Object.entries(files)) {
    for (const item of normalise(Array.isArray(rows) ? rows : [], path)) {
      // Two agents may list the same venue; keep the one with more detail.
      const k = seen.has(item.id) ? item.id : key(item)
      const prev = seen.get(item.id) ?? seen.get(k)
      if (!prev || JSON.stringify(item).length > JSON.stringify(prev).length) {
        if (prev) { seen.delete(prev.id); seen.delete(key(prev)) }
        seen.set(item.id, item); seen.set(key(item), item)
      }
    }
  }
  return [...new Set(seen.values())]
}

// Optional: each idea's Google Maps page, by id.
const PLACES: Record<string, Item['gmaps']> = Object.values(import.meta.glob<Record<string, Item['gmaps']>>('@trip/gmaps.json', { eager: true, import: 'default' }))[0] ?? {}

// The airport lounges, the hotel's stops and the trains of a locked day come from plan.json, not research.
// Each gets its Google Maps page from gmaps.json where it has been looked up.
export const ITEMS: Item[] = [...loadItems(), ...LOUNGE_ITEMS, ...HOTEL_ITEMS, ...RIDE_ITEMS].map((it) => (PLACES[it.id] ? { ...it, gmaps: PLACES[it.id] } : it))
