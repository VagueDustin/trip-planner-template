import { describe, expect, it } from 'vitest'
import { DAYS, type Stay } from '../data/trip'
import { CLOSED_THEN, dayTravel, planTrip, SLOT_LABEL, slotsOn, travelMin, type Overrides, type Slot } from './plan'
import { fmt12 } from './time'
import type { Item } from '../data/types'

// An event lasts its listed times unless a test says otherwise (a long window with a short visit is flexible).
const item = (id: string, over: Partial<Item> = {}): Item => ({
  id, kind: 'place', title: id, city: 'tokyo', lat: null, lon: null, tags: ['anime'], summary: '',
  dates: [], confidence: 'verified', best_time: 'any', duration_min: over.kind === 'event' ? null : 90, ...over,
})
const prefs = { starred: new Set<string>(), done: new Set<string>() }

describe('planTrip', () => {
  const items = [
    item('bar', { tags: ['themed-bar'], best_time: 'night', hours: '19:00-04:00' }),
    item('fest', { kind: 'event', tags: ['festival'], dates: [{ date: '2027-11-02', start: '10:00', end: '13:00' }] }),
    item('closed-tue', { hours: '10:00-18:00, closed Tuesdays' }),
    item('view', { tags: ['photography'], best_time: 'sunset' }),
    item('hike', { tags: ['hiking', 'day-trip'], best_time: 'morning', duration_min: 480 }),
    ...Array.from({ length: 6 }, (_, i) => item('filler' + i, { tags: ['shopping'] })),
  ]
  const plans = planTrip(items, prefs)

  it('pins dated events at their real time', () => {
    const e = plans.get('2027-11-02')!.entries.find((x) => x.key === 'fest')!
    expect(e).toMatchObject({ start: 600, end: 780, fixed: true })
  })

  it('leaves an evening day trip in Also happening instead of letting it take the day', () => {
    const lightUp = item('light-up', { kind: 'event', tags: ['photography', 'day-trip'], best_time: 'evening',
      dates: [{ date: '2027-11-05', start: '17:00', end: '21:00' }] })
    const d = planTrip([...items, lightUp], prefs).get('2027-11-05')!
    expect(d.entries.map((e) => e.key)).not.toContain('light-up')
    expect(d.more.map((m) => m.id)).toContain('light-up')
    expect(d.entries.filter((e) => e.kind === 'item').length).toBeGreaterThanOrEqual(3)
  })

  it('respects closed days', () => {
    const tue = plans.get('2027-11-02')!
    expect([...tue.entries.map((e) => e.key), ...tue.more.map((m) => m.id)]).not.toContain('closed-tue')
  })

  it('puts the themed bar at night and sunset photo spots at sunset', () => {
    const d = plans.get('2027-10-31')!
    expect(d.entries.find((e) => e.key === 'bar')?.slot).toBe('night')
    expect(d.entries.find((e) => e.key === 'view')?.slot).toBe('sunset')
  })

  it('does not repeat the same pick on the next day while alternatives exist', () => {
    const day1 = plans.get('2027-10-31')!.entries.filter((e) => e.kind === 'item').map((e) => e.key)
    const day2 = plans.get('2027-11-01')!.entries.filter((e) => e.kind === 'item').map((e) => e.key)
    expect(day1.filter((k) => day2.includes(k) && k.startsWith('filler'))).toEqual([])
  })

  it('skips planning around arrival and keeps the flight on the timeline', () => {
    const arrival = plans.get('2027-10-30')!
    expect(arrival.entries.find((e) => e.kind === 'flight')?.start).toBe(15 * 60 + 30)
    expect(arrival.entries.filter((e) => e.kind === 'item' && e.start < 18 * 60)).toEqual([])
  })

  it('excludes things marked done', () => {
    const p = planTrip(items, { starred: new Set(), done: new Set(['bar']) })
    for (const d of p.values()) expect(d.entries.some((e) => e.key === 'bar')).toBe(false)
  })
})

describe('planTrip long and far events', () => {
  const items = [
    item('expo', { kind: 'event', tags: ['anime'], best_time: 'afternoon', dates: [{ date: '2027-11-03', end_date: '2027-11-05', start: '10:00', end: '20:00' }] }),
    item('far1', { kind: 'event', tags: ['festival', 'day-trip'], dates: [{ date: '2027-11-04', start: '11:00', end: '13:00' }] }),
    item('far2', { kind: 'event', tags: ['festival', 'day-trip'], dates: [{ date: '2027-11-04', start: '15:00', end: '17:00' }] }),
    item('bar', { tags: ['themed-bar'], best_time: 'night' }),
  ]
  const plans = planTrip(items, { starred: new Set(), done: new Set() })

  it('slots an all-day exhibition instead of blocking the whole day', () => {
    const d = plans.get('2027-11-03')!.entries.filter((e) => e.kind === 'item')
    expect(d.find((e) => e.key === 'expo')).toMatchObject({ slot: 'afternoon', fixed: false })
    expect(d.some((e) => e.key === 'bar')).toBe(true)
  })

  it('schedules at most one day trip per day', () => {
    const d = plans.get('2027-11-04')!.entries.filter((e) => e.key.startsWith('far'))
    expect(d).toHaveLength(1)
  })
})

describe('planTrip short hops and your edits', () => {
  const day = '2027-10-31'
  // A morning pick in Shibuya, then two equal afternoon ideas: one next door, one in Akihabara.
  const items = [
    item('start', { tags: ['games'], best_time: 'morning', lat: 35.6595, lon: 139.7005 }),
    item('far', { best_time: 'afternoon', lat: 35.6984, lon: 139.7731 }),
    item('near', { best_time: 'afternoon', lat: 35.661, lon: 139.702 }),
  ]
  const afternoon = (p: ReturnType<typeof planTrip>) => p.get(day)!.entries.find((e) => e.slot === 'afternoon')

  it('prefers the nearer of two equal ideas and says how to get there', () => {
    expect(afternoon(planTrip(items.slice(1), prefs))?.key).toBe('far') // no previous pick: list order wins
    const e = afternoon(planTrip(items, prefs))!
    expect(e.key).toBe('near')
    expect(e.leg).toMatchObject({ mode: 'walk', min: 3 })
    expect(e.leg!.km).toBeCloseTo(0.2, 1)
    // A ride across town is a train with its IC fare, and the day adds them up.
    const far = planTrip([items[0], items[1]], prefs).get(day)!
    const ride = far.entries.find((x) => x.key === 'far')!.leg!
    expect(ride.mode).toBe('train')
    expect(ride.fare?.cur).toBe('JPY')
    expect(dayTravel(far.entries).fare?.amount).toBe(ride.fare!.amount)
  })

  it('cycles through the candidates on Swap', () => {
    const swap = (n: number) => afternoon(planTrip(items, prefs, undefined, { swap: { [`${day}|afternoon`]: n } }))?.key
    expect([swap(1), swap(2)]).toEqual(['far', 'near'])
  })

  it('takes a stop skipped once its time had come off the day and leaves the rest as it was', () => {
    const stops = (p: ReturnType<typeof planTrip>) => p.get(day)!.entries.filter((e) => e.kind === 'item').map((e) => [e.key, e.start, e.end])
    // A plain skip plans the day again: with no morning stop, the afternoon goes to list order.
    expect(afternoon(planTrip(items, prefs, undefined, { skip: { [day]: ['start'] } }))?.key).toBe('far')
    const p = planTrip(items, prefs, undefined, { passed: { [day]: ['start'] } })
    expect(stops(p)).toEqual(stops(planTrip(items, prefs)).filter(([k]) => k !== 'start'))
    expect(p.get(day)!.more.map((m) => m.id)).not.toContain('start')
  })

  it('leaves the time of a pinned stop skipped after the fact empty', () => {
    const pin = { near: { date: day, slot: 'afternoon' as Slot } }
    expect(afternoon(planTrip(items, prefs, undefined, { skip: { [day]: ['near'] } }))?.key).toBe('far')
    expect(afternoon(planTrip(items, prefs, undefined, { pin, passed: { [day]: ['near'] } }))).toBeUndefined()
  })

  it('drops a skipped idea from that day only', () => {
    const p = planTrip(items, prefs, undefined, { skip: { [day]: ['near'] } })
    expect(afternoon(p)?.key).toBe('far')
    expect(p.get(day)!.more.map((m) => m.id)).not.toContain('near')
    expect(p.get('2027-11-01')!.entries.some((e) => e.key === 'near')).toBe(true)
  })

  it('puts a pinned idea on its day and slot and nowhere else', () => {
    const p = planTrip(items, prefs, undefined, { pin: { near: { date: '2027-11-04', slot: 'evening' } } })
    expect(p.get('2027-11-04')!.entries.find((e) => e.key === 'near')).toMatchObject({ slot: 'evening', start: 1110, pinned: true })
    expect(p.get('2027-11-04')!.entries.find((e) => e.key === 'near')!.why).toContain('Pinned by you')
    for (const [date, d] of p) if (date !== '2027-11-04') expect(d.entries.some((e) => e.key === 'near'), date).toBe(false)
    expect(afternoon(p)?.key).toBe('far')
  })

  it('starts a pinned visit no earlier than opening and ends it by closing time', () => {
    const tower = item('tower', { hours: '10:00-22:00', duration_min: 120 })
    const pinned = (it: Item, date: string, slot: Slot) =>
      planTrip([it], prefs, undefined, { pin: { [it.id]: { date, slot } } }).get(date)!.entries.find((x) => x.key === it.id)
    expect(pinned(tower, '2027-11-02', 'morning')).toMatchObject({ start: 600, end: 720, pinned: true }) // opens at 10:00
    const early = item('early', { hours: '10:00-15:00', duration_min: 150 })
    expect(pinned(early, '2027-11-02', 'afternoon')).toMatchObject({ start: 780, end: 900 }) // closes at 15:00
    expect(pinned(early, '2027-11-02', 'afternoon')!.why).toEqual(['Pinned by you'])
  })

  it('keeps a pin when the place is shut then, or about to close, and says so', () => {
    const museum = item('museum', { hours: '10:00-19:00, closed Tuesdays', duration_min: 150 })
    const pinned = (date: string, slot: Slot) =>
      planTrip([museum], prefs, undefined, { pin: { museum: { date, slot } } }).get(date)!.entries.find((x) => x.key === 'museum')!
    for (const [date, slot, start] of [['2027-11-01', 'night', 1260], ['2027-11-01', 'evening', 1110], ['2027-11-02', 'afternoon', 780]] as const) {
      expect(pinned(date, slot), `${date} ${slot}`).toMatchObject({ start, end: start + 150, pinned: true })
      expect(pinned(date, slot).why, `${date} ${slot}`).toEqual(['Pinned by you', CLOSED_THEN])
    }
    expect(pinned('2027-11-01', 'afternoon').why).toEqual(['Pinned by you'])
  })

  it('leaves your own plans at the time you gave them', () => {
    const mine = item('custom-1', { kind: 'event', custom: true, only_dates: true, duration_min: 120, dates: [{ date: '2027-11-01', start: null, end: null }] })
    const e = planTrip([mine], prefs, undefined, { pin: { 'custom-1': { date: '2027-11-01', slot: 'night' } } }).get('2027-11-01')!.entries.find((x) => x.key === 'custom-1')!
    expect(e).toMatchObject({ start: 1260, end: 1380 })
    expect(e.why).not.toContain(CLOSED_THEN)
  })

  it('keeps a pinned short event at its real time', () => {
    const gig = item('gig', { kind: 'event', dates: [{ date: '2027-11-03', start: '19:00', end: '21:00' }] })
    const e = planTrip([gig], prefs, undefined, { pin: { gig: { date: '2027-11-03', slot: 'morning' } } }).get('2027-11-03')!.entries.find((x) => x.key === 'gig')
    expect(e).toMatchObject({ start: 1140, end: 1260, fixed: true, pinned: true })
  })
})

describe('planTrip pace', () => {
  const count = (p: ReturnType<typeof planTrip>, date = '2027-10-31') => p.get(date)!.entries.filter((e) => e.kind === 'item').length
  const fillers = Array.from({ length: 8 }, (_, i) => item('f' + i, { tags: ['shopping'] }))

  it('keeps three picks on a chill day', () => {
    const many = [...fillers, item('bar', { tags: ['themed-bar'], best_time: 'night' }), item('view', { tags: ['photography'], best_time: 'sunset' })]
    expect(count(planTrip(many, prefs))).toBeGreaterThan(3)
    expect(count(planTrip(many, prefs, undefined, { pace: { '2027-10-31': 'chill' } }))).toBe(3)
  })

  it('fills every slot on a packed day, even with ideas meant for another hour', () => {
    expect(count(planTrip(fillers, prefs))).toBe(2) // "any time" ideas only fit morning and afternoon
    expect(count(planTrip(fillers, prefs, undefined, { pace: { '2027-10-31': 'packed' } }))).toBe(5)
  })
})

describe('planTrip last trains', () => {
  const plans = planTrip([item('late', { tags: ['themed-bar'], best_time: 'night', duration_min: 240, hours: 'Daily 18:00-05:00' })], prefs)
  const marker = (date: string) => plans.get(date)!.entries.find((e) => e.key === 'last-train')

  it('marks last trains on Tokyo and Seoul nights out', () => {
    expect(marker('2027-10-31')).toMatchObject({ kind: 'note', start: 23 * 60 + 40 })
    expect(marker('2027-11-15')).toBeDefined()
    expect(marker('2027-10-28')).toBeUndefined() // Honolulu
    expect(marker('2027-11-20')).toBeUndefined() // leaving Seoul at 17:00
  })

  it('flags a pick that ends after 00:30', () => {
    expect(plans.get('2027-10-31')!.entries.find((e) => e.key === 'late')!.why).toContain('Taxi home')
  })
})

describe('planTrip slot shifting', () => {
  it('moves the night pick to after an evening event instead of dropping it', () => {
    const items = [
      item('show', { kind: 'event', tags: ['festival'], dates: [{ date: '2027-11-01', start: '18:00', end: '21:30' }] }),
      item('bar', { tags: ['themed-bar'], best_time: 'night', hours: '17:00-05:00' }),
    ]
    const d = planTrip(items, { starred: new Set(), done: new Set() }).get('2027-11-01')!
    expect(d.entries.find((e) => e.key === 'bar')).toMatchObject({ slot: 'night', start: 21 * 60 + 45 })
  })
})

describe('planTrip travel time', () => {
  const p = (id: string, lat: number, lon: number, over: Partial<Item> = {}) => item(id, { lat, lon, ...over })
  it('skips a fixed event you could not reach in time', () => {
    const items = [
      p('hakone', 35.2324, 139.1069, { kind: 'event', tags: ['festival'], dates: [{ date: '2027-11-02', start: '11:30', end: '14:50' }] }),
      p('shibuya', 35.6595, 139.7005, { kind: 'event', tags: ['culture-exchange'], dates: [{ date: '2027-11-02', start: '16:00', end: '18:00' }] }),
    ]
    const keys = planTrip(items, prefs).get('2027-11-02')!.entries.filter((e) => e.fixed && e.kind === 'item').map((e) => e.key)
    expect(keys).toHaveLength(1)
  })
  it('starts a slot pick late enough to get there', () => {
    const items = [
      p('far', 35.3192, 139.5467, { kind: 'event', tags: ['festival'], dates: [{ date: '2027-11-03', start: '10:00', end: '12:00' }] }), // Kamakura
      p('city', 35.6595, 139.7005, { tags: ['anime'], best_time: 'afternoon' }),
    ]
    const city = planTrip(items, prefs).get('2027-11-03')!.entries.find((e) => e.key === 'city')!
    expect(city.start).toBeGreaterThanOrEqual(12 * 60 + travelMin(items[0], items[1]))
  })
})

describe('planTrip review fixes', () => {
  it('keeps shifting a slot until it clears every fixed event, in any order', () => {
    const items = [
      // the 15:00 show scores higher, so it is placed before the 13:00 one
      item('late', { kind: 'event', tags: ['themed-bar', 'anime'], dates: [{ date: '2027-11-04', start: '15:00', end: '16:00' }] }),
      item('early', { kind: 'event', tags: ['shopping'], dates: [{ date: '2027-11-04', start: '13:00', end: '14:30' }] }),
      item('walk', { tags: ['culture'], best_time: 'afternoon', duration_min: 90 }),
    ]
    const d = planTrip(items, prefs).get('2027-11-04')!.entries.filter((e) => e.kind === 'item')
    const walk = d.find((e) => e.key === 'walk')
    for (const f of d.filter((e) => e.fixed)) if (walk) expect(walk.start < f.end && f.start < walk.end, `${f.key}`).toBe(false)
  })

  it('ignores a pin that falls outside the day\'s free window', () => {
    expect(slotsOn('2027-10-29')).toEqual(['sunrise']) // free only 06:00-08:30 before XX202: time for a sunrise shoot, no more
    expect(slotsOn('2027-11-20')).not.toContain('night') // free until 15:30, then back to Sam's
    const items = [item('museum', { tags: ['culture'], best_time: 'afternoon' })]
    const p = planTrip(items, prefs, new Map(), { pin: { museum: { date: '2027-11-20', slot: 'night' } } })
    expect(p.get('2027-11-20')!.entries.some((e) => e.key === 'museum')).toBe(false)
  })
})

describe('planTrip closing times', () => {
  const show = item('show', { kind: 'event', tags: ['festival'], dates: [{ date: '2027-11-01', start: '18:00', end: '21:30' }] })
  const night = (items: Item[]) => planTrip(items, prefs).get('2027-11-01')!.entries.find((e) => e.slot === 'night')

  it('ends a late visit at closing time instead of running past it', () => {
    const cafe = item('cafe', { tags: ['games'], best_time: 'evening', duration_min: 180, hours: 'Daily 13:00-23:00' })
    expect(night([show, cafe])).toMatchObject({ key: 'cafe', start: 21 * 60 + 45, end: 23 * 60 })
  })

  it('needs an hour before closing (or the whole visit when it is shorter)', () => {
    expect(night([show, item('cafe', { tags: ['games'], best_time: 'evening', duration_min: 180, hours: 'Daily 13:00-22:30' })])).toBeUndefined()
    expect(night([show, item('quick', { tags: ['games'], best_time: 'evening', duration_min: 30, hours: 'Daily 13:00-22:30' })]))
      .toMatchObject({ key: 'quick', start: 21 * 60 + 45, end: 22 * 60 + 15 })
  })

  it('assumes ordinary hours when an idea lists none, later for bars', () => {
    const shop = night([item('shop', { tags: ['shopping'], best_time: 'night', duration_min: 120 })])
    expect(shop).toMatchObject({ start: 21 * 60, end: 22 * 60 })
    expect(night([show, item('shop', { tags: ['shopping'], best_time: 'night', duration_min: 120 })])).toBeUndefined() // 21:45 is too late
    expect(night([item('bar', { tags: ['themed-bar'], best_time: 'night', duration_min: 120 })])).toMatchObject({ start: 21 * 60, end: 23 * 60 })
  })
})

describe('planTrip dated events', () => {
  const count = (p: ReturnType<typeof planTrip>, id: string) => [...p.values()].filter((d) => d.entries.some((e) => e.key === id)).length

  it('never starts before the listed start time', () => {
    const late = item('late', { kind: 'event', best_time: 'evening', duration_min: 120, dates: [{ date: '2027-11-01', start: '19:00', end: '23:30' }] })
    expect(planTrip([late], prefs).get('2027-11-01')!.entries.find((e) => e.key === 'late')).toMatchObject({ start: 19 * 60 })
  })

  it('plans a multi-day run or a recurring meetup once', () => {
    const run = item('run', { kind: 'event', best_time: 'evening', dates: [{ date: '2027-11-01', end_date: '2027-11-05', start: null, end: null }] })
    const meetup = item('meetup', { kind: 'event', best_time: 'evening', duration_min: 150,
      dates: [{ date: '2027-11-02', start: '19:00', end: null }, { date: '2027-11-09', start: '19:00', end: null }] })
    expect(count(planTrip([run], prefs), 'run')).toBe(1)
    const p = planTrip([meetup], prefs)
    expect(count(p, 'meetup')).toBe(1)
    expect(p.get('2027-11-02')!.entries.find((e) => e.key === 'meetup')).toMatchObject({ start: 19 * 60, fixed: true })
  })

  it('uses the idea\'s own length when an event lists no end time', () => {
    const social = item('social', { kind: 'event', duration_min: 150, dates: [{ date: '2027-11-03', start: '19:00', end: null }] })
    const at = (ov = {}) => planTrip([social], prefs, undefined, ov).get('2027-11-03')!.entries.find((e) => e.key === 'social')
    expect(at()).toMatchObject({ start: 19 * 60, end: 21 * 60 + 30, fixed: true })
    expect(at({ pin: { social: { date: '2027-11-03', slot: 'evening' } } })).toMatchObject({ start: 19 * 60, end: 21 * 60 + 30, pinned: true })
  })
})

describe('pins at the edge of the free window', () => {
  const late = item('late-show', { kind: 'event', city: 'honolulu', tags: ['nightlife'], only_dates: true,
    dates: [{ date: '2027-10-27', start: '21:00', end: '24:30' }] })
  const pin = (date: string) => planTrip([late], prefs, new Map(), { pin: { 'late-show': { date, slot: 'night' } } })
    .get(date)!.entries.find((e) => e.key === 'late-show')

  it('keeps a plan that starts inside the window with its real end', () => {
    expect(pin('2027-10-27')).toMatchObject({ start: 21 * 60, end: 24 * 60 + 30, pinned: true })
  })
})

describe('the light', () => {
  it('drops golden hour when an earlier event runs past sunset', () => {
    const film = item('film', { city: 'honolulu', kind: 'event', tags: ['anime'], dates: [{ date: '2027-10-27', start: '17:00', end: '19:00' }] })
    const view = item('view', { city: 'honolulu', tags: ['photography'], best_time: 'sunset' })
    expect(planTrip([film, view], prefs).get('2027-10-27')!.entries.some((x) => x.key === 'view')).toBe(false)
  })
})

describe('sunrise', () => {
  const dawn = item('dawn', { city: 'honolulu', tags: ['photography'], best_time: 'sunrise', hours: 'Open 24 hours', lat: 21.31, lon: -157.65 })
  it('plans a sunrise spot before dawn on a day you are free that early, and never on a later start', () => {
    expect(slotsOn('2027-10-28')[0]).toBe('sunrise')
    expect(slotsOn('2027-11-01')).not.toContain('sunrise') // Tokyo days start at 08:00, after sunrise
    const e = planTrip([dawn], prefs).get('2027-10-28')!.entries.find((x) => x.key === 'dawn')!
    expect(e.slot).toBe('sunrise')
    expect(e.start).toBeLessThan(6 * 60 + 33) // sunrise is 06:33
  })
})

describe('planning from where you stay', () => {
  const sam = { lat: 36.9908, lon: 127.0853, label: "Sam's place" }
  const seoul = (id: string, over: Partial<Item> = {}) =>
    item(id, { city: 'seoul', lat: 37.5563, lon: 126.9236, area: 'Hongdae', hours: '10:00-22:00', best_time: 'morning', ...over })
  const near = item('suwon', { city: 'seoul', lat: 37.2871, lon: 127.0119, area: 'Suwon', hours: '09:00-18:00', best_time: 'morning' })
  const day = (items: Item[], date = '2027-11-15') => planTrip(items, prefs, new Map(), {}, { seoul: sam }).get(date)!.entries
  // A day you fly in: landing at Incheon at 15:20, free from 18:00.
  const LANDING = { days: [{ date: '2027-11-15', city: 'seoul' as const, free: ['18:00', '26:00'] as [string, string] }],
    flights: [{ id: 'in', code: 'X1', airline: '', from: 'NRT', to: 'ICN', depart: '2027-11-15T12:30:00+09:00', arrive: '2027-11-15T15:20:00+09:00' }] }
  const landing = (items: Item[], bases: { seoul?: typeof sam } = { seoul: sam }) => planTrip(items, prefs, new Map(), {}, bases, [], LANDING).get('2027-11-15')!.entries

  it('leaves time to get to the first stop, says when to leave, and warns about the last train home', () => {
    const e = day([seoul('hongdae')])
    const first = e.find((x) => x.key === 'hongdae')!
    const leave = e.find((x) => x.key === 'home-leave')!
    expect(first.start).toBeGreaterThanOrEqual(8 * 60 + travelMin({ ...sam, area: null }, first.item)) // free from 08:00
    expect(leave.start).toBe(first.start - travelMin({ ...sam, area: null }, first.item))
    expect(leave.label).toContain("Leave Sam's place (about 1 h")
    expect(e.find((x) => x.key === 'last-train')!.label).toBe('Last trains to Pyeongtaek soon')
  })

  it('still times a long outing from the bed you come back to', () => {
    const busan = item('busan', { city: 'seoul', lat: 35.1796, lon: 129.0756, area: 'Busan', hours: '10:00-18:00', duration_min: 120 })
    const e = planTrip([busan], prefs, new Map(), { pin: { busan: { date: '2027-11-18', slot: 'morning' } } }, { seoul: sam }).get('2027-11-18')!.entries
    const visit = e.find((x) => x.key === 'busan')!, leave = e.find((x) => x.key === 'home-leave')!
    expect(leave.start).toBe(visit.start - travelMin({ ...sam, area: null }, visit.item))
    expect(visit.start - leave.start).toBeGreaterThan(300)
  })

  it('rides home by taxi once the trains have stopped, with no train fare', () => {
    // A Shinjuku bar until 01:00, staying in Ginza: Tokyo's trains stop about 00:30.
    const bar = item('bar', { tags: ['nightlife'], best_time: 'night', hours: '20:00-05:00', duration_min: 240, lat: 35.6938, lon: 139.7034 })
    const ginza = { lat: 35.672, lon: 139.778, label: 'Apartment' }
    const back = planTrip([bar], prefs, new Map(), {}, { tokyo: ginza }).get('2027-11-04')!.entries.find((x) => x.key === 'home-back')!
    expect(back.leg).toMatchObject({ mode: 'taxi' })
    expect(back.leg!.fare).toBeUndefined()
  })

  it('keeps the evening you land near where you sleep', () => {
    // In at Incheon 15:20, free from 18:00 at Sam's in Pyeongtaek. A Seoul show is 1 h 45 min away.
    const show = seoul('musical', { kind: 'event', best_time: 'evening', dates: [{ date: '2027-11-15', start: '20:00', end: '22:00' }] })
    const pocha = item('pocha', { city: 'seoul', lat: 37.0739, lon: 127.0597, area: 'Songtan', tags: ['nightlife'], best_time: 'night', hours: '18:00-02:00' })
    expect(landing([show, pocha]).filter((x) => x.kind === 'item' && !x.item!.flight).map((x) => x.key)).toEqual(['pocha'])
    // Any other evening the same show is fine.
    expect(day([show], '2027-11-15').some((x) => x.key === 'musical')).toBe(true)
  })

  it('starts the day at the stay you woke up in and ends it at the one you sleep in', () => {
    const hotel = (name: string, lat: number, lon: number, check_in: string, check_out: string): Stay =>
      ({ city: 'tokyo', lat, lon, label: 'Hotel', name, check_in, check_out })
    const ginza = { lat: 35.672, lon: 139.778, area: null }, shinagawa = { lat: 35.628, lon: 139.741, area: null }
    const stays = [hotel('Ginza', ginza.lat, ginza.lon, '2027-10-30', '2027-11-04'), hotel('Shinagawa', shinagawa.lat, shinagawa.lon, '2027-11-04', '2027-11-06')]
    const asakusa = item('asakusa', { city: 'tokyo', lat: 35.7148, lon: 139.7967, area: 'Asakusa', hours: '09:00-17:00', best_time: 'morning' })
    const plan = planTrip([asakusa], prefs, new Map(), {}, {}, stays)
    const move = plan.get('2027-11-04')!.entries, first = move.find((x) => x.key === 'asakusa')!
    const leave = move.find((x) => x.key === 'home-leave')!, back = move.find((x) => x.key === 'home-back')!
    expect(leave.start).toBe(first.start - travelMin(ginza, first.item)) // checking out of Ginza
    expect(back.label).toMatch(/^To Shinagawa \(about /)
    expect([back.start, back.end]).toEqual([first.end, first.end + travelMin(first.item, shinagawa)])
    expect(plan.get('2027-11-02')!.entries.find((x) => x.key === 'home-back')!.label).toMatch(/^Back to Hotel/)
  })

  it('leaves out a stop you could not get back from before the day ends', () => {
    // Oahu days end at 23:00; from Kaena Point an evening stop is too far to drive back to Waikiki in time.
    const waikiki = { lat: 21.2747, lon: -157.8239, label: 'Hotel' }
    const late = item('late', { city: 'honolulu', lat: 21.5752, lon: -158.2794, area: 'Kaena Point', hours: '21:00-22:45', best_time: 'night' })
    expect(planTrip([late], prefs, new Map(), {}, { honolulu: waikiki }).get('2027-10-28')!.entries.some((x) => x.key === 'late')).toBe(false)
    expect(planTrip([late], prefs, new Map(), {}, {}).get('2027-10-28')!.entries.some((x) => x.key === 'late')).toBe(true) // no stay known: nothing to get back to
  })

  it('has no last-train row on a day near the stay', () => {
    expect(day([near]).some((x) => x.key === 'last-train')).toBe(false)
  })

  it('on the day you land, skips a Seoul event you could not reach from the stay in time', () => {
    const meetup = seoul('meetup', { kind: 'event', tags: ['culture-exchange'], dates: [{ date: '2027-11-15', start: '19:00', end: '21:00' }] })
    expect(landing([meetup]).some((x) => x.key === 'meetup')).toBe(false) // free from 18:00 at Sam's, Hongdae is ~1.5 h away
    expect(landing([meetup], {}).some((x) => x.key === 'meetup')).toBe(true) // no stay set: planned
  })

  it('on the day you fly out, gets you back to the stay before leaving for the airport', () => {
    const e = day([seoul('palace', { best_time: 'afternoon', hours: '09:00-18:00' }), item('market', { city: 'seoul', lat: 37.0745, lon: 127.0565, area: 'Songtan', best_time: 'afternoon', hours: '09:00-18:00' })], '2027-11-20')
    const picks = e.filter((x) => x.kind === 'item' && !x.item!.flight)
    for (const p of picks) expect(p.end + travelMin({ ...sam, area: null }, p.item)).toBeLessThanOrEqual(15 * 60 + 30)
  })

  it('keeps the city last trains when the stay is in town', () => {
    const e = planTrip([seoul('hongdae')], prefs, new Map(), {}, { seoul: { lat: 37.556, lon: 126.92, label: 'Hotel' } }).get('2027-11-15')!.entries
    expect(e.find((x) => x.key === 'last-train')).toMatchObject({ start: 23 * 60 + 40, label: 'Last trains soon' })
  })

  it('prefers a first stop near the stay when ideas are otherwise equal', () => {
    const first = (items: Item[]) => day(items).filter((x) => x.kind === 'item')[0]?.key
    const songtan = item('songtan', { city: 'seoul', lat: 37.0745, lon: 127.0565, area: 'Songtan', hours: '09:00-18:00', best_time: 'morning' })
    expect(first([seoul('hongdae'), songtan])).toBe('songtan')
  })
})

// A restaurant: first tag food, then what it serves.
const eat = (id: string, kind?: string, over: Partial<Item> = {}) =>
  item(id, { tags: kind ? ['food', kind] : ['food'], duration_min: 60, hours: '09:00-23:00', ...over })
const isMeal = (slot?: Slot) => slot === 'lunch' || slot === 'dinner'

// Restaurants are planned once in the trip, so these look at the first Tokyo days.
describe('meals', () => {
  const date = '2027-10-31'
  const ideas = [item('museum', { tags: ['culture'], best_time: 'morning' }), item('arcade', { tags: ['games'], best_time: 'afternoon' }),
    item('view', { tags: ['photography'], best_time: 'sunset' }), item('cafe', { tags: ['anime'], best_time: 'evening' }),
    item('bar', { tags: ['themed-bar'], best_time: 'night', hours: '17:00-05:00' })]
  const restaurants = Array.from({ length: 6 }, (_, i) => eat('eat' + i))
  const picks = (items: Item[], ov: Overrides = {}, on = date) => planTrip(items, prefs, undefined, ov).get(on)!.entries.filter((e) => e.kind === 'item')

  it('has lunch and dinner slots', () => {
    expect(slotsOn(date)).toEqual(['breakfast', 'morning', 'lunch', 'afternoon', 'snack', 'sunset', 'dinner', 'evening', 'night'])
    expect([SLOT_LABEL.lunch, SLOT_LABEL.dinner]).toEqual(['Lunch', 'Dinner'])
    expect(slotsOn('2027-10-30')).toEqual(['dinner', 'evening', 'night']) // free from 18:00
  })

  it('plans lunch at about noon and dinner at about 18:30, at restaurants only', () => {
    const e = picks([...ideas, ...restaurants])
    expect(e.find((x) => x.slot === 'lunch')).toMatchObject({ start: 12 * 60 })
    expect(e.find((x) => x.slot === 'dinner')).toMatchObject({ start: 18 * 60 + 30 })
    expect(e.find((x) => x.slot === 'evening')!.start).toBeGreaterThanOrEqual(19 * 60 + 30) // after dinner
    for (const x of e) expect(x.item!.tags[0] === 'food', `${x.key} at ${x.slot}`).toBe(isMeal(x.slot))
  })

  it('keeps restaurants out of other slots, except a late one at night', () => {
    const late = eat('izakaya', undefined, { best_time: 'night', hours: '17:00-02:00' })
    const e = picks([...restaurants, late], {}, '2027-10-30')
    expect(e.filter((x) => !isMeal(x.slot)).map((x) => [x.key, x.slot])).toEqual([['izakaya', 'night']])
  })

  it('plans a meal when it is open, at the window that fits', () => {
    const lunchOnly = eat('soba', undefined, { hours: '11:00-14:30, closed Sundays' })
    expect(picks([lunchOnly]).some((x) => x.key === 'soba')).toBe(false) // Oct 31 is a Sunday
    expect(picks([lunchOnly], {}, '2027-11-01').find((x) => x.key === 'soba')?.slot).toBe('lunch')
    const split = eat('sushi', 'sushi', { hours: '11:30-14:00, 17:00-22:00', closed_dates: ['2027-10-30'] })
    // A hike takes the time it takes (other visits end by 11:45 for lunch), so lunch would start at 13:30, too close to 14:00.
    expect(picks([split, item('long', { tags: ['hiking'], best_time: 'morning', duration_min: 225 })]).map((x) => [x.key, x.slot]))
      .toEqual([['long', 'morning'], ['sushi', 'dinner']])
    expect(picks([split, item('museum', { tags: ['culture'], best_time: 'morning', duration_min: 225 })]).map((x) => [x.key, x.slot, x.end]))
      .toEqual([['museum', 'morning', 11 * 60 + 45], ['sushi', 'lunch', expect.any(Number)]])
  })

  it('picks a restaurant near the stops around it', () => {
    const shibuya = { lat: 35.6595, lon: 139.7005 }, asakusa = { lat: 35.7148, lon: 139.7967 }
    // The day you land: dinner is the first stop, and a show in Asakusa comes after it.
    const show = item('show', { kind: 'event', tags: ['festival'], ...asakusa, dates: [{ date: '2027-10-30', start: '20:30', end: '22:00' }] })
    const dinner = (items: Item[]) => picks(items, {}, '2027-10-30').find((x) => x.slot === 'dinner')?.key
    expect(dinner([eat('near-shibuya', undefined, shibuya), eat('near-asakusa', undefined, asakusa)])).toBe('near-shibuya') // list order
    expect(dinner([eat('near-shibuya', undefined, shibuya), eat('near-asakusa', undefined, asakusa), show])).toBe('near-asakusa')
  })

  it('moves a meal earlier to end in time for an event, but not before 11:00 or 17:00', () => {
    // Plenty of restaurants where the event is, on a free day.
    const spot = { lat: 35.6595, lon: 139.7005 }, on = '2027-11-01'
    const eats = Array.from({ length: 80 }, (_, i) => eat('e' + i, undefined, spot))
    const meal = (slot: Slot, start: string, end: string) => {
      const ev = item('ev', { kind: 'event', tags: ['festival'], ...spot, dates: [{ date: on, start, end }] })
      const m = picks([...eats, ev], {}, on).find((x) => x.slot === slot)
      return m && [m.start, m.end]
    }
    expect(meal('dinner', '19:00', '21:00')).toEqual([18 * 60, 19 * 60])
    expect(meal('dinner', '19:15', '21:00')).toEqual([18 * 60 + 15, 19 * 60 + 15])
    expect(meal('dinner', '18:00', '21:30')).toEqual([17 * 60, 18 * 60])
    expect(meal('lunch', '12:45', '14:00')).toEqual([11 * 60 + 45, 12 * 60 + 45])
    expect(meal('lunch', '11:30', '14:30')).toBeUndefined() // no hour for it after 11:00
  })

  it('keeps meals on a chill day, besides its three picks', () => {
    const e = picks([...ideas, ...restaurants], { pace: { [date]: 'chill' } })
    expect(e.filter((x) => !isMeal(x.slot))).toHaveLength(3)
    expect(e.filter((x) => isMeal(x.slot)).map((x) => x.slot)).toEqual(['lunch', 'dinner'])
  })

  it('plans breakfast and an afternoon snack only at places tagged for them', () => {
    const breakfast = eat('kissa', 'breakfast', { hours: '07:00-11:00', best_time: 'morning', duration_min: 45 })
    const taiyaki = eat('taiyaki', 'snack', { hours: '10:00-19:00', best_time: 'afternoon', duration_min: 30 })
    const e = picks([...ideas, ...restaurants, breakfast, taiyaki])
    expect(e.find((x) => x.slot === 'breakfast')).toMatchObject({ key: 'kissa', start: 8 * 60 + 30 })
    const snack = e.find((x) => x.slot === 'snack')!
    expect(snack.key).toBe('taiyaki')
    // Never on top of another stop: it goes in a gap, here after the golden-hour pick.
    for (const x of e) if (x !== snack) expect(x.start < snack.end && snack.start < x.end, `${x.key} vs taiyaki`).toBe(false)
    expect(e.filter((x) => x.key === 'kissa' || x.key === 'taiyaki').map((x) => x.slot)).toEqual(['breakfast', 'snack'])
    // Ordinary restaurants stay out of breakfast and the snack, and a snack place isn't lunch.
    expect(picks([...ideas, ...restaurants]).some((x) => x.slot === 'breakfast' || x.slot === 'snack')).toBe(false)
    expect(picks([taiyaki]).map((x) => x.slot)).toEqual(['snack'])
  })

  it('keeps dinner when an evening event is open much longer than the visit', () => {
    // A night garden open 17:30-21:00 for a 90-minute walk: dinner first, then the garden.
    const garden = item('garden', { kind: 'event', tags: ['nature'], best_time: 'evening', duration_min: 90, dates: [{ date, start: '17:30', end: '21:00' }] })
    const e = picks([garden, ...restaurants])
    expect(e.find((x) => x.slot === 'dinner')).toMatchObject({ start: 18 * 60 + 30 })
    const g = e.find((x) => x.key === 'garden')!
    expect(g.fixed).toBe(false)
    expect(g.start).toBeGreaterThanOrEqual(19 * 60 + 30)
    expect(g.end).toBeLessThanOrEqual(21 * 60)
  })

  it('keeps breakfast on a chill day and lets the snack go', () => {
    const breakfast = eat('kissa', 'breakfast', { hours: '07:00-11:00', best_time: 'morning', duration_min: 45 })
    const taiyaki = eat('taiyaki', 'snack', { hours: '10:00-19:00', best_time: 'afternoon', duration_min: 30 })
    const e = picks([...ideas, ...restaurants, breakfast, taiyaki], { pace: { [date]: 'chill' } })
    expect(e.some((x) => x.key === 'kissa')).toBe(true)
    expect(e.filter((x) => !isMeal(x.slot) && x.slot !== 'breakfast')).toHaveLength(3)
  })

  it('never puts anything but a restaurant in a meal slot, even on a packed day', () => {
    const fillers = Array.from({ length: 8 }, (_, i) => item('f' + i, { tags: ['shopping'] }))
    expect(picks(fillers, { pace: { [date]: 'packed' } }).filter((x) => isMeal(x.slot))).toEqual([])
  })

  it('keeps only dinner on a day trip', () => {
    const hike = item('hike', { tags: ['hiking', 'day-trip'], best_time: 'morning', duration_min: 420 })
    expect(picks([hike, ...restaurants]).map((x) => x.slot)).toEqual(['morning', 'dinner'])
  })
})

describe('food love and variety', () => {
  const restaurants = [
    ...Array.from({ length: 12 }, (_, i) => eat('ramen' + i, 'ramen')),
    ...Array.from({ length: 12 }, (_, i) => eat('sushi' + i, 'sushi')),
    ...['culture', 'nightlife', 'photography', 'shopping'].flatMap((k) => Array.from({ length: 6 }, (_, i) => eat(`${k}${i}`, k))),
  ]
  const plans = planTrip(restaurants, prefs)
  const week = DAYS.filter((d) => d.date >= '2027-11-01' && d.date <= '2027-11-07')
  const meals = (date: string) => plans.get(date)!.entries.filter((e) => isMeal(e.slot)).map((e) => e.item!.tags[1])

  it('has ramen and sushi several times a week, but not every day', () => {
    for (const kind of ['ramen', 'sushi']) {
      const days = week.filter((d) => meals(d.date).includes(kind)).length
      expect(days, kind).toBeGreaterThanOrEqual(3)
      expect(days, kind).toBeLessThan(week.length)
    }
  })

  it('never has the same kind of food at both meals, and rotates the rest', () => {
    for (const d of week) expect(new Set(meals(d.date)).size, `${meals(d.date)} on ${d.date}`).toBe(2)
    const others = new Set(week.flatMap((d) => meals(d.date)).filter((k) => k !== 'ramen' && k !== 'sushi'))
    expect(others.size).toBeGreaterThanOrEqual(2)
  })
})

describe('themes', () => {
  const bars = Array.from({ length: 5 }, (_, i) => item('succubus' + i, { tags: ['themed-bar', 'nightlife'], best_time: 'night', theme: 'succubus', hours: 'Daily 17:00-05:00' }))
  const nights = Array.from({ length: 25 }, (_, i) => item('night' + i, { tags: ['nightlife', 'culture'], best_time: 'night', hours: 'Daily 17:00-05:00' }))
  const days = (p: ReturnType<typeof planTrip>) => [...p].filter(([, d]) => d.entries.some((e) => e.item?.theme === 'succubus')).map(([date]) => date)

  it('plans a theme on one day when other nights are nearly as good', () => {
    expect(days(planTrip([...bars, ...nights], prefs))).toHaveLength(1)
  })

  it('takes a second day only when the theme is clearly better, and never a third', () => {
    const fans = { starred: new Set(bars.map((b) => b.id)), done: new Set<string>() }
    expect(days(planTrip([...bars, ...nights], fans))).toHaveLength(2)
    expect(days(planTrip(bars, prefs))).toHaveLength(2) // nothing else to do at night
  })

  it('never plans a theme twice in one day', () => {
    const evening = bars.map((b) => ({ ...b, id: b.id + '-early', best_time: 'evening' as const }))
    for (const [date, d] of planTrip([...bars, ...evening], prefs))
      expect(d.entries.filter((e) => e.item?.theme).length, date).toBeLessThanOrEqual(1)
  })

  it('counts your pins toward the two days', () => {
    const pin = { succubus0: { date: '2027-11-04', slot: 'night' as const }, succubus1: { date: '2027-11-05', slot: 'night' as const } }
    expect(days(planTrip(bars, prefs, undefined, { pin }))).toEqual(['2027-11-04', '2027-11-05'])
  })
})

describe('golden hour', () => {
  it('adds morning and evening golden hour rows beside sunrise and sunset', () => {
    const d = planTrip([], prefs).get('2027-11-03')!
    const keys = d.entries.map((e) => e.key)
    expect(keys).toEqual(['sunrise', 'golden-am', 'golden-pm', 'sunset', 'last-train'].filter((k) => k !== 'last-train' || keys.includes(k)))
    const { sunrise, sunset } = d.sun
    expect(d.entries[1]).toMatchObject({ kind: 'sun', start: sunrise, end: sunrise + 60, label: `Golden hour until ${fmt12(sunrise + 60)}` })
    expect(d.entries[2]).toMatchObject({ kind: 'sun', start: sunset - 60, end: sunset, label: `Golden hour until ${fmt12(sunset)}` })
    expect(d.entries[2].label).toMatch(/^Golden hour until 4:\d\d PM$/) // Tokyo sunset in November
  })

  it('shows the golden hour before the photo spot planned for it', () => {
    const keys = planTrip([item('view', { tags: ['photography'], best_time: 'sunset' })], prefs).get('2027-11-03')!.entries.map((e) => e.key)
    expect(keys.indexOf('golden-pm')).toBe(keys.indexOf('view') - 1)
  })
})

describe('pins from friends and split hours', () => {
  it('says who added a pin to the group plan', () => {
    const p = planTrip([item('a'), item('b')], prefs, undefined, { pin: { a: { date: '2027-11-04', slot: 'morning', by: 'jordan' }, b: { date: '2027-11-04', slot: 'afternoon' } } })
    const e = p.get('2027-11-04')!.entries
    expect(e.find((x) => x.key === 'a')).toMatchObject({ by: 'jordan', pinned: true, why: ['Added by Jordan'] })
    expect(e.find((x) => x.key === 'b')!.by).toBeUndefined()
    expect(e.find((x) => x.key === 'b')!.why).toEqual(['Pinned by you'])
  })

  it('puts a pinned visit in the window of its split hours that fits', () => {
    const sushi = eat('sushi', 'sushi', { hours: '11:30-14:00, 17:00-22:00', duration_min: 90 })
    const at = (slot: Slot) => planTrip([sushi], prefs, undefined, { pin: { sushi: { date: '2027-11-04', slot } } }).get('2027-11-04')!.entries.find((x) => x.key === 'sushi')!
    expect(at('morning')).toMatchObject({ start: 11 * 60 + 30, end: 13 * 60 })
    expect(at('afternoon')).toMatchObject({ start: 13 * 60, end: 14 * 60 }) // until lunch closes
    expect(at('sunset')).toMatchObject({ start: 17 * 60, end: 18 * 60 + 30 }) // shut at 15:45, so from when dinner opens
    expect(at('dinner')).toMatchObject({ start: 18 * 60 + 30, end: 20 * 60 })
    for (const s of ['morning', 'afternoon', 'sunset', 'dinner'] as const) expect(at(s).why).not.toContain(CLOSED_THEN)
  })
})
