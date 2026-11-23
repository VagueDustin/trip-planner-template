import type { Item } from '../data/types'
import { distanceM } from './geo'
import { coversDate } from './hours'
import { fitsSlot, isDayTrip, pinPlace, type DayPlan, type Entry, type Slot } from './plan'

/** Something you could do instead of a stop: how far it is from that stop (null when either has no position) and whether it's on only around today. */
export interface SwapOption { item: Item; m: number | null; today: boolean }

/** The slot a stop stands in: its own, else (an event at a set time) the part of the day it starts in. */
export function slotOf(e: Pick<Entry, 'slot' | 'start'>): Slot {
  if (e.slot) return e.slot
  return e.start < 11 * 60 + 30 ? 'morning' : e.start < 17 * 60 ? 'afternoon' : e.start < 21 * 60 ? 'evening' : 'night'
}

const NEAR_M = 2000 // about a 25-minute walk, or a stop or two on the train
const MAX = 15

/**
 * What a stop could be swapped for: ideas from the day's "more" list (open that day, not planned)
 * that fill the same kind of slot (a restaurant for a meal, a snack for the snack) and that the
 * planner would really put in that slot within 2 hours of the stop (open then, clear of locked stops
 * and pins). `pinnedElsewhere`: ideas you already put on another day, which a swap would move. Three
 * lists: nearby (within 2 km, or the same area when there are no coordinates), nearest first; on
 * today (dated runs and events), best first; and best fits overall.
 */
export function swapOptions(plan: DayPlan, e: Entry, pinnedElsewhere: (id: string) => boolean = () => false): { near: SwapOption[]; today: SwapOption[]; best: SwapOption[] } {
  const cur = e.item!, date = plan.day.date, slot = slotOf(e)
  const area = (it: Item) => it.area?.split(/[\s(,/]/)[0].toLowerCase() || null
  const fitsTime = (it: Item) => { const at = pinPlace(plan, it, slot, cur.id); return !!at && Math.abs(at.start - e.start) <= 120 }
  const all = plan.more
    .filter((it) => it.id !== cur.id && !it.advice && fitsSlot(it, slot) && isDayTrip(it) === isDayTrip(cur) && !pinnedElsewhere(it.id) && fitsTime(it))
    .map((item): SwapOption => ({ item, today: coversDate(item, date),
      m: cur.lat === null || cur.lon === null || item.lat === null || item.lon === null ? null : distanceM(cur.lat, cur.lon, item.lat, item.lon) }))
  const near = all.filter((o) => (o.m !== null ? o.m <= NEAR_M : area(o.item) !== null && area(o.item) === area(cur)))
    .sort((a, b) => (a.m ?? NEAR_M) - (b.m ?? NEAR_M))
  // `more` is already best first (events today, then score).
  return { near: near.slice(0, MAX), today: all.filter((o) => o.today).slice(0, MAX), best: all.slice(0, MAX) }
}
