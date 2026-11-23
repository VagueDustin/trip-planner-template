import { afterEach, describe, expect, it } from 'vitest'
import { checkTrip, GROUP, setTrip, TRAVELERS, TRIP, tripFor, type Flight, type Stay } from '../data/trip'
import type { Activity } from '../lib/social'
import { instant } from '../lib/time'
import { kitsAhead, tripKits } from '../views/KitView'
import { staysNow, tripStay } from '../lib/base'
import { calendarDaysUntil, departDate, flightsOwner, tripClock } from '../views/PreTrip'
import { dateRange } from '../views/DaysView'
import { dayLink, recentChanges } from './ActivityList'
import { daysSummary, fromDraft, isoAt, localAt, toDraft, type FlightDraft } from './TripEditor'

// Tests that look at someone else's trip put the group's back.
afterEach(() => { setTrip(tripFor(GROUP)) })

const LA = 'America/Los_Angeles'

describe('local airport time to ISO', () => {
  it('uses the offset in force on that date across the Nov 7, 2027 US change', () => {
    expect(isoAt('2027-11-06T07:00', LA)).toBe('2027-11-06T07:00:00-07:00')
    expect(isoAt('2027-11-07T00:30', LA)).toBe('2027-11-07T00:30:00-07:00') // before 2 AM it is still daylight time
    expect(isoAt('2027-11-07T07:00', LA)).toBe('2027-11-07T07:00:00-08:00')
    expect(isoAt('2027-11-17T10:00', LA)).toBe('2027-11-17T10:00:00-08:00')
    // 1:30 AM happens twice that night: the first one, still on daylight time
    expect(isoAt('2027-11-07T01:30', LA)).toBe('2027-11-07T01:30:00-07:00')
    expect(isoAt('2027-11-07T07:00', 'America/New_York')).toBe('2027-11-07T07:00:00-05:00')
    expect(isoAt('2027-11-06T07:00', 'America/New_York')).toBe('2027-11-06T07:00:00-04:00')
  })

  it('keeps fixed offsets where there is no daylight saving', () => {
    expect(isoAt('2027-10-31T07:00', 'America/Phoenix')).toBe('2027-10-31T07:00:00-07:00')
    expect(isoAt('2027-10-29T11:30', 'Pacific/Honolulu')).toBe('2027-10-29T11:30:00-10:00')
    expect(isoAt('2027-10-30T15:30', 'Asia/Tokyo')).toBe('2027-10-30T15:30:00+09:00')
    expect(isoAt('2027-11-20T21:00', 'Asia/Seoul')).toBe('2027-11-20T21:00:00+09:00')
  })

  it('reads back as the same local time', () => {
    for (const local of ['2027-10-30T23:45', '2027-10-31T00:59', '2027-10-31T03:00', '2027-11-01T12:00'])
      expect(localAt(isoAt(local, LA), LA)).toBe(local)
    expect(localAt('2027-11-20T15:10:00-08:00', LA)).toBe('2027-11-20T15:10')
    expect(localAt('2027-10-30T15:30:00+09:00', 'Asia/Tokyo')).toBe('2027-10-30T15:30')
  })
})

describe('a flight as typed', () => {
  const draft = (over: Partial<FlightDraft>): FlightDraft => ({ id: 'in', code: 'JL61', airline: 'JAL', from: 'LAX', to: 'HND', depart: '2027-10-29T11:00', arrive: '2027-10-30T15:00', ...over })

  it('becomes a flight checkTrip takes, and gives a friend their own days', () => {
    const f = fromDraft(draft({}))
    expect([f.depart, f.arrive]).toEqual(['2027-10-29T11:00:00-07:00', '2027-10-30T15:00:00+09:00'])
    const out = fromDraft(draft({ id: 'out', code: 'JL62', from: 'HND', to: 'LAX', depart: '2027-11-17T17:00', arrive: '2027-11-17T10:00' }))
    expect(out.arrive).toBe('2027-11-17T10:00:00-08:00') // after the change: standard time
    const r = checkTrip({ flights: [f, out] })
    expect('trip' in r).toBe(true)
    const trip = tripFor('jordan', 'trip' in r ? r.trip : {})
    expect([trip.days[0].date, trip.days.at(-1)!.date, trip.tbd]).toEqual(['2027-10-30', '2027-11-17', undefined])
    expect(daysSummary(trip.days)).toBe('Tokyo Oct 30 to Nov 8, Kyoto Nov 9 to Nov 10, Osaka Nov 11 to Nov 12, Kyoto Nov 13, Tokyo Nov 14 to Nov 17')
  })

  it("starts Sam's placeholder with its airports and times but not its made-up code", () => {
    const d = toDraft(TRAVELERS.sam.flights[0])
    expect(d).toMatchObject({ code: '', airline: '', from: 'ICN', to: 'HND', depart: '2027-10-30T10:00', arrive: '2027-10-30T12:30', note: undefined })
    expect(toDraft(TRAVELERS.sam.flights[1])).toMatchObject({ code: '', from: 'KIX', to: 'ICN', depart: '2027-11-13T17:00', note: undefined })
  })

  it("doesn't let a flight in alone cut a known trip short, and the flight home sets the end", () => {
    const inbound = fromDraft(draft({}))
    const out = fromDraft(draft({ id: 'out', code: 'JL62', from: 'HND', to: 'LAX', depart: '2027-11-17T17:00', arrive: '2027-11-17T10:00' }))
    expect(tripFor('jordan', { flights: [inbound] }).days.at(-1)?.date).toBe('2027-11-13') // his known days with the group stay
    expect(tripFor('jordan', { flights: [inbound, out] }).days.at(-1)?.date).toBe('2027-11-17')
    expect(tripFor('someone', { flights: [inbound] }).days.at(-1)?.date).toBe('2027-11-20') // the group's last day
  })

  it('leaves the times empty until the airport is picked, so checkTrip says what is missing', () => {
    const f = fromDraft(draft({ from: '' }))
    expect(f.depart).toBe('')
    expect(checkTrip({ flights: [f] })).toEqual({ error: expect.stringContaining('pick airports') })
  })
})

describe('days and flights on screen', () => {
  it('sums up the days by city', () => {
    expect(daysSummary(tripFor('alex').days)).toBe('Honolulu Oct 27 to Oct 29, Tokyo Oct 30 to Nov 8, Kyoto Nov 9 to Nov 10, Osaka Nov 11 to Nov 12, Kyoto Nov 13, Seoul Nov 14 to Nov 20')
    expect(daysSummary(tripFor('jordan').days)).toBe('Tokyo Oct 30 to Nov 8, Kyoto Nov 9 to Nov 10, Osaka Nov 11 to Nov 12, Kyoto Nov 13')
    expect(dateRange([{ date: '2027-11-12', city: 'seoul', free: ['18:00', '26:00'] }])).toBe('Nov 12')
  })

  it("says whose flights they are: the owner's when a trip falls back to the group's", () => {
    expect(flightsOwner(tripFor('alex').flights, 'alex')).toBe('alex')
    expect(flightsOwner(tripFor('someone').flights, 'someone')).toBe('alex') // not on the list: the group's trip
    expect(flightsOwner(tripFor('sam').flights, 'sam')).toBe('sam')
  })

  it('counts down to the departure date at the departure airport', () => {
    const [xx101] = TRAVELERS.alex.flights
    expect(departDate(xx101)).toBe('2027-10-27')
    const late: Flight = { ...xx101, from: 'ICN', depart: '2027-10-29T23:30:00-07:00' } // already Oct 30 in Seoul
    expect(departDate(late)).toBe('2027-10-30')
    expect(calendarDaysUntil(new Date(2027, 9, 23, 9), '2027-10-27')).toBe(4)
    expect(calendarDaysUntil(new Date(2027, 9, 27, 23), '2027-10-27')).toBe(0)
  })

  it('counts down to the first day, and ends with the last, on a trip with no flights yet', () => {
    const { flights, days } = tripFor('jordan')
    expect(flightsOwner(flights, 'jordan')).toBe('jordan') // "Jordan's flights", not the owner's
    const before = tripClock(new Date(2027, 9, 23, 9), flights, days)
    expect([before.first, before.home, before.daysLeft, before.after]).toEqual([undefined, undefined, 7, false])
    expect(tripClock(instant('2027-11-04', '12:00', 'tokyo'), flights, days)).toMatchObject({ after: false, flyingHome: false })
    expect(tripClock(instant('2027-11-13', '25:30', 'kyoto'), flights, days).after).toBe(false)
    expect(tripClock(instant('2027-11-13', '26:00', 'kyoto'), flights, days).after).toBe(true)
  })

  it("ends the owner's trip when the flight home lands, and Sam's with his last day", () => {
    const { flights, days } = tripFor(GROUP)
    expect(tripClock(new Date('2027-11-20T20:00:00Z'), flights, days)).toMatchObject({ flyingHome: true, after: false })
    expect(tripClock(new Date('2027-11-20T23:10:00Z'), flights, days)).toMatchObject({ flyingHome: false, after: true })
    const sam = tripFor('sam')
    expect(tripClock(instant('2027-11-20', '20:00', 'seoul'), sam.flights, sam.days)).toMatchObject({ home: undefined, after: false })
    // Her placeholder to Haneda starts the countdown but gets no boarding pass with made-up times.
    const clock = tripClock(new Date(2027, 9, 23, 9), sam.flights, sam.days)
    expect([clock.first?.code, clock.daysLeft]).toEqual(['TBD', 7])
    expect(clock.passes.map((f) => f.code)).toEqual(sam.flights.filter((f) => f.code !== 'TBD').map((f) => f.code))
    expect(clock.passes).toEqual([]) // both of Sam's flights are placeholders until entered
  })
})

describe('the kit on a trip with no flights', () => {
  it("has only Japan for Jordan, and its paperwork is behind him once his first day there begins", () => {
    setTrip(tripFor('jordan'))
    expect(tripKits().map((k) => k.city)).toEqual(['tokyo'])
    expect(kitsAhead(new Date('2027-10-29T12:00:00Z')).map((k) => k.city)).toEqual(['tokyo'])
    expect(kitsAhead(instant('2027-11-01', '12:00', 'tokyo'))).toEqual([])
  })

  it("follows the owner's flights on the group trip", () => {
    expect(tripKits().map((k) => k.city)).toEqual(['honolulu', 'tokyo', 'seoul'])
    expect(kitsAhead(instant('2027-10-28', '12:00', 'honolulu')).map((k) => k.city)).toEqual(['tokyo', 'seoul'])
  })

  it('gives the taxi card the stay from Your trip: the one that night while there, else the first there', () => {
    const stay = (name: string, check_in: string, check_out: string): Stay =>
      ({ city: 'tokyo', lat: 35.69, lon: 139.7, label: 'Hotel', name, address_local: '東京都', check_in, check_out })
    const jordan = tripFor('jordan', { stays: [stay('First', '2027-10-30', '2027-11-05'), stay('Second', '2027-11-05', '2027-11-13')] })
    expect(tripStay('tokyo', new Date(2027, 9, 23, 9), jordan)?.name).toBe('First')
    expect(tripStay('tokyo', instant('2027-11-08', '12:00', 'tokyo'), jordan)?.name).toBe('Second')
    expect(tripStay('tokyo', instant('2027-11-05', '01:00', 'tokyo'), jordan)?.name).toBe('First') // after midnight is still the night before the move
    expect(tripStay('seoul', instant('2027-11-08', '12:00', 'tokyo'), jordan)).toBeUndefined() // not on his trip: the Near me one
    // Looking at Jordan's plan doesn't move your own taxi card to his hotel.
    setTrip(jordan)
    expect(tripStay('tokyo', instant('2027-11-04', '12:00', 'tokyo'))?.name).toBe('Example Ginza Apartment')
    expect(TRIP).toBe(jordan)
    // Near me, Explore and the map measure from the same stay; a city with none keeps the one saved in Near me.
    const saved = { lat: 37.5, lon: 127, label: 'Saved' }
    const stays = staysNow(instant('2027-11-08', '12:00', 'tokyo'), { tokyo: { ...saved, label: 'Old Tokyo' }, seoul: saved }, jordan)
    expect([stays.tokyo?.name, stays.seoul?.label]).toEqual(['Second', 'Saved'])
  })
})

describe('recent changes', () => {
  const a = (id: string, date?: string): Activity => ({ id, at: `2026-11-0${id}T10:00:00Z`, by: 'jordan', text: id, kind: 'plan', date })
  const all = [a('1', '2027-11-04'), a('2'), a('3', '2027-11-04'), a('4', '2027-11-05')]

  it('lists newest first, keeps one day when asked, and stops at the limit', () => {
    expect(recentChanges(all).map((x) => x.id)).toEqual(['4', '3', '2', '1'])
    expect(recentChanges(all, '2027-11-04').map((x) => x.id)).toEqual(['3', '1'])
    expect(recentChanges(all, undefined, 2).map((x) => x.id)).toEqual(['4', '3'])
  })

  it("opens a change's day only when that day is on the trip on screen", () => {
    expect(dayLink(a('1', '2027-10-27'))).toBe('#/day/2027-10-27')
    expect(dayLink(a('1', '2027-11-04'), '2027-11-04')).toBeUndefined() // already there
    expect(dayLink(a('2'))).toBeUndefined()
    setTrip(tripFor('jordan'))
    expect(dayLink(a('1', '2027-10-27'))).toBeUndefined() // Honolulu: not on his trip
    expect(dayLink(a('1', '2027-11-15'))).toBeUndefined() // Seoul
    expect(dayLink(a('1', '2027-11-04'))).toBe('#/day/2027-11-04')
  })
})
