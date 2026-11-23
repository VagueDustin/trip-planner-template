import { useEffect, useState } from 'preact/hooks'
import { DAYS } from '../data/trip'
import type { Item } from '../data/types'
import { persist, STATE_EVENT } from './sync'

/** What you've noted about one booking. Viewers get `booked` only; notes stay with the owner. */
export interface Mark { booked?: boolean; note?: string }
export type Marks = Record<string, Mark>

export interface Booking { item: Item; first: string; last: string; rule: string; booked: boolean; note: string }

const KEY = 'bookings'

export function readMarks(): Marks {
  try {
    const m = JSON.parse(localStorage.getItem(KEY) ?? '{}')
    return m && typeof m === 'object' && !Array.isArray(m) ? m : {}
  } catch { return {} }
}

const writeMarks = (m: Marks) => persist(KEY, m)

/**
 * First and last trip date you could go: an event's (or dates-only place's) dated days inside
 * your stay in that city, otherwise the whole stay.
 */
export function tripWindow(item: Item): [string, string] {
  const stay = DAYS.filter((d) => d.city === item.city).map((d) => d.date)
  const from = stay[0], to = stay[stay.length - 1]
  if (item.kind === 'place' && !item.only_dates) return [from, to]
  let first = '', last = ''
  for (const d of item.dates) {
    const a = d.date < from ? from : d.date
    const end = d.end_date ?? d.date
    const b = end > to ? to : end
    if (a > b) continue
    if (!first || a < first) first = a
    if (b > last) last = b
  }
  return first ? [first, last] : [from, to]
}

const RULE = /book|reserv|ticket|releas|on sale|sells? out|sold out|slot|advance|online|rsvp|prepa|deadline/i

/** Up to two sentences of an item's tips that say how and when to book; '' when none do. */
export function bookingRule(tips?: string | null): string {
  // Split only at punctuation followed by a space, so "gostateparks.hawaii.gov" stays whole.
  return (tips ?? '').split(/(?<=[.!?])\s+/).filter((s) => RULE.test(s)).slice(0, 2).join(' ')
}

/**
 * Everything that needs or deserves a booking, still possible on or after `today` (YYYY-MM-DD,
 * '' before the trip): not booked first, then the soonest you could go, required before recommended.
 */
export function bookingList(items: Item[], marks: Marks, today = ''): Booking[] {
  return items
    .filter((i) => (i.booking === 'required' || i.booking === 'recommended') && !i.advice)
    .map((item) => {
      const [first, last] = tripWindow(item)
      return { item, first, last, rule: bookingRule(item.tips), booked: !!marks[item.id]?.booked, note: marks[item.id]?.note ?? '' }
    })
    .filter((b) => b.last >= today)
    .sort((a, b) => Number(a.booked) - Number(b.booked) || a.first.localeCompare(b.first) ||
      Number(a.item.booking !== 'required') - Number(b.item.booking !== 'required') || a.item.title.localeCompare(b.item.title))
}

export function useBookings() {
  const [marks, setMarks] = useState(readMarks)
  useEffect(() => {
    const on = () => setMarks(readMarks())
    addEventListener(STATE_EVENT, on)
    return () => removeEventListener(STATE_EVENT, on)
  }, [])
  const update = (id: string, patch: Mark) => setMarks((prev) => {
    const next = { ...prev, [id]: { ...prev[id], ...patch } }
    writeMarks(next)
    return next
  })
  return [marks, update] as const
}
