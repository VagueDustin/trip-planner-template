import { AIRPORT_CITY, AIRPORT_TZ, CITY, COUNTRY, DAYS, FLIGHTS, type TripDay } from '../data/trip'
import type { City } from '../data/types'

/** Wall-clock date and minutes-since-midnight in a city for an instant. */
export function localParts(at: Date, city: City) {
  const shifted = new Date(at.getTime() + CITY[city].offsetMin * 60000)
  return { date: shifted.toISOString().slice(0, 10), minutes: shifted.getUTCHours() * 60 + shifted.getUTCMinutes() }
}

/** The instant for a local date + HH:MM (HH may be >= 24 for after-midnight) in a city. */
export function instant(date: string, hhmm: string, city: City): Date {
  return new Date(Date.parse(date + 'T00:00:00Z') + (toMin(hhmm) - CITY[city].offsetMin) * 60000)
}

export const toMin = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + (m || 0)
}

/** 12-hour clock for minutes after midnight (wrapping past 24:00): "7 PM", "7:30 PM", "12 AM". */
export const fmt12 = (min: number) => {
  const m = ((Math.round(min) % 1440) + 1440) % 1440, h = Math.floor(m / 60), mm = m % 60
  return `${h % 12 || 12}${mm ? `:${String(mm).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`
}

/** fmt12 for an "HH:MM" string. */
export const clock12 = (hhmm: string) => fmt12(toMin(hhmm))

/** A time as the app shows it: the 12-hour clock ("7 PM", "7:30 PM"), wrapping past midnight. */
export const fmtMin = fmt12

/** "HH:MM" for minutes after midnight (wrapping past 24:00): stored values and `<input type="time">`. */
export const hhmm = (min: number) => {
  const h = Math.floor(min / 60) % 24
  return `${String(h).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`
}

/** The 12-hour clock for an instant in a time zone (the device's own when none is given). */
export function clockAt(at: Date | number | string, timeZone?: string) {
  const [h, m] = new Date(at).toLocaleTimeString('en-GB', { timeZone, hour: '2-digit', minute: '2-digit' }).split(':').map(Number)
  return fmt12(h * 60 + m)
}

// A clock time in data text, up to 27:59 for after midnight; not part of a longer number
// ("12:30:00", "1:50,000") and not one already marked AM or PM.
const CLOCK = /(?<!\d:?)([01]?\d|2[0-7]):([0-5]\d)(?!\d|[:.,]\d|\s?[ap]\.?m\b)/gi

/** Clock times inside data text (hours, notes, tips) shown 12-hour: "11:00-15:00" is "11 AM-3 PM". */
export const to12h = (text: string) => text.replace(CLOCK, (_, h: string, m: string) => fmt12(+h * 60 + +m))

export const addDays = (date: string, n: number) =>
  new Date(Date.parse(date + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10)

export const weekday =(date: string) => new Date(date + 'T00:00:00Z').getUTCDay()

export function fmtDate(date: string, style: 'short' | 'long' = 'short') {
  return new Date(date + 'T12:00:00Z').toLocaleDateString('en-US', {
    timeZone: 'UTC', weekday: style === 'long' ? 'long' : 'short', month: 'short', day: 'numeric',
  })
}

/**
 * Which trip day "now" belongs to. The city comes from your flights (wherever the last flight
 * that has taken off was heading), so the last hours in Honolulu don't jump to Tokyo's date.
 * Before 04:00 local still counts as the previous day so a late night stays on the right page.
 * `city` is where you are now: the day's own city inside one country (a Kyoto or Osaka day after
 * landing at Narita), or the flight's on a day that crosses a border. Returns null before the first departure and once the flight
 * home has left.
 */
export function currentDay(now: Date): { day: TripDay; minutes: number; city: City } | null {
  const departed = FLIGHTS.filter((f) => Date.parse(f.depart) <= now.getTime())
  const last = departed[departed.length - 1]
  // Someone whose flights aren't entered yet: the trip day it is in that day's city.
  const city = last ? AIRPORT_CITY[last.to] : FLIGHTS.length ? undefined : DAYS.find((d) => {
    const p = localParts(now, d.city)
    return p.date === (p.minutes < 240 ? addDays(d.date, 1) : d.date)
  })?.city
  if (!city) return null
  const { date, minutes } = localParts(now, city)
  // Flying out today from the country you're in: you're still in its last city, not the airport you landed at weeks ago.
  const here = (d: TripDay) => (COUNTRY[d.city] === COUNTRY[city] ? d.city : DAYS.filter((x) => x.date < d.date && COUNTRY[x.city] === COUNTRY[city]).at(-1)?.city ?? city)
  const today = DAYS.find((d) => d.date === date)
  if (minutes >= 240 && today) return { day: today, minutes, city: here(today) }
  const prev = DAYS.find((d) => d.date === addDays(date, -1))
  if (minutes < 240 && prev) return { day: prev, minutes: minutes + 1440, city: here(prev) }
  return today ? { day: today, minutes, city: here(today) } : null
}

/** Has a stop starting at minute `start` of trip day `date` begun by `now`? Every stop on an earlier day has; before the trip none has, after it all have. */
export function begun(date: string, start: number, now: Date) {
  const cur = currentDay(now)
  if (cur) return date < cur.day.date || (date === cur.day.date && start <= cur.minutes)
  // Not on a trip day: by the clock, in the day's city.
  const day = DAYS.find((d) => d.date === date)
  return !!day && instant(date, `${Math.floor(start / 60)}:${start % 60}`, day.city).getTime() <= now.getTime()
}

/** The instant for a local date + HH:MM in a time zone, daylight saving included. */
function instantIn(date: string, hhmm: string, timeZone: string) {
  const wall = Date.parse(`${date}T${hhmm}:00Z`)
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
  const offset = (t: number) => {
    const p = Object.fromEntries(fmt.formatToParts(t).map((x) => [x.type, x.value]))
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - Math.floor(t / 60000) * 60000
  }
  // The offset at the guess, then at the answer: two passes land on the right side of a daylight saving change.
  return new Date(wall - offset(wall - offset(wall)))
}

/** Simulated clock for previews: ?now=2027-11-02T14:00 (local to that day's city). */
export function nowFromUrl(search: string): Date | null {
  const v = new URLSearchParams(search).get('now')
  if (!v) return null
  const m = v.match(/^(\d{4}-\d\d-\d\d)T(\d\d:\d\d)$/)
  if (!m || Number.isNaN(Date.parse(`${m[1]}T${m[2]}:00Z`))) return null
  const day = DAYS.find((d) => d.date === m[1])
  if (day) return instant(m[1], m[2], day.city)
  // Before or after the trip (the pre-trip page and its flight list): the clock at home, where the first flight leaves.
  const home = AIRPORT_TZ[FLIGHTS[0]?.from ?? '']
  return home ? instantIn(m[1], m[2], home) : null
}

/** Sunrise/sunset (minutes after local midnight) using the NOAA approximation. */
export function sunTimes(date: string, lat: number, lon: number, offsetMin: number) {
  const rad = Math.PI / 180
  const day = (Date.parse(date + 'T12:00:00Z') - Date.UTC(2000, 0, 1, 12)) / 86400000
  const n = Math.round(day - lon / 360)
  const meanAnomaly = (357.5291 + 0.98560028 * (n - lon / 360)) % 360
  const center = 1.9148 * Math.sin(meanAnomaly * rad) + 0.02 * Math.sin(2 * meanAnomaly * rad)
  const eclLon = (meanAnomaly + center + 180 + 102.9372) % 360
  const transit = 2451545 + n - lon / 360 + 0.0053 * Math.sin(meanAnomaly * rad) - 0.0069 * Math.sin(2 * eclLon * rad)
  const decl = Math.asin(Math.sin(eclLon * rad) * Math.sin(23.44 * rad))
  const cosH = (Math.sin(-0.833 * rad) - Math.sin(lat * rad) * Math.sin(decl)) / (Math.cos(lat * rad) * Math.cos(decl))
  const hourAngle = Math.acos(Math.max(-1, Math.min(1, cosH))) / rad
  const toLocal = (jd: number) => {
    const utcMin = ((jd - 2451545) * 1440 + 720) % 1440
    return Math.round((utcMin + offsetMin + 2880) % 1440)
  }
  return { sunrise: toLocal(transit - hourAngle / 360), sunset: toLocal(transit + hourAngle / 360) }
}
