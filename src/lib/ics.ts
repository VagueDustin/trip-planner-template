// iCalendar (RFC 5545) export for dated ideas and flights. Timed events are written in UTC from
// each city's fixed offset, so the phone shows them right in whatever zone it's in.
import { CITY, FLIGHTS, isPlaceholder, type Flight } from '../data/trip'
import type { Item } from '../data/types'
import { addDays, instant, toMin } from './time'

export interface CalEvent {
  uid: string
  title: string
  start: Date | string // Date = timed; 'YYYY-MM-DD' = all-day
  end: Date | string // all-day end is exclusive (the day after the last day)
  location?: string
  description?: string
  url?: string
  geo?: [number, number]
  alarmMin?: number // minutes before a timed start; all-day events alert at 09:00 that day
}

/** TEXT escaping (3.3.11): backslash, semicolon, comma and newlines. */
export const esc = (s: string) => s.replace(/[\\;,]/g, (c) => '\\' + c).replace(/\r?\n/g, '\\n')

const utf8Len = (ch: string) => { const c = ch.codePointAt(0)!; return c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4 }

/** Fold to 75 octets per line (3.1) without splitting a UTF-8 character. */
export function fold(line: string) {
  const out: string[] = []
  let cur = '', n = 0
  for (const ch of line) {
    if (n + utf8Len(ch) > 75) { out.push(cur); cur = ' '; n = 1 }
    cur += ch; n += utf8Len(ch)
  }
  out.push(cur)
  return out.join('\r\n')
}

const utc = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
const day = (s: string) => s.replace(/-/g, '')

/** One event per date entry. A multi-day run or an untimed day becomes an all-day event. */
export function itemEvents(it: Item): CalEvent[] {
  const base = {
    title: it.title,
    location: [it.title_local, it.area, CITY[it.city].name].filter(Boolean).join(', '),
    url: it.booking_url || it.url || undefined,
    geo: it.lat !== null && it.lon !== null ? [it.lat, it.lon] as [number, number] : undefined,
  }
  return it.dates.map((d) => {
    const hours = d.start ? `${d.end_date ? 'Daily ' : ''}${d.start}${d.end ? `-${d.end}` : ''}` : null
    const when = d.date + (d.start && !d.end_date ? 'T' + d.start.replace(':', '') : '') // two shows can share a day
    const ev = { ...base, uid: `${it.id}-${when}@trip-planner`,
      description: [hours, d.note, it.summary, it.price && `Price: ${it.price}`, it.tips, it.url].filter(Boolean).join('\n\n') }
    if (d.end_date || !d.start) return { ...ev, start: d.date, end: addDays(d.end_date ?? d.date, 1) }
    const s = toMin(d.start)
    let e = d.end ? toMin(d.end) : s + (it.duration_min ?? 60)
    if (e <= s) e += 1440 // runs past midnight
    const start = instant(d.date, d.start, it.city)
    return { ...ev, start, end: new Date(start.getTime() + (e - s) * 60000) }
  })
}

export const flightEvent = (f: Flight): CalEvent => ({
  uid: `${f.id}-${f.depart.slice(0, 10)}@trip-planner`,
  title: `${f.code} ${f.from} to ${f.to}`,
  start: new Date(f.depart),
  end: new Date(f.arrive),
  location: `${f.from} airport`,
  description: [f.airline, f.confirmation && `Confirmation ${f.confirmation}`, f.note].filter(Boolean).join('\n'),
  alarmMin: 180, // time to get to the airport
})

/** Every flight (not a placeholder: its times are made up) plus each starred idea that has dates. */
export const tripEvents = (items: Item[], starred: Set<string>) =>
  [...FLIGHTS.filter((f) => !isPlaceholder(f)).map(flightEvent), ...items.filter((i) => starred.has(i.id) && i.dates.length).flatMap(itemEvents)]

export function toIcs(events: CalEvent[], stamp = new Date()): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//OWNER//Trip planner//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH']
  for (const e of events) {
    const allDay = typeof e.start === 'string'
    const at = (v: Date | string) => typeof v === 'string' ? `;VALUE=DATE:${day(v)}` : `:${utc(v)}`
    lines.push('BEGIN:VEVENT', `UID:${e.uid}`, `DTSTAMP:${utc(stamp)}`, `DTSTART${at(e.start)}`, `DTEND${at(e.end)}`, `SUMMARY:${esc(e.title)}`)
    if (e.location) lines.push(`LOCATION:${esc(e.location)}`)
    if (e.geo) lines.push(`GEO:${e.geo[0]};${e.geo[1]}`)
    if (e.description) lines.push(`DESCRIPTION:${esc(e.description)}`)
    if (e.url) lines.push(`URL:${e.url}`)
    lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(e.title)}`,
      allDay ? 'TRIGGER:PT9H' : `TRIGGER:-PT${e.alarmMin ?? 60}M`, 'END:VALARM', 'END:VEVENT')
  }
  lines.push('END:VCALENDAR')
  return lines.map(fold).join('\r\n') + '\r\n'
}
