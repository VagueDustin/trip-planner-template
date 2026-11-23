// A friend's plan on the real data: the group plan on the days they share with it, their own elsewhere.
import { describe, expect, it } from 'vitest'
import { ITEMS } from '../data/load'
import { PICKS } from '../data/picks'
import { tripFor, type Flight, type Stay, type Trip } from '../data/trip'
import { buildCustom, withPassed, withPin, withSkip, withSwap } from './edits'
import type { DayPlan, Overrides } from './plan'
import { toMin } from './time'
import { planFor } from './together'

const prefs = { starred: new Set<string>(), done: new Set<string>() }
const group = { trip: tripFor('alex'), items: ITEMS, weather: new Map(), ov: {} as Overrides }
const plan = (trip: Trip, mine?: Overrides, items = ITEMS) => planFor(prefs, {}, group, { trip, items, weather: new Map(), mine })
const groupPlan = planFor(prefs, {}, group)

// Flights and their lounges are each person's own.
const ideas = (p: DayPlan) => p.entries.filter((e) => e.kind !== 'flight' && !e.item?.flight)
const picks = (p: DayPlan) => p.entries.filter((e) => e.kind === 'item').map((e) => e.key)
/** Days a trip has in the same city as the group on that date. */
const shared = (trip: Trip) => trip.days.filter((d) => groupPlan.get(d.date)?.day.city === d.city).map((d) => d.date)

// Jordan enters flights that keep him in Japan after the group flies to Korea.
const JORDAN: Flight[] = [
  { id: 'j1', code: 'NH105', airline: 'ANA', from: 'LAX', to: 'HND', depart: '2027-10-29T01:00:00-07:00', arrive: '2027-10-30T05:00:00+09:00' },
  { id: 'j2', code: 'NH106', airline: 'ANA', from: 'HND', to: 'LAX', depart: '2027-11-17T17:00:00+09:00', arrive: '2027-11-17T10:00:00-08:00' },
]

describe('a friend with no edits of their own', () => {
  it('has exactly the group plan on every day they share with it, with their own flights', () => {
    const sam = tripFor('sam'), mine = plan(sam)
    const days = shared(sam)
    expect(days).toHaveLength(22) // Oct 30 to Nov 20
    for (const d of days) expect(ideas(mine.get(d)!), d).toEqual(ideas(groupPlan.get(d)!))
    // No flight row for either placeholder (to Haneda, and Kansai to Korea), while the group's day shows Alex's.
    expect(mine.get('2027-11-13')!.entries.filter((e) => e.kind === 'flight')).toEqual([])
    expect(groupPlan.get('2027-11-13')!.entries.filter((e) => e.kind === 'flight').map((e) => e.key)).toEqual(['xx303-dep', 'xx303-arr'])
    expect(mine.get('2027-10-30')!.entries.filter((e) => e.kind === 'flight')).toEqual([])
    expect(groupPlan.get('2027-10-30')!.entries.some((e) => e.key === 'xx202-arr')).toBe(true)
    expect(mine.get('2027-10-30')!.day).toBe(sam.days[0]) // her day: free from when she lands
  })
})

describe('the group plan', () => {
  it("fills the days in Kyoto and Osaka after Tokyo", () => {
    for (const d of ['2027-11-08', '2027-11-09', '2027-11-10', '2027-11-11']) {
      const p = groupPlan.get(d)!.entries.filter((e) => e.kind === 'item')
      expect(p.length, d).toBeGreaterThan(0)
      for (const e of p) expect(e.item!.lat! < 42.5, `${e.key} on ${d}`).toBe(true) // nothing in Hokkaido
    }
  })
})

describe("a friend's own edits", () => {
  const sam = tripFor('sam'), day = '2027-11-05' // an ordinary Tokyo day: lunch, and more than Chill's three picks
  const first = picks(groupPlan.get(day)!)[0]

  it('change only the day they are on', () => {
    for (const mine of [withSkip({}, day, first), withSwap({}, day, 'lunch'), { pace: { [day]: 'chill' as const } }]) {
      const p = plan(sam, mine)
      for (const d of shared(sam).filter((x) => x !== day)) expect(ideas(p.get(d)!), d).toEqual(ideas(groupPlan.get(d)!))
      expect(ideas(p.get(day)!)).not.toEqual(ideas(groupPlan.get(day)!))
    }
    expect(picks(plan(sam, withSkip({}, day, first)).get(day)!)).not.toContain(first)
  })

  it("skipping a stop once its time has come takes just that stop off the group's day", () => {
    const nov5 = '2027-11-04', g = groupPlan.get(nov5)!, stop = picks(g)[0]
    const p = plan(sam, withPassed({}, nov5, stop)).get(nov5)!
    expect(ideas(p)).toEqual(ideas(g).filter((e) => e.key !== stop)) // every other stop where and when it was
  })

  it('a pin that takes a group idea to another day takes it off the day it was on', () => {
    const p = plan(sam, withPin({}, first, '2027-11-07', 'afternoon'))
    expect(picks(p.get('2027-11-07')!)).toContain(first)
    expect(picks(p.get(day)!)).not.toContain(first)
  })

  it("never puts the friend's own plans in the group's days", () => {
    const own = buildCustom({ title: 'Dinner with Kenji', date: day, start: '19:00' }, 'custom-kenji', sam.days)
    const p = plan(sam, withPin({}, own.id, day, 'evening'), [...ITEMS, own])
    expect(picks(p.get(day)!)).toContain(own.id)
    for (const d of shared(sam).filter((x) => x !== day)) expect(ideas(p.get(d)!), d).toEqual(ideas(groupPlan.get(d)!))
  })
})

describe('days a friend is free for less of, or sleeps elsewhere on', () => {
  const flight = (id: string, from: string, to: string, depart: string, arrive: string): Flight => ({ id, code: id.toUpperCase(), airline: 'ANA', from, to, depart, arrive })
  // A locked stop (data/picks.ts) keeps its real times: the Nov 9 Nozomi leaves before you're free in Kyoto.
  const within = (p: DayPlan) => p.entries.filter((e) => e.kind === 'item' && !PICKS.some((x) => x.id === e.key && x.date === p.day.date)).every((e) => e.start >= toMin(p.day.free[0]) && e.end <= toMin(p.day.free[1]))

  it("keeps a friend's day inside their own free time when they land after the group or leave before it", () => {
    // Riley flies home Nov 9 at 5 PM, so she is free to 2 PM while the group's day runs past midnight.
    const riley = tripFor('riley', { flights: [
      flight('t1', 'LAX', 'HND', '2027-10-29T10:00:00-07:00', '2027-10-30T05:00:00+09:00'),
      flight('t2', 'HND', 'LAX', '2027-11-09T17:00:00+09:00', '2027-11-09T10:00:00-08:00'),
    ] })
    // Jordan lands at 9 PM on Oct 30, after the group's evening has started.
    const jordan = tripFor('jordan', { flights: [flight('j1', 'LAX', 'HND', '2027-10-29T23:00:00-07:00', '2027-10-30T21:00:00+09:00')] })
    for (const trip of [riley, jordan]) for (const [d, p] of plan(trip)) expect(within(p), d).toBe(true)
    const nov10 = plan(riley).get('2027-11-09')!
    expect(nov10.day.free[1]).toBe('14:00')
    expect(ideas(nov10)).not.toEqual(ideas(groupPlan.get('2027-11-09')!))
    expect(ideas(plan(jordan).get('2027-10-30')!)).not.toEqual(ideas(groupPlan.get('2027-10-30')!))
  })

  it("plans the nights a friend sleeps somewhere else from their own stay, and the rest with the group", () => {
    const stay = (lat: number, lon: number, check_in: string, check_out: string): Stay => ({ city: 'tokyo', lat, lon, label: 'Hotel', check_in, check_out })
    // Jordan shares the group's Ginza apartment in Ginza East (data/trip.ts) until Nov 8; a stay he enters wins on its nights.
    const on = (stays: Stay[]) => plan(tripFor('jordan', { stays }))
    const osaka = on([stay(34.6937, 135.5023, '2027-11-02', '2027-11-05')])
    for (const d of ['2027-11-01', '2027-11-06']) expect(ideas(osaka.get(d)!), d).toEqual(ideas(groupPlan.get(d)!))
    for (const d of ['2027-11-02', '2027-11-03', '2027-11-04', '2027-11-05']) expect(ideas(osaka.get(d)!), d).not.toEqual(ideas(groupPlan.get(d)!))
    // The same apartment from another map link is still the group's.
    const same = on([stay(35.6729, 139.7783, '2027-11-02', '2027-11-05')])
    for (const d of ['2027-11-02', '2027-11-05']) expect(ideas(same.get(d)!), d).toEqual(ideas(groupPlan.get(d)!))
  })
})

describe("days the group isn't there", () => {
  it("plans Jordan's Tokyo days after the group leaves without repeating what the group does", () => {
    const jordan = tripFor('jordan', { flights: JORDAN }), p = plan(jordan)
    expect(jordan.days.at(-1)!.date).toBe('2027-11-17')
    // From Nov 8 he has checked out of the Ginza apartment, so his days no longer start and end where the group's do.
    const withGroup = shared(jordan).filter((d) => d < '2027-11-08')
    const groupIdeas = new Set(withGroup.flatMap((d) => picks(groupPlan.get(d)!)))
    for (const d of withGroup) expect(ideas(p.get(d)!), d).toEqual(ideas(groupPlan.get(d)!))
    expect(p.get('2027-11-08')!.entries.some((e) => e.key === 'home-back'), 'nowhere booked that night').toBe(false)
    const after = jordan.days.filter((d) => d.date >= '2027-11-14').map((d) => d.date)
    expect(after).toHaveLength(4) // Nov 14 (the group is in Seoul) to Nov 17
    for (const d of after) {
      expect(p.get(d)!.day.city, d).toBe('tokyo')
      expect(picks(p.get(d)!).length, d).toBeGreaterThan(0)
      for (const id of picks(p.get(d)!)) expect(groupIdeas.has(id), `${id} on ${d}`).toBe(false)
    }
  })
})
