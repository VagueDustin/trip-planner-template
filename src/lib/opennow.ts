import type { City, Item } from '../data/types'
import { distanceM } from './geo'
import { assumedHours, availableOn, hoursOn, timesOn } from './hours'
import { baseScore, type Prefs } from './plan'
import { addDays, localParts, weekday } from './time'

/** 'yes' when the listed times say it's open, 'maybe' when it lists no readable times. */
export type Open = 'yes' | 'maybe' | 'no'

export const WALK_M_PER_MIN = 75
export const SURPRISE_WALK_MIN = 30

/** Is a visit of `len` minutes starting at minute `t` of `date` (t may pass 1440) inside its times? */
function at(item: Item, date: string, t: number, len: number): Open {
  if (!availableOn(item, date)) return 'no'
  const fits = (from: number, to: number) => t >= from && t + Math.max(len, 1) <= to
  const span = timesOn(item, date)
  if (span?.start != null) {
    if (fits(span.start, span.end ?? span.start + 240)) return 'yes'
    // An event runs only at its listed times; a place's dated times are extras on top of its hours.
    if (item.kind === 'event' || item.only_dates) return 'no'
  }
  // That weekday's ranges when the hours differ by day (availableOn already ruled out closed days);
  // with split hours, either one will do.
  const h = hoursOn(item.hours, weekday(date))
  if (h === 'closed') return 'no'
  if (h?.ranges.length) return h.ranges.some((r) => fits(r.open, r.open === 0 && r.close >= 1440 ? Infinity : r.close)) ? 'yes' : 'no'
  if (t >= 1440) return 'no' // no times: only today's date counts, not last night's
  const guess = assumedHours(item, date)
  return fits(guess.open, guess.close) ? 'maybe' : 'no'
}

/**
 * Open for the next `minutes` from `now`, by the item's own city clock. Small hours also count
 * against the previous date, so a bar open 18:00-05:00 is still open at 02:00 (and a bar closed
 * Mondays is shut at 00:30 on Tuesday).
 */
export function openState(item: Item, now: Date, minutes = 0): Open {
  const { date, minutes: m } = localParts(now, item.city)
  const today = at(item, date, m, minutes)
  return today === 'yes' || at(item, addDays(date, -1), m + 1440, minutes) === 'yes' ? 'yes' : today
}

export const openForAtLeast = (item: Item, now: Date, minutes: number) => openState(item, now, minutes) !== 'no'
export const isOpenNow = (item: Item, now: Date) => openForAtLeast(item, now, 0)

export interface Spot {
  item: Item
  open: 'yes' | 'maybe'
  walk: number | null // straight-line walking minutes, null without a location or coordinates
}

/** Ideas in a city open for at least the next `minutes`, nearest first (best match without a location). */
export function openNearby(items: Item[], city: City, now: Date, from: { lat: number; lon: number } | null | undefined,
  prefs: Prefs, minutes = 60): Spot[] {
  const out: Spot[] = []
  for (const item of items) {
    if (item.city !== city || item.advice) continue
    const open = openState(item, now, minutes)
    if (open === 'no') continue
    const walk = from && item.lat !== null && item.lon !== null ? distanceM(from.lat, from.lon, item.lat, item.lon) / WALK_M_PER_MIN : null
    out.push({ item, open, walk })
  }
  // Infinity - Infinity is NaN, so items without a distance fall back to best match.
  return out.sort((a, b) => (a.walk ?? Infinity) - (b.walk ?? Infinity) || baseScore(b.item, prefs) - baseScore(a.item, prefs))
}

/**
 * One random spot from those a short walk away (or the 5 nearest if none are), weighted by how
 * well it matches you. Unknown hours count half. `rand` is injectable for tests.
 */
export function pickSurprise(spots: Spot[], prefs: Prefs, rand = Math.random, skip?: string): Spot | null {
  const pool = spots.filter((s) => !prefs.done.has(s.item.id) && s.item.id !== skip)
  const located = pool.filter((s) => s.walk !== null)
  const near = located.filter((s) => s.walk! <= SURPRISE_WALK_MIN)
  const from = near.length ? near : located.length ? located.slice(0, 5) : pool
  const weights = from.map((s) => Math.max(baseScore(s.item, prefs), 0.5) * (s.open === 'yes' ? 1 : 0.5))
  let r = rand() * weights.reduce((a, b) => a + b, 0)
  for (let i = 0; i < from.length; i++) if ((r -= weights[i]) < 0) return from[i]
  return from[from.length - 1] ?? null
}
