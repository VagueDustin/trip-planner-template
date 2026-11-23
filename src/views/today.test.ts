import { describe, expect, it } from 'vitest'
import { DAYS, FLIGHTS, setTrip, TRIP, tripFor, type Flight } from '../data/trip'
import type { Item } from '../data/types'
import type { Booking } from '../lib/bookings'
import { tripEvents } from '../lib/ics'
import { planTrip, type Entry } from '../lib/plan'
import { instant } from '../lib/time'
import { forecastAge, wxIcon } from '../components/WxChip'
import { checkInWhen } from '../data/checkin'
import { airportRows, checkInRows, cityNow, dayFlights, directionsFor, lastTrainNote, leaveBy, leaveForAirport, nearStop, nowNext, rainBackups, until } from './DayView'
import { cityRuns } from './DaysView'
import { bookSoon } from './PreTrip'

const item = (id: string, over: Partial<Item> = {}): Item => ({
  id, kind: 'place', title: id, city: 'tokyo', lat: 35.69, lon: 139.70, tags: ['food'], summary: '', dates: [], confidence: 'verified', ...over,
})
const pick = (id: string, start: number, end: number, over: Partial<Item> = {}): Entry =>
  ({ key: id, kind: 'item', item: item(id, over), start, end, label: id, why: [] })

describe('now and next', () => {
  const day = [pick('a', 600, 690), pick('b', 780, 870), pick('c', 1200, 1290),
    { key: 'last-train', kind: 'note', start: 1420, end: 1420, label: 'Last trains soon', why: [] } as Entry]

  it('finds what is on, what is next and where you set off from', () => {
    const at = nowNext(day, 800)
    expect(at.now?.key).toBe('b')
    expect(at.next?.key).toBe('c')
    expect(at.prev?.key).toBe('b')
    expect(nowNext(day, 500)).toMatchObject({ now: undefined, next: { key: 'a' }, prev: undefined })
    expect(nowNext(day, 1300).next).toBeUndefined()
  })

  it('never sets off from a lounge at the airport you flew out of', () => {
    // Oct 27: the Seattle lounge sits before landing in Honolulu; after landing you set off from the stay.
    const flown = [pick('lounge-xx101', 120, 195, { flight: 'xx101', lat: 36.08, lon: -115.15 }), pick('a', 720, 810)]
    expect(nowNext(flown, 700)).toMatchObject({ next: { key: 'a' }, prev: undefined })
    expect(nowNext(flown, 150).now?.key).toBe('lounge-xx101')
  })

  it('leaves early enough to get there', () => {
    const next = day[2]
    expect(leaveBy(next, { lat: 35.69, lon: 139.70 })).toBe(1200) // same spot: no travel
    expect(leaveBy(next, undefined)).toBe(1185) // unknown origin: a short hop
    expect(leaveBy(next, { lat: 35.80, lon: 139.70 })).toBeLessThan(1170) // about 12 km away by train
  })

  it('counts down to the last trains from 22:30 only', () => {
    expect(lastTrainNote(day, 1340)).toBeNull()
    expect(lastTrainNote(day, 1350)).toBe('Last trains in 1h 10m')
    expect(lastTrainNote(day, 1425)).toBe('Last trains leaving now')
    expect(lastTrainNote(day, 1480)).toBeNull()
    expect(lastTrainNote(day.slice(0, 3), 1400)).toBeNull() // Honolulu has no marker
  })

  it('formats countdowns', () => {
    expect(until(0.5)).toBe('now')
    expect(until(45)).toBe('in 45m')
    expect(until(120)).toBe('in 2h')
    expect(until(100)).toBe('in 1h 40m')
    expect(until(119.6)).toBe('in 2h') // never "1h 60m"
    expect(until(59.7)).toBe('in 1h')
  })
})

describe('directions', () => {
  it('uses Naver in Seoul, Google transit elsewhere, a search without coordinates', () => {
    expect(directionsFor(item('s', { city: 'seoul', lat: 37.5, lon: 127 })).href).toMatch(/^https:\/\/map\.naver\.com\//)
    expect(directionsFor(item('t')).href).toMatch(/google\.com\/maps\/dir\/.*destination=35\.69,139\.7/)
    expect(directionsFor(item('n', { lat: null, lon: null })).href).toMatch(/google\.com\/maps\/search\//)
  })
})

describe('flight days', () => {
  const xx202 = FLIGHTS.find((f) => f.code === 'XX202')!
  const xx404 = FLIGHTS.find((f) => f.code === 'XX404')!

  it('leaves for the airport when trip.ts says to', () => {
    expect(new Date(leaveForAirport(xx202)).toISOString()).toBe(instant('2027-10-29', '08:30', 'honolulu').toISOString())
    expect(new Date(leaveForAirport(xx404)).toISOString()).toBe(instant('2027-11-20', '16:00', 'seoul').toISOString())
    expect(airportRows('2027-10-29')).toMatchObject([{ key: 'leave-xx202', kind: 'note', start: 8 * 60 + 30 }])
    expect(airportRows('2027-11-13')).toMatchObject([{ key: 'leave-xx303', start: 12 * 60 + 45 }])
    expect(airportRows('2027-11-01')).toEqual([])
  })

  it('shows when and where to check in, on the day it opens', () => {
    expect(checkInRows('2027-10-28')).toMatchObject([{ key: 'checkin-xx202', kind: 'note', start: 11 * 60 + 30, url: expect.stringMatching(/^https:/) }])
    expect(checkInRows('2027-11-12')).toMatchObject([{ key: 'checkin-xx303', start: 17 * 60 }])
    expect(checkInRows('2027-11-19')).toMatchObject([{ key: 'checkin-xx404', start: 21 * 60, label: expect.stringMatching(/^Check in for XX404: the airline's app/) }])
    expect(checkInRows('2027-10-29')).toEqual([]) // XX202's day: it opened yesterday
    const xx101 = FLIGHTS.find((f) => f.id === 'xx101')!
    expect(checkInWhen(xx101, instant('2027-10-25', '12:00', 'honolulu').getTime())).toBe('Check-in opens Tue, Oct 26, 7 AM') // Seattle time, before the trip
    expect(checkInWhen(xx101, Date.parse('2027-10-26T15:00:00Z'))).toBe('Check-in is open')
    expect(checkInWhen(xx101, Date.parse('2027-10-27T14:00:00Z'))).toBeNull() // in the air
  })

  it('uses the same lead time as the free window for every airport (KIX, ITM, GMP too)', () => {
    const home = (from: string): Flight => ({ id: 'x', code: 'X1', airline: '', from, to: 'LAX', depart: '2027-11-17T17:00:00+09:00', arrive: '2027-11-17T10:00:00-08:00' })
    const leave = (from: string) => new Date(leaveForAirport(home(from))).toISOString()
    expect(leave('KIX')).toBe(instant('2027-11-17', '12:45', 'osaka').toISOString())
    expect(leave('ITM')).toBe(instant('2027-11-17', '14:30', 'osaka').toISOString())
    expect(leave('GMP')).toBe(instant('2027-11-17', '13:30', 'seoul').toISOString())
    const [last] = tripFor('jordan', { flights: [{ ...home('ITM'), id: 'in', from: 'LAX', to: 'ITM', depart: '2027-10-29T01:00:00-07:00', arrive: '2027-10-30T05:00:00+09:00' }, home('KIX')] }).days.slice(-1)
    expect(last.free[1]).toBe('12:30') // trip.ts ends the day when this says to leave, on the half hour
  })

  it("shows no flight, banner or airport reminder for a placeholder's made-up times (Sam's flight to Haneda)", () => {
    const was = TRIP
    try {
      setTrip(tripFor('sam'))
      expect(FLIGHTS[0].code).toBe('TBD')
      expect(airportRows('2027-10-30')).toEqual([])
      expect(dayFlights('2027-10-30', instant('2027-10-30', '07:00', 'tokyo').getTime(), true)).toEqual([])
      expect(cityNow('2027-10-30', 'tokyo', instant('2027-10-30', '07:00', 'tokyo').getTime())).toBe('tokyo')
      const day = planTrip([], { starred: new Set(), done: new Set() }).get('2027-10-30')!
      expect(day.entries.filter((e) => e.kind === 'flight')).toEqual([])
      expect(tripEvents([], new Set()).map((e) => e.uid).some((u) => u.startsWith('sam-in'))).toBe(false) // no 7 AM calendar alarm for it
      expect(tripEvents([], new Set())).toHaveLength(FLIGHTS.filter((f) => f.code !== 'TBD').length)
      expect(DAYS[0].date).toBe('2027-10-30') // it still sets when her trip starts
    } finally { setTrip(was) }
  })

  it('keeps you in the departure city until the flight leaves', () => {
    const at = (t: string) => instant('2027-11-13', t, 'kyoto').getTime()
    expect(cityNow('2027-11-13', 'kyoto', at('09:00'))).toBe('kyoto') // Kansai Airport is Japan too: no Osaka label on a Kyoto morning
    expect(cityNow('2027-11-13', 'kyoto', at('18:00'))).toBe('seoul')
    expect(cityNow('2027-11-13', 'seoul', at('09:00'))).toBe('osaka') // a day filed under the landing country is the departure airport's until take-off
    expect(cityNow('2027-11-01', 'tokyo', instant('2027-11-01', '09:00', 'tokyo').getTime())).toBe('tokyo')
  })

  it('shows a flight until it leaves, and while in the air on today', () => {
    const morning = instant('2027-10-29', '07:30', 'honolulu').getTime()
    expect(dayFlights('2027-10-29', morning, true).map((f) => f.code)).toEqual(['XX202'])
    const flying = instant('2027-10-30', '10:00', 'tokyo').getTime()
    expect(dayFlights('2027-10-30', flying, true).map((f) => f.code)).toEqual(['XX202'])
    expect(dayFlights('2027-10-30', flying, false)).toEqual([])
    expect(dayFlights('2027-10-29', instant('2027-10-30', '18:00', 'tokyo').getTime(), false)).toEqual([])
  })
})

describe('rain backups', () => {
  it('picks the nearest indoor ideas, at most three', () => {
    const near = { lat: 35.69, lon: 139.70 }
    const more = [
      item('far', { tags: ['rainy-day'], lat: 35.75, lon: 139.75 }),
      item('outdoor', { tags: ['nature'] }),
      item('close', { tags: ['games', 'rainy-day'], lat: 35.691, lon: 139.701 }),
      item('nowhere', { tags: ['rainy-day'], lat: null, lon: null }),
      item('mid', { tags: ['rainy-day'], lat: 35.70, lon: 139.71 }),
    ]
    expect(rainBackups(more, near).map((b) => b.item.id)).toEqual(['close', 'mid', 'far'])
    expect(rainBackups(more, near)[0].m).toBeLessThan(200)
    expect(rainBackups(more).map((b) => b.item.id)).toEqual(['far', 'close', 'nowhere']) // no position: best first
  })

  it('measures from a stop in town, never the lounge at the airport you flew out of', () => {
    // Oct 27: the Seattle lounge is the day's first card; the backups belong near Hale'iwa.
    const lounge = pick('lounge-xx101', 120, 195, { flight: 'xx101', lat: 36.08, lon: -115.15 })
    const haleiwa = pick('haleiwa', 765, 825)
    expect(nearStop([lounge, haleiwa])?.key).toBe('haleiwa')
    expect(nearStop([lounge, haleiwa], lounge)?.key).toBe('haleiwa')
    expect(nearStop([lounge, haleiwa], haleiwa, lounge)?.key).toBe('haleiwa')
  })
})

describe('weather chip', () => {
  it('maps codes to icons', () => {
    expect([0, 2, 3, 45, 61, 80, 73, 95].map(wxIcon)).toEqual(['sun', 'cloudsun', 'cloud', 'fog', 'rain', 'rain', 'snow', 'storm'])
  })

  it('flags a forecast saved more than 7 hours ago', () => {
    const now = Date.parse('2027-11-01T12:00:00Z')
    expect(forecastAge(now - 2 * 3600e3, now)).toBeNull()
    expect(forecastAge(undefined, now)).toBeNull()
    expect(forecastAge(now - 9 * 3600e3, now)).toBe('Forecast 9 h old')
    expect(forecastAge(now - 50 * 3600e3, now)).toBe('Forecast 2 days old')
  })
})

describe('days and bookings', () => {
  it('groups the trip by city', () => {
    const runs = cityRuns(DAYS)
    expect(runs.map((r) => [r[0].city, r.length])).toEqual([['honolulu', 3], ['tokyo', 10], ['kyoto', 2], ['osaka', 2], ['kyoto', 1], ['seoul', 7]])
  })

  it('lists required bookings needed within a week', () => {
    const b = (id: string, last: string, over: Partial<Booking> = {}): Booking =>
      ({ item: item(id, { booking: 'required' }), first: '2027-10-27', last, rule: '', booked: false, note: '', ...over })
    const list = [
      b('closes-soon', '2027-10-29'),
      b('planned-soon', '2027-11-11'),
      b('later', '2027-11-11'),
      b('booked', '2027-10-29', { booked: true }),
      { ...b('optional', '2027-10-29'), item: item('optional', { booking: 'recommended' }) },
    ]
    const planned = new Map([['planned-soon', '2027-10-30'], ['later', '2027-11-07']])
    expect(bookSoon(list, planned, '2027-10-24').map((x) => x.item.id)).toEqual(['closes-soon', 'planned-soon'])
  })
})
