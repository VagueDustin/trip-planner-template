import { describe, expect, it } from 'vitest'
import { setTrip, TRIP, tripFor } from '../data/trip'
import type { Item } from '../data/types'
import type { DayPlan, Entry } from '../lib/plan'
import { agenda, endsLabel, fromDate, hasTag, isFandom, isOver, spanLabel } from './ExploreView'
import { dayStops, inView, itemsFC, nearestCity } from './MapView'
import { buildStay, directionsFor } from './NearbyView'

const item = (over: Partial<Item>): Item => ({
  id: 'x', kind: 'event', title: 'Thing', city: 'tokyo', lat: 35.69, lon: 139.7, tags: ['culture'], summary: '', dates: [],
  confidence: 'verified', ...over,
})

describe('Collabs and fandom', () => {
  it('matches anime and games tags and collab words, not any cafe or exhibition', () => {
    expect(isFandom(item({ tags: ['anime'] }))).toBe(true)
    expect(isFandom(item({ tags: ['shopping'], title: 'Retro Sofubi Pop-Up Store' }))).toBe(true)
    expect(isFandom(item({ tags: ['games'] }))).toBe(true)
    expect(isFandom(item({ summary: 'An Arknights: Endfield collaboration' }))).toBe(true)
    expect(isFandom(item({ tags: ['food'], title: 'Seoul International Cafe Show' }))).toBe(false)
    expect(isFandom(item({ tags: ['nature'], title: 'Chrysanthemum Exhibition' }))).toBe(false)
    expect(hasTag(item({ tags: ['anime'] }), 'fandom')).toBe(true)
    expect(hasTag(item({ tags: ['anime'] }), 'games')).toBe(false)
  })
})

describe('event dates', () => {
  it('starts from today, or the day you reach that city', () => {
    expect(fromDate('seoul', '2027-11-01')).toBe('2027-11-14')
    expect(fromDate('tokyo', '2027-11-01')).toBe('2027-11-01')
    expect(fromDate('tokyo', '2027-10-23')).toBe('2027-10-30')
  })

  it('labels the dates still ahead', () => {
    const from = '2027-11-01'
    expect(spanLabel(item({ dates: [{ date: '2027-11-02', start: '12:00', end: null }] }), from)).toBe('Nov 2')
    expect(spanLabel(item({ dates: [{ date: '2027-11-06', end_date: '2027-11-11', start: null, end: null }] }), from)).toBe('Nov 6 - 11')
    expect(spanLabel(item({ dates: [{ date: '2027-10-30', end_date: '2027-11-11', start: null, end: null }] }), from)).toBe('to Nov 11')
    expect(spanLabel(item({ dates: [{ date: '2027-11-29', end_date: '2027-12-01', start: null, end: null }] }), from)).toBe('Nov 29 - Dec 1')
    expect(spanLabel(item({ dates: [{ date: '2027-11-03', start: null, end: null }, { date: '2027-11-10', start: null, end: null }] }), from)).toBe('Nov 3 +1')
    expect(spanLabel(item({ dates: [{ date: '2027-10-31', start: null, end: null }] }), from)).toBe('Ended')
  })

  it('knows when an event is over (places with highlight dates never are)', () => {
    const dates = [{ date: '2027-10-31', start: null, end: null }]
    expect(isOver(item({ dates }), '2027-11-01')).toBe(true)
    expect(isOver(item({ dates }), '2027-10-31')).toBe(false)
    expect(isOver(item({ kind: 'place', dates }), '2027-11-01')).toBe(false)
    expect(isOver(item({ kind: 'place', only_dates: true, dates }), '2027-11-01')).toBe(true)
  })

  it('says a run ends soon within 2 days of today, or lasts your whole stay', () => {
    expect(endsLabel('2027-11-03', '2027-11-01', 'tokyo')).toBe('soon')
    expect(endsLabel('2027-11-04', '2027-11-01', 'tokyo')).toBe('Nov 4')
    // The research cuts runs off at the stay, so an end on or after your last Tokyo day (Nov 8) isn't a real end.
    expect(endsLabel('2027-11-11', '2027-11-01', 'tokyo')).toBe('stay')
    expect(endsLabel('2027-11-12', '2027-11-10', 'tokyo')).toBe('stay')
    expect(endsLabel('2027-11-20', '2027-11-12', 'seoul')).toBe('stay')
    expect(endsLabel('2027-11-14', '2027-11-12', 'seoul')).toBe('soon')
  })

  it("works for a city the trip on screen has no day in (Jordan's: Tokyo only)", () => {
    const was = TRIP
    try {
      setTrip(tripFor('jordan'))
      expect(fromDate('seoul', '2027-11-01')).toBe('2027-11-01')
      expect(fromDate('honolulu', '2027-10-23')).toBe('2027-10-23')
      expect(endsLabel('2027-11-20', '2027-11-12', 'seoul')).toBe('Nov 20')
    } finally { setTrip(was) }
  })

  it('builds the agenda: runs covering today, the rest by date and time, nothing past', () => {
    const run = item({ id: 'run', title: 'Run', dates: [{ date: '2027-10-30', end_date: '2027-11-07', start: null, end: null }] })
    const runToday = item({ id: 'run2', title: 'Starts today', dates: [{ date: '2027-11-01', end_date: '2027-11-03', start: null, end: null }] })
    const later = item({ id: 'later', title: 'Later run', dates: [{ date: '2027-11-04', end_date: '2027-11-06', start: '10:00', end: null }] })
    const past = item({ id: 'past', dates: [{ date: '2027-10-31', start: '19:00', end: null }] })
    const weekly = item({ id: 'weekly', title: 'Weekly', dates: [{ date: '2027-11-01', start: '19:15', end: null }, { date: '2027-11-08', start: '19:15', end: null }] })
    const early = item({ id: 'early', title: 'Early', dates: [{ date: '2027-11-01', start: '9:00', end: null }] })
    const allDay = item({ id: 'allday', title: 'All day', dates: [{ date: '2027-11-01', start: null, end: null }] })
    const a = agenda([run, runToday, later, past, weekly, early, allDay], '2027-11-01')
    expect(a.running.map((r) => r.item.id)).toEqual(['run2', 'run'])
    expect(a.days.map(([d]) => d)).toEqual(['2027-11-01', '2027-11-04', '2027-11-08'])
    expect(a.days[0][1].map((r) => r.item.id)).toEqual(['allday', 'early', 'weekly'])
    expect(a.days[1][1][0]).toMatchObject({ item: later, end: '2027-11-06' })
  })
})

describe('your stay', () => {
  it('needs a position', () => {
    expect(() => buildStay({ name: 'Hotel' })).toThrow(/Set where it is/)
  })

  it('trims, caps and drops empty fields', () => {
    const b = buildStay({ lat: 35.69, lon: 139.7, label: ' Near Shinjuku ', name: '  Hotel   Gracery ', name_local: '', phone: ' +81 3-6833-2489 ',
      address_local: 'x'.repeat(300), check_in: '2027-10-30', check_out: '2027-11-12' })
    expect(b).toEqual({ lat: 35.69, lon: 139.7, label: 'Near Shinjuku', name: 'Hotel Gracery', phone: '+81 3-6833-2489',
      address_local: 'x'.repeat(160), check_in: '2027-10-30', check_out: '2027-11-12' })
    expect(buildStay({ lat: 1, lon: 2 }).label).toBe('Your stay')
  })

  it('rejects a bad phone number and check-out before check-in', () => {
    expect(() => buildStay({ lat: 1, lon: 2, phone: 'call me' })).toThrow(/phone/)
    expect(() => buildStay({ lat: 1, lon: 2, check_in: '2027-11-12', check_out: '2027-11-12' })).toThrow(/after check-in/)
    expect(() => buildStay({ lat: 1, lon: 2, check_in: 'Oct 31' })).toThrow(/Dates look like/)
  })
})

describe('directions', () => {
  it('uses Naver Map in Seoul and Google elsewhere, walking for a short walk', () => {
    expect(directionsFor(item({ city: 'seoul', lat: 37.5, lon: 127 }), 'seoul')).toMatchObject({ label: 'Naver Map', href: expect.stringMatching(/^https:\/\/map\.naver\.com\//) })
    expect(directionsFor(item({ lat: 35.6, lon: 139.7 }), 'tokyo', 10).href).toContain('travelmode=walking')
    expect(directionsFor(item({ lat: 35.6, lon: 139.7 }), 'tokyo', 40).href).toContain('travelmode=transit')
    expect(directionsFor(item({ lat: 21.6, lon: -158.1 }), 'honolulu', 40).href).toContain('travelmode=driving')
    expect(directionsFor(item({ lat: 21.6, lon: -158.1 }), 'honolulu', 10).href).toContain('travelmode=walking')
    expect(directionsFor(item({ lat: null, lon: null }), 'tokyo').label).toBe('Google Maps')
  })

  it('walks with Naver only for a short walk, otherwise transit', () => {
    const seoul = item({ city: 'seoul', lat: 37.5, lon: 127 })
    expect(directionsFor(seoul, 'seoul', 10).href).toMatch(/\/walk$/)
    expect(directionsFor(seoul, 'seoul', 40).href).toMatch(/\/transit$/)
    expect(directionsFor(seoul, 'seoul').href).toMatch(/\/transit$/)
    expect(directionsFor(item({ city: 'seoul', lat: null, lon: null }), 'seoul').href).toMatch(/^https:\/\/map\.naver\.com\/p\/search\//)
  })
})

describe('map helpers', () => {
  const a = item({ id: 'a', lat: 35.69, lon: 139.70, tags: ['anime'] })
  const b = item({ id: 'b', lat: 35.70, lon: 139.75, tags: ['nature'] })
  const mine = item({ id: 'custom-1', lat: 35.71, lon: 139.71, tags: ['culture'], custom: true })
  const far = item({ id: 'far', lat: 37.56, lon: 126.97, city: 'seoul' })
  const nowhere = item({ id: 'nowhere', lat: null, lon: null })

  it('pins ideas by tag and always your own plans, marked as yours', () => {
    const fc = itemsFC([a, b, mine, nowhere], 'anime', new Set(['a']))
    expect(fc.features.map((f) => f.properties!.id)).toEqual(['a', 'custom-1'])
    expect(fc.features[0].properties).toMatchObject({ star: 1, mine: 0 })
    expect(fc.features[1].properties).toMatchObject({ mine: 1 })
  })

  it('lists ideas in view, nearest the centre first', () => {
    const box: [[number, number], [number, number]] = [[139.6, 35.6], [139.8, 35.8]]
    expect(inView([b, a, mine, far, nowhere], box, [139.70, 35.69], null).map((i) => i.id)).toEqual(['a', 'custom-1', 'b'])
    expect(inView([b, a, mine], box, [139.75, 35.70], null, 1).map((i) => i.id)).toEqual(['b'])
    expect(inView([b, a], box, [139.70, 35.69], 'nature').map((i) => i.id)).toEqual(['b'])
  })

  it('knows which city the map is looking at', () => {
    expect(nearestCity(139.7, 35.69)).toBe('tokyo')
    expect(nearestCity(126.98, 37.57)).toBe('seoul')
    expect(nearestCity(135.5, 34.7)).toBe('osaka')
    expect(nearestCity(135.76, 35.01)).toBe('kyoto') // the closer of two within reach
    expect(nearestCity(130.4, 33.6)).toBeNull() // Fukuoka
  })

  it('numbers the day stops in time order, skipping flights, airport lounges and places without a pin', () => {
    const e = (start: number, it?: Item, kind: Entry['kind'] = 'item'): Entry => ({ key: String(start), kind, start, end: start + 60, label: '', item: it, why: [] })
    const plan = { entries: [e(900, b), e(600, a), e(700, nowhere), e(800, undefined, 'flight'), e(500, { ...a, id: 'lounge', flight: 'xx202' })] } as DayPlan
    expect(dayStops(plan).map((s) => [s.item.id, s.start])).toEqual([['a', 600], ['b', 900]])
    expect(dayStops(undefined)).toEqual([])
  })
})
