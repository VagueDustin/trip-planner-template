import { describe, expect, it } from 'vitest'
import { currentDay } from '../lib/time'
import { checkTrip, COUNTRY, DAYS, deriveDays, FLIGHTS, setPrivate, setTrip, stayOn, TRAVELERS, tripFor, type Flight } from './trip'

const f = (id: string, from: string, to: string, depart: string, arrive: string): Flight => ({ id, code: id.toUpperCase(), airline: '', from, to, depart, arrive })

describe('trip days from flights', () => {
  it("comes close to the owner's hand-written days", () => {
    const days = deriveDays(TRAVELERS.alex.flights)
    expect(days.map((d) => d.date)).toEqual(TRAVELERS.alex.days!.map((d) => d.date))
    expect(days.map((d) => COUNTRY[d.city])).toEqual(TRAVELERS.alex.days!.map((d) => COUNTRY[d.city])) // flights can't tell Kyoto from Osaka
    expect(days[0].free).toEqual(['12:00', '26:00']) // lands HNL 10:37, an hour to the car and into town
    expect(days[2].free).toEqual(['06:00', '08:30']) // XX202 at 11:30: leave three hours ahead, so an early start
    expect(days.at(-1)!.free).toEqual(['08:00', '16:00']) // XX404 at 21:00 from Incheon
    expect(days[17]).toMatchObject({ date: '2027-11-13', city: 'osaka', free: ['08:00', '12:30'] }) // a 17:00 flight leaves more of the day in Japan than in Korea
    expect(deriveDays([f('a', 'LAX', 'NRT', '2027-10-31T10:00:00-07:00', '2027-11-01T15:00:00+09:00'), f('b', 'NRT', 'ICN', '2027-11-12T12:30:00+09:00', '2027-11-12T15:20:00+09:00')]).at(-1)).toMatchObject({ date: '2027-11-12', city: 'seoul', free: ['17:00', '26:00'] }) // a midday flight is the landing country's day
  })

  it("runs Sam's trip from Haneda to the end, with no flight home", () => {
    const days = tripFor('sam').days
    expect(days[0]).toMatchObject({ date: '2027-10-30', city: 'tokyo', free: ['13:30', '26:00'] })
    expect(days.at(-1)).toMatchObject({ date: '2027-11-20', city: 'seoul', free: ['08:00', '26:00'] })
    expect(days.find((d) => d.date === '2027-11-08')?.city).toBe('tokyo')
    expect(days.find((d) => d.date === '2027-11-11')?.city).toBe('osaka') // flights say Japan; the group's days say which city
    expect(days.find((d) => d.date === '2027-11-13')).toMatchObject({ city: 'kyoto', free: ['08:00', '12:30'] })
    expect(days.find((d) => d.date === '2027-11-14')?.city).toBe('seoul')
  })

  it('uses what someone entered, and the group trip for anyone unknown', () => {
    const jordan = tripFor('jordan', { flights: [
      f('in', 'LAX', 'HND', '2027-10-29T11:00:00-07:00', '2027-10-30T15:00:00+09:00'),
      f('out', 'NRT', 'LAX', '2027-11-17T17:00:00+09:00', '2027-11-17T10:00:00-08:00'),
    ] })
    expect([jordan.days[0].date, jordan.days.at(-1)!.date, jordan.tbd]).toEqual(['2027-10-30', '2027-11-17', undefined])
    expect(jordan.days.every((d) => COUNTRY[d.city] === 'JP')).toBe(true)
    expect(jordan.days.find((d) => d.date === '2027-11-11')?.city).toBe('osaka')
    // A stay of his own that night keeps the day his: he isn't following the group to Osaka.
    expect(tripFor('jordan', { flights: [f('in', 'LAX', 'HND', '2027-10-29T11:00:00-07:00', '2027-10-30T15:00:00+09:00')], stays: [{ city: 'tokyo', lat: 35.5, lon: 138.8, label: 'Inn', check_in: '2027-11-11', check_out: '2027-11-12' }] }).days.find((d) => d.date === '2027-11-11')?.city).toBe('tokyo')
    expect(jordan.days.at(-1)!.free).toEqual(['08:00', '13:00'])
    expect(tripFor('jordan').tbd).toMatch(/flights/)
    expect(tripFor('someone').days).toBe(TRAVELERS.alex.days)
    // The owner's flights stay the code's, whatever was entered.
    expect(tripFor('alex', { flights: [f('x', 'LAX', 'HND', '2027-10-31T10:00:00-07:00', '2027-11-01T14:00:00+09:00')] }).flights).toBe(TRAVELERS.alex.flights)
  })

  it('keeps entered flights in time order, so the flight home ends the trip whatever order they were typed in', () => {
    const out = f('out', 'HND', 'LAX', '2027-11-17T17:00:00+09:00', '2027-11-17T10:00:00-08:00')
    const inbound = f('in', 'LAX', 'HND', '2027-10-29T11:00:00-07:00', '2027-10-30T15:00:00+09:00')
    const jordan = tripFor('jordan', { flights: [out, inbound] })
    expect(jordan.flights.map((x) => x.id)).toEqual(['in', 'out'])
    const was = tripFor('alex')
    setTrip(jordan)
    try {
      expect(currentDay(new Date('2027-11-17T19:00:00+09:00'))).toBeNull() // the flight home has left
      expect(currentDay(new Date('2027-11-17T12:00:00+09:00'))?.day.date).toBe('2027-11-17')
    } finally { setTrip(was) }
  })

  it("stops at 120 days, so a far-off date can't make years of them", () => {
    const days = deriveDays([f('in', 'LAX', 'HND', '2027-10-29T11:00:00-07:00', '2027-10-30T15:00:00+09:00'),
      f('out', 'HND', 'LAX', '9999-11-20T17:00:00+09:00', '9999-11-20T10:00:00-08:00')])
    expect([days.length, days[0].date]).toEqual([120, '2027-10-30'])
  })

  it('switches the live DAYS and FLIGHTS', () => {
    const was = tripFor('alex')
    setTrip(tripFor('jordan'))
    expect([DAYS[0].date, FLIGHTS.length]).toEqual(['2027-10-30', 0])
    setTrip(was)
    expect(DAYS[0].date).toBe('2027-10-27')
  })
})

describe('stays the server shares', () => {
  it('puts private stays only on the trips they name, and codes on the stays everyone has', () => {
    const inn = { trips: ['alex', 'sam'], id: 'seoul-inn', city: 'seoul' as const, lat: 37.5, lon: 127, label: 'Hotel', name: 'Seoul Inn', check_in: '2027-11-15', check_out: '2027-11-17' }
    expect(tripFor('jordan').stays.map((s) => [s.id, s.check_out])).toEqual([['ginza-apartment', '2027-11-08'], ['kyoto-apartment', '2027-11-13']]) // off to Mt. Fuji on Nov 8, back with the group in Kyoto
    try {
      setPrivate({ confirmations: { 'ginza-apartment': 'M1' }, stays: [inn] })
      expect(tripFor('sam').stays.map((s) => s.name)).toEqual(['Example Ginza Apartment', 'Example Kyoto Apartment', 'Seoul Inn'])
      expect(tripFor('alex').stays.some((s) => s.id === 'seoul-inn')).toBe(true)
      expect(tripFor('jordan').stays.map((s) => s.id)).toEqual(['ginza-apartment', 'kyoto-apartment'])
      expect(tripFor('sam').stays.find((s) => s.id === 'seoul-inn')).not.toHaveProperty('trips') // who it's for stays on the server's copy
      expect(tripFor('jordan').stays[0].confirmation).toBe('M1')
      expect(stayOn(tripFor('sam').stays, '2027-11-09', 'kyoto')?.name).toBe('Example Kyoto Apartment') // the changeover day is the new stay's
      expect(stayOn(tripFor('sam').stays, '2027-11-11', 'osaka')?.name).toBe('Example Kyoto Apartment') // an Osaka day sleeps at the Kyoto apartment
    } finally { setPrivate(undefined) }
    expect(tripFor('sam').stays.map((s) => [s.id, s.confirmation])).toEqual([['ginza-apartment', undefined], ['kyoto-apartment', undefined]])
  })
})

describe('checkTrip', () => {
  const flight = { code: 'NH 7', from: 'lax', to: 'HND', depart: '2027-10-29T11:00-07:00', arrive: '2027-10-30T15:00+09:00' }
  const stay = { city: 'tokyo', lat: 35.69, lon: 139.7, name: 'Hotel Gracery', check_in: '2027-11-12', check_out: '2027-11-17', evil: '<x>' }
  it('keeps known fields only and explains what is wrong', () => {
    const r = checkTrip({ flights: [flight], stays: [stay] })
    expect(r).toEqual({ trip: { flights: [{ id: 'f1', code: 'NH 7', airline: '', from: 'LAX', to: 'HND', depart: flight.depart, arrive: flight.arrive }],
      stays: [{ city: 'tokyo', lat: 35.69, lon: 139.7, label: 'Hotel', name: 'Hotel Gracery', check_in: '2027-11-12', check_out: '2027-11-17' }] } })
    expect(checkTrip({ flights: [{ ...flight, from: 'XXX' }] })).toEqual({ error: expect.stringMatching(/airports/) })
    expect(checkTrip({ flights: [{ ...flight, arrive: flight.depart }] })).toEqual({ error: expect.stringMatching(/lands before/) })
    expect(checkTrip({ stays: [{ ...stay, check_out: '2027-10-31' }] })).toEqual({ error: expect.stringMatching(/in order/) })
    expect(checkTrip({ stays: [{ ...stay, lat: 'x' }] })).toEqual({ error: expect.stringMatching(/location/) })
    expect(checkTrip({ flights: 'no' })).toEqual({ error: expect.stringMatching(/list/) })
  })
  it('refuses flights far from the trip', () => {
    const home = { code: 'NH 8', from: 'HND', to: 'LAX', depart: '9999-11-20T17:00+09:00', arrive: '9999-11-20T10:00-08:00' }
    expect(checkTrip({ flights: [flight, home] })).toEqual({ error: expect.stringMatching(/^Flight 2 is not around the trip/) })
    expect(checkTrip({ flights: [{ ...flight, depart: '2027-01-29T11:00-08:00', arrive: '2027-01-30T15:00+09:00' }] })).toEqual({ error: expect.stringMatching(/not around the trip/) })
    expect(checkTrip({ flights: [{ ...home, depart: '2028-03-18T17:00+09:00', arrive: '2028-03-18T10:00-07:00' }] })).toHaveProperty('trip')
  })
  it('finds the stay for a date, the later one on a changeover day', () => {
    const a = { ...stay, check_in: '2027-10-30', check_out: '2027-11-12', label: 'A' } as never
    const b = { ...stay, check_in: '2027-11-12', check_out: '2027-11-17', label: 'B' } as never
    expect(stayOn([a, b], '2027-11-01', 'tokyo')?.label).toBe('A')
    expect(stayOn([a, b], '2027-11-12', 'tokyo')?.label).toBe('B')
    expect(stayOn([a, b], '2027-11-12', 'seoul')).toBeUndefined()
  })
})
