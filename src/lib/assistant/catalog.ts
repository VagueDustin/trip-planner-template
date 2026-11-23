import { CITIES, MAIN_CITY, TRIP_YEAR, displayName } from '../../data/trip'
import type { City, Item } from '../../data/types'

// The idea catalog the client sends with every request: one line per idea, so the model knows every
// id it can cite as [[id]] without a tool call. The server caches it in the system prompt, so the order
// must be deterministic (any change re-writes the cache).

export const CATALOG_MAX_BYTES = 150_000
export const CATALOG_HEAD = `id | title | city | area | tags | dates (${TRIP_YEAR}, MM-DD) | price | hours | booking | notes`

// The main city last: the catalog is capped, so a cut only shortens the city with the most ideas.
const CITY_ORDER: City[] = [...CITIES.filter((c) => c !== MAIN_CITY), MAIN_CITY]
const field = (s: string | null | undefined, max: number) => {
  const v = (s ?? '').replace(/[|\r\n]+/g, ' ').replace(/\s{2,}/g, ' ').trim()
  return v.length > max ? v.slice(0, max - 1).trimEnd() + '…' : v
}
const md = (date: string) => date.slice(5)

/** "11-01>11-03 10:00-18:00, 11-06 19:30": every listed date, compact. */
export function compactDates(it: Item) {
  return it.dates.map((d) => md(d.date) + (d.end_date ? '>' + md(d.end_date) : '') +
    (d.start ? ' ' + d.start + (d.end ? '-' + d.end : '') : '')).join(', ')
}

export function catalogLine(it: Item) {
  const notes = [it.custom && (it.by ? `custom plan added by ${displayName(it.by)}` : 'custom plan'), it.advice && 'tip, not a place'].filter(Boolean).join(', ')
  return [it.id, field(it.title, 80), it.city, field(it.area, 40), it.tags.join(','), field(compactDates(it), 120),
    field(it.price, 40), field(it.hours, 60), it.booking ?? '', notes].join(' | ')
}

const order = (a: Item, b: Item) => Number(!!a.custom) - Number(!!b.custom) ||
  CITY_ORDER.indexOf(a.city) - CITY_ORDER.indexOf(b.city) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/** Research ideas by city then id, your own plans last; cut at CATALOG_MAX_BYTES with a note. */
export function buildCatalog(items: Item[], maxBytes = CATALOG_MAX_BYTES) {
  const enc = new TextEncoder()
  const sorted = [...items].sort(order)
  const lines = [CATALOG_HEAD]
  let bytes = enc.encode(CATALOG_HEAD).length + 1
  for (let i = 0; i < sorted.length; i++) {
    const line = catalogLine(sorted[i])
    const n = enc.encode(line).length + 1
    if (bytes + n > maxBytes - 80) { lines.push(`(${sorted.length - i} more ideas not listed; find them with search_ideas)`); break }
    lines.push(line); bytes += n
  }
  return lines.join('\n')
}

let last: { items: Item[]; text: string } | null = null
/** buildCatalog, rebuilt only when the item list changes (ctx.items keeps its identity until then). */
export function catalogFor(items: Item[]) {
  if (last?.items !== items) last = { items, text: buildCatalog(items) }
  return last.text
}
