import { CITY } from '../data/trip'
import type { Item } from '../data/types'
import { sunTimes, weekday } from './time'

export interface Range { open: number; close: number }

export interface Hours {
  open: number | null // minutes after midnight, of the first range
  close: number | null // may exceed 1440 for past-midnight closing
  ranges: Range[] // every range, earliest first: split hours ("11:00-15:00, 18:00-22:00") have two
  closed: number[] // weekdays, 0 = Sunday
}

const DAYNAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
const RANGE = /(\d{1,2})(?::(\d{2}))?\s*(?:am|pm)?\s*(?:-|\u2013|\u2014|~|to)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/i

const clean = (text: string) => text.toLowerCase().replace(/\([^)]*\)/g, '') // "(Wed if Tue is a holiday)" style exceptions

/** Ranges in time order, overlapping ones joined ("Main Deck 9:00-23:00; Top Deck 9:00-22:45" is one). */
function merge(ranges: Range[]): Range[] {
  const out: Range[] = []
  for (const r of [...ranges].sort((a, b) => a.open - b.open)) {
    const last = out.at(-1)
    if (last && r.open <= last.close) last.close = Math.max(last.close, r.close)
    else out.push({ open: r.open, close: r.close })
  }
  return out
}

const hours = (ranges: Range[], closed: number[]): Hours =>
  ({ open: ranges[0]?.open ?? null, close: ranges[0]?.close ?? null, ranges, closed })

/**
 * Best-effort read of free-text hours like "10:00-18:00, closed Tuesdays", "18:00-05:00" or split
 * lunch and dinner hours "11:00-15:00, 18:00-22:00". Every range counts here, whatever days it is for;
 * hoursOn picks one weekday's.
 */
export function parseHours(text: string | null | undefined): Hours | null {
  if (!text) return null
  const t = clean(text)
  const ranges = /24\s*(hours|hrs|h\b)|open 24/.test(t) ? [{ open: 0, close: 1440 }] : merge(scan(t))
  const closed: number[] = []
  const add = (i: number) => { if (!closed.includes(i)) closed.push(i) }
  for (const c of t.matchAll(/(\b(?:many|some|most|several|certain|individual)\b[^.;]{0,30})?closed\s+(?:on\s+)?([^.;(]+)/g)) {
    // "closed Sundays and some Thursdays": only the Sundays are every week.
    const clause = c[2].replace(/\b(?:some|certain|occasional)\s+\w+/g, '')
    // "many shops closed Wed" isn't the whole venue; "closed 1st/3rd Tue" isn't every Tuesday.
    if (c[1] || /\b(1st|2nd|3rd|4th|first|second|third|fourth|last|alternate)\b/.test(clause)) continue
    for (const r of clause.matchAll(/\b(sun|mon|tue|wed|thu|fri|sat)[a-z]*\s*(?:-|to|through)\s*(sun|mon|tue|wed|thu|fri|sat)/g)) {
      for (let i = DAYNAMES.indexOf(r[1]); ; i = (i + 1) % 7) { add(i); if (i === DAYNAMES.indexOf(r[2])) break }
    }
    DAYNAMES.forEach((d, i) => { if (new RegExp(`\\b${d}`).test(clause)) add(i) })
  }
  closed.sort()
  return ranges.length === 0 && closed.length === 0 ? null : hours(ranges, closed)
}

// Whole day words only, so "month" or "Satellite" never read as Mon or Sat.
const DAYWORD = '(sun(?:day)?|mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:rs|rsday)?|fri(?:day)?|sat(?:urday)?)s?'
const DAYSPEC = new RegExp(`\\b${DAYWORD}\\b(?:\\s*(?:-|\\u2013|to|through)\\s*\\b${DAYWORD}\\b)?|\\b(weekends?|weekdays?|daily|every day)\\b`, 'g')

/** Weekdays named in a bit of text: "Wed-Thu", "Fri & Sat", "weekends", "daily". */
function daysIn(s: string): Set<number> {
  const out = new Set<number>()
  for (const m of s.matchAll(DAYSPEC)) {
    if (m[3]) {
      const w = m[3]
      ;(w.startsWith('weekend') ? [0, 6] : w.startsWith('weekday') ? [1, 2, 3, 4, 5] : [0, 1, 2, 3, 4, 5, 6]).forEach((d) => out.add(d))
      continue
    }
    const a = DAYNAMES.indexOf(m[1].slice(0, 3))
    const b = m[2] ? DAYNAMES.indexOf(m[2].slice(0, 3)) : a
    for (let i = a; ; i = (i + 1) % 7) { out.add(i); if (i === b) break }
  }
  return out
}

/**
 * Every time range in cleaned-up hours text, with the weekdays it is for (none: every open day).
 * Days go with a range when written before it ("Wed-Thu 19:00-21:00, Fri-Sat 20:00-22:00") or after
 * it ("10:00-22:00 weekdays, 9:00-22:00 weekends"); a second range straight after a day-led one is
 * for the same days ("Mon-Fri 11:30-14:30, 17:30-22:00; Sat 11:00-22:00").
 */
function scan(t: string): (Range & { days: Set<number>; lead: boolean })[] {
  const ranges: (Range & { days: Set<number>; lead: boolean })[] = []
  const found = [...t.matchAll(new RegExp(RANGE.source, 'gi'))]
  let last = 0
  found.forEach((m, i) => {
    const prefix = t.slice(last, m.index)
    last = m.index! + m[0].length
    if (m[2] === undefined && m[4] === undefined) return // needs minutes: "10-18" could be anything
    if (/closed\s*(?:from\s*)?$/.test(prefix)) return // a break ("closed 15:30-16:30") is not opening hours
    // "Closed Mondays. 10:00-17:00": the closed days before a range are not its days.
    let days = daysIn(prefix.replace(/closed[^.;]*/g, '')), lead = days.size > 0
    if (!lead) {
      // Day words right after the range, up to the next comma, belong to it; they are not the next
      // range's. "Except Mondays" or "closed Mondays" there names days it is not open.
      const after = t.slice(last, found[i + 1]?.index).match(/^[^,;.]*/)![0]
      if (!/closed|except|\bnot\b/.test(after)) { days = daysIn(after); last += after.length }
      const prev = ranges.at(-1)
      // Unless words after it say it is for other days ("Fri-Sat 18:00-05:00, 18:00-02:00 other days").
      if (!days.size && prev?.lead && /^\s*(,|&|and)?\s*$/.test(prefix) && !/\b(other|otherwise|rest|else)\b/.test(after)) { days = prev.days; lead = true }
    }
    const open = +m[1] * 60 + +(m[2] ?? 0)
    let close = +m[3] * 60 + +(m[4] ?? 0)
    if (m[5] === 'pm' && +m[3] < 12) close += 720
    if (close <= open) close += 1440
    ranges.push({ days, lead, open, close })
  })
  return ranges
}

/**
 * Hours for one weekday: when the text ties ranges to days, that day's ranges (both, for split
 * hours). A day is 'closed' only when every range is tied to days and the text never names it
 * ("10:30-22:00 Sun-Thu, later Fri-Sat" keeps Friday open). Otherwise it is parseHours.
 * Null when nothing is readable.
 */
export function hoursOn(text: string | null | undefined, wd: number): Hours | 'closed' | null {
  const base = parseHours(text)
  if (!text) return base
  const t = clean(text)
  const ranges = scan(t)
  if (!ranges.some((r) => r.days.size)) return base
  const hit = ranges.filter((r) => r.days.has(wd))
  const day = hit.length ? hit : ranges.filter((r) => !r.days.size)
  if (day.length) return hours(merge(day), base?.closed ?? [])
  return daysIn(t.replace(/closed[^.;]*/g, '')).has(wd) ? base : 'closed'
}

// "Daylight" or "sunrise to sunset" can't be read as times, but it does rule out 2 am.
const DAYLIGHT = /daylight|daytime|sunrise|sunset|before dark/i

/**
 * The hours to assume when the text gives none: daylight for "sunrise to sunset" places, else
 * ordinary waking hours, and until midnight for nightlife and themed bars.
 */
export function assumedHours(item: Item, date: string): { open: number; close: number } {
  if (item.hours && DAYLIGHT.test(item.hours)) {
    const c = CITY[item.city]
    const sun = sunTimes(date, c.lat, c.lon, c.offsetMin)
    return { open: sun.sunrise, close: sun.sunset }
  }
  const late = item.tags.includes('nightlife') || item.tags.includes('themed-bar')
  return late ? { open: 17 * 60, close: 1440 } : { open: 8 * 60, close: 22 * 60 }
}

/** Does a dated entry cover this date? */
export const coversDate = (item: Item, date: string) =>
  item.dates.some((d) => d.date === date || (d.end_date !== undefined && d.date <= date && date <= d.end_date))

/**
 * Can you do this item on this date at all? Events (and places marked only_dates) run only on
 * their dates; a place's dates are just highlights. closed_dates always apply; closed weekdays
 * apply too, except to an event's own listed date (a Wednesday session of a "Mon 19:30" meetup).
 */
export function availableOn(item: Item, date: string): boolean {
  if (item.closed_dates?.includes(date)) return false
  const dated = item.kind === 'event' || !!item.only_dates
  if (dated && item.dates.some((d) => d.date === date && !d.end_date)) return true
  const h = hoursOn(item.hours, weekday(date))
  if (h === 'closed' || h?.closed.includes(weekday(date))) return false
  return dated ? coversDate(item, date) : true
}

/** Start/end minutes for a dated item on a date, if it lists times. */
export function timesOn(item: Item, date: string): { start: number | null; end: number | null; note?: string } | null {
  const e = item.dates.find((d) => d.date === date) ??
    item.dates.find((d) => d.end_date !== undefined && d.date <= date && date <= d.end_date)
  if (!e) return null
  // Data has both "09:00" and "9:00"; anything unreadable counts as no time rather than NaN.
  const m = (s: string | null) => {
    const r = s?.match(/^(\d{1,2}):(\d{2})/)
    return r ? +r[1] * 60 + +r[2] : null
  }
  let end = m(e.end)
  const start = m(e.start)
  if (start !== null && end !== null && end <= start) end += 1440
  return { start, end, note: e.note }
}
