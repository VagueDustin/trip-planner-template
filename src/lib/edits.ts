// Plan edits as pure functions, so the browser (overrides.ts, custom.ts) and the server (group adds,
// friends' own plans) change and check a plan the same way. Nothing here touches storage.
import { CITY, DAYS, type TripDay } from '../data/trip'
import type { City, Item } from '../data/types'
import type { Overrides, Pace, Slot } from './plan'

const keep = <T>(r: Record<string, T> | undefined, ok: (k: string, v: T) => boolean) =>
  Object.fromEntries(Object.entries(r ?? {}).filter(([k, v]) => ok(k, v)))

/** Swap: the slot takes the next best idea; repeated taps cycle back round to the first. */
export function withSwap(o: Overrides, date: string, slot: Slot, from = o): Overrides {
  const k = `${date}|${slot}`
  return { ...o, swap: { ...o.swap, [k]: (from.swap?.[k] ?? 0) + 1 } }
}

/** Skip on a day: drop the idea from it, along with its pin if it was pinned there. */
export const withSkip = (o: Overrides, date: string, id: string): Overrides => ({
  ...o, pin: keep(o.pin, (k, p) => k !== id || p.date !== date),
  skip: { ...o.skip, [date]: [...new Set([...(o.skip?.[date] ?? []), id])] },
})

/**
 * Skip a stop whose time has come (it's on now, or over): it comes off the day, and the day keeps
 * the rest as planned instead of filling time that's gone. Its pin stays, so it's planned as before.
 */
export const withPassed = (o: Overrides, date: string, id: string): Overrides => ({
  ...o, passed: { ...o.passed, [date]: [...new Set([...(o.passed?.[date] ?? []), id])] },
})

/** Plan for: put the idea on one day and slot (moving it from any other), un-skipping it there. */
export const withPin = (o: Overrides, id: string, date: string, slot: Slot, by?: string): Overrides => ({
  ...o, pin: { ...o.pin, [id]: { date, slot, ...(by ? { by } : {}) } },
  skip: { ...o.skip, [date]: (o.skip?.[date] ?? []).filter((x) => x !== id) },
  ...(o.passed?.[date] ? { passed: { ...o.passed, [date]: o.passed[date].filter((x) => x !== id) } } : {}),
})

export const withoutPin = (o: Overrides, id: string): Overrides => ({ ...o, pin: keep(o.pin, (k) => k !== id) })

export const withPace = (o: Overrides, date: string, pace: Pace): Overrides => ({ ...o, pace: { ...o.pace, [date]: pace } })

/** Undo every swap, skip and pin on one day. */
export const withoutDay = (o: Overrides, date: string): Overrides => ({
  ...o, swap: keep(o.swap, (k) => !k.startsWith(date + '|')), skip: keep(o.skip, (k) => k !== date),
  passed: keep(o.passed, (k) => k !== date), pin: keep(o.pin, (_, p) => p.date !== date),
})

/** Did these edits swap, skip or pin anything on this day? (Pace has its own control.) */
export const editedOn = (o: Overrides, date: string) =>
  Object.keys(o.swap ?? {}).some((k) => k.startsWith(date + '|')) || !!o.skip?.[date]?.length || !!o.passed?.[date]?.length ||
  Object.values(o.pin ?? {}).some((p) => p.date === date)

/**
 * How many things someone's own edits change on a day: swapped slots, skips, pins and a pace that
 * differ from the group's. Friends' edits reach every app unchecked by the server, so a malformed
 * value counts as nothing here instead of throwing on everyone's day view.
 */
export function changesOn(mine: Overrides | undefined | null, date: string, group: Overrides = {}): number {
  if (!mine || typeof mine !== 'object') return 0
  const swaps = Object.keys(mine.swap ?? {}).filter((k) => k.startsWith(date + '|')).length
  // A pin the group plan has too, on the same day and slot, changes nothing.
  const pins = Object.entries(mine.pin ?? {}).filter(([id, p]) => !!p && typeof p === 'object' && p.date === date &&
    !(group.pin?.[id]?.date === date && group.pin[id].slot === p.slot)).length
  const count = (ids: unknown) => (Array.isArray(ids) ? ids.length : 0)
  const pace = mine.pace?.[date] && mine.pace[date] !== (group.pace?.[date] ?? 'normal') ? 1 : 0
  return swaps + count(mine.skip?.[date]) + count(mine.passed?.[date]) + pins + pace
}

/**
 * Someone's own plan: the group plan with their edits on top. Their pins, swaps and pace win; skips
 * add up, except that an idea they pinned on a day isn't skipped there (unless they skipped it once
 * its time had come: that pin is kept on purpose).
 */
export function layer(group: Overrides, mine?: Overrides | null): Overrides {
  if (!mine) return group
  const pin = { ...group.pin, ...mine.pin }
  const both = (part: 'skip' | 'passed') => {
    const out: Record<string, string[]> = {}
    for (const d of new Set([...Object.keys(group[part] ?? {}), ...Object.keys(mine[part] ?? {})])) {
      const ids = [...new Set([...(group[part]?.[d] ?? []), ...(mine[part]?.[d] ?? [])])]
        .filter((id) => mine.pin?.[id]?.date !== d || (part === 'passed' && mine.passed?.[d]?.includes(id)))
      if (ids.length) out[d] = ids
    }
    return out
  }
  return { swap: { ...group.swap, ...mine.swap }, skip: both('skip'), passed: both('passed'), pin, pace: { ...group.pace, ...mine.pace } }
}

// ---- Undo by key: take back only what one change touched, so edits that synced in since stay.

type OvPart = 'pin' | 'skip' | 'passed' | 'pace' | 'swap'
const PARTS: OvPart[] = ['pin', 'skip', 'passed', 'pace', 'swap']
/** One override key a change touched: its value before and after (null: absent). */
interface Touch { was: unknown; now: unknown }
export type Touched = Partial<Record<OvPart, Record<string, Touch>>>

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/** Every override key that differs between two copies. */
export function diffOverrides(before: Overrides, after: Overrides): Touched {
  const out: Touched = {}
  for (const part of PARTS) {
    const a = (before[part] ?? {}) as Record<string, unknown>, b = (after[part] ?? {}) as Record<string, unknown>
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)]))
      if (!same(a[k], b[k])) (out[part] ??= {})[k] = { was: a[k] ?? null, now: b[k] ?? null }
  }
  return out
}

/** Take one change back from the current value: skip lists element by element, anything else only if untouched since. */
function undoValue(cur: unknown, t: Touch): unknown {
  if (Array.isArray(t.was) || Array.isArray(t.now)) {
    const was = (t.was ?? []) as unknown[], now = (t.now ?? []) as unknown[]
    const keep = ((cur ?? []) as unknown[]).filter((x) => was.includes(x) || !now.includes(x))
    const out = [...keep, ...was.filter((x) => !now.includes(x) && !keep.includes(x))]
    return out.length || cur ? out : null
  }
  return same(cur, t.now) ? t.was : cur
}

/** Undo the touched keys, leaving edits made since then alone. */
export function restoreOverrides(o: Overrides, keys: Touched): Overrides {
  const next: Record<string, unknown> = { ...o }
  for (const part of PARTS) {
    if (!keys[part]) continue
    const rec: Record<string, unknown> = { ...((o[part] ?? {}) as Record<string, unknown>) }
    for (const [k, t] of Object.entries(keys[part]!)) {
      const v = undoValue(rec[k], t)
      if (v === null || v === undefined) delete rec[k]; else rec[k] = v
    }
    next[part] = rec
  }
  return next as Overrides
}

// ---- Custom plans ("Dinner with Kenji, Nov 4 19:00"): an Item with custom: true, pinned to its day.

export const CUSTOM_PREFIX = 'custom-'
const TIME = /^([01]\d|2[0-7]):[0-5]\d$/ // the planner allows times past midnight, up to 27:59

export interface CustomInput {
  title: string
  date: string // YYYY-MM-DD, a trip day
  start?: string | null // HH:MM local
  end?: string | null
  slot?: Slot // when there is no start time
  city?: City // defaults to where you are that day
  area?: string | null
  lat?: number | null
  lon?: number | null
  url?: string | null
  note?: string | null
  tags?: string[]
}

/** Morning before noon, afternoon before 17:00, evening before 21:00, then night. */
export const slotFor = (start?: string | null): Slot => {
  if (!start) return 'afternoon'
  const h = Number(start.slice(0, 2))
  return h < 12 ? 'morning' : h < 17 ? 'afternoon' : h < 21 ? 'evening' : 'night'
}

const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3))
export const newCustomId = () => `${CUSTOM_PREFIX}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`

/** Check and turn the input into an item; throws an Error with a readable message when it can't. */
export function buildCustom(input: CustomInput, id = newCustomId(), days: TripDay[] = DAYS, by?: string): Item {
  const title = typeof input.title === 'string' ? input.title.trim() : ''
  if (!title) throw new Error('A plan needs a title.')
  const day = days.find((d) => d.date === input.date)
  if (!day) throw new Error(`${input.date} is not a trip day (${days[0]?.date ?? '?'} to ${days.at(-1)?.date ?? '?'}).`)
  if (input.city != null && !Object.hasOwn(CITY, input.city)) throw new Error('city must be honolulu, tokyo or seoul.')
  const start = input.start || null, end = input.end || null
  for (const t of [start, end]) if (t !== null && (typeof t !== 'string' || !TIME.test(t))) throw new Error(`"${t}" is not a time like 19:30.`)
  if (start && end && minutes(end) <= minutes(start)) throw new Error('The end time must be after the start time.')
  const hasPos = typeof input.lat === 'number' && typeof input.lon === 'number' && Number.isFinite(input.lat) && Number.isFinite(input.lon)
  const tags = (Array.isArray(input.tags) ? input.tags : []).filter((t) => typeof t === 'string').map((t) => t.trim().slice(0, 30)).filter(Boolean).slice(0, 4)
  const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null)
  return {
    id, kind: 'event', title: title.slice(0, 120), title_local: null, city: input.city ?? day.city,
    area: text(input.area, 80), lat: hasPos ? input.lat! : null, lon: hasPos ? input.lon! : null,
    tags: tags.length ? tags : ['culture'], summary: text(input.note, 500) ?? 'Added to the plan.', tips: null, price: null,
    url: /^https?:\/\//i.test(text(input.url, 500) ?? '') ? text(input.url, 500) : null, booking_url: null, hours: null,
    duration_min: start && end ? minutes(end) - minutes(start) : 90, best_time: null, booking: null,
    dates: [{ date: input.date, start, end }], only_dates: true, sources: [], confidence: 'verified',
    checked: input.date, custom: true, ...(by ? { by } : {}),
  }
}

/** What a deleted plan leaves in the synced list, so a sync from an older copy can't bring it back (server.mjs mergeJournal). */
export interface Tombstone { id: string; deleted: true; at: string }
export const isTombstone = (r: unknown): r is Tombstone =>
  !!r && typeof r === 'object' && (r as Tombstone).deleted === true && typeof (r as Tombstone).id === 'string'

/**
 * A custom plan as stored by someone else's app (a friend's own plan reaches everyone's): rebuilt
 * with buildCustom's rules, so only the fields and shapes the planner and the sheet expect get
 * through. A deletion marker stays one; null when the row can't be a plan.
 */
export function cleanCustom(r: unknown): Item | Tombstone | null {
  const c = (r ?? {}) as Partial<Item> & { at?: unknown }
  if (typeof c.id !== 'string' || !/^custom-[a-z0-9-]{1,40}$/.test(c.id)) return null
  if (isTombstone(r)) return { id: c.id, deleted: true, at: typeof c.at === 'string' ? c.at.slice(0, 30) : '' }
  const d = Array.isArray(c.dates) && c.dates.length === 1 ? c.dates[0] : undefined
  if (!d || typeof d.date !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(d.date) || !Object.hasOwn(CITY, String(c.city))) return null
  // A real calendar date (not 2027-13-45 or 2027-02-30): buildCustom only sees the made-up day below.
  const t = Date.parse(d.date + 'T00:00:00Z')
  if (isNaN(t) || new Date(t).toISOString().slice(0, 10) !== d.date) return null
  try {
    return buildCustom({ title: c.title!, date: d.date, start: d.start, end: d.end, city: c.city, area: c.area, lat: c.lat, lon: c.lon, url: c.url, note: c.summary, tags: c.tags },
      c.id, [{ date: d.date, city: c.city!, free: ['08:00', '26:00'] }], typeof c.by === 'string' ? c.by.slice(0, 32) : undefined)
  } catch { return null }
}
