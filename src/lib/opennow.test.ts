import { describe, expect, it } from 'vitest'
import { isOpenNow, openForAtLeast, openNearby, openState, pickSurprise, type Spot } from './opennow'
import { instant } from './time'
import type { Item } from '../data/types'

const item = (over: Partial<Item>): Item => ({
  id: 'x', kind: 'place', title: 'X', city: 'tokyo', lat: null, lon: null, tags: [], summary: '',
  dates: [], confidence: 'verified', ...over,
})
// 2027-11-01 is a Monday, 11-03 a Tuesday.
const at = (date: string, hhmm: string, city: Item['city'] = 'tokyo') => instant(date, hhmm, city)
const prefs = { starred: new Set<string>(), done: new Set<string>() }

describe('isOpenNow / openForAtLeast', () => {
  it('reads normal hours', () => {
    const museum = item({ hours: '10:00-18:00' })
    expect(isOpenNow(museum, at('2027-11-03', '14:00'))).toBe(true)
    expect(isOpenNow(museum, at('2027-11-03', '09:00'))).toBe(false)
    expect(isOpenNow(museum, at('2027-11-03', '18:00'))).toBe(false)
    expect(isOpenNow(museum, at('2027-11-03', '17:30'))).toBe(true)
    expect(openForAtLeast(museum, at('2027-11-03', '17:30'), 60)).toBe(false)
    expect(openForAtLeast(museum, at('2027-11-03', '16:30'), 60)).toBe(true)
  })

  it('keeps a late bar open past midnight on the previous night\'s hours', () => {
    const bar = item({ hours: 'Daily 18:00-05:00' })
    expect(isOpenNow(bar, at('2027-11-03', '02:00'))).toBe(true)
    expect(isOpenNow(bar, at('2027-11-03', '04:30'))).toBe(true) // after the 04:00 day change
    expect(openForAtLeast(bar, at('2027-11-03', '04:30'), 60)).toBe(false)
    expect(isOpenNow(bar, at('2027-11-03', '12:00'))).toBe(false)
    expect(openForAtLeast(bar, at('2027-11-03', '23:30'), 60)).toBe(true)
  })

  it('treats 24-hour places as open across midnight', () => {
    expect(openForAtLeast(item({ hours: 'Open 24 h' }), at('2027-11-03', '23:30'), 60)).toBe(true)
  })

  it('respects a closed weekday, including the small hours after it', () => {
    const bar = item({ hours: '17:00-01:00, closed Mondays' })
    expect(isOpenNow(bar, at('2027-11-01', '20:00'))).toBe(false) // Monday
    expect(isOpenNow(bar, at('2027-11-02', '00:30'))).toBe(false) // still Monday night
    expect(isOpenNow(bar, at('2027-11-01', '00:30'))).toBe(true) // Sunday night
    expect(isOpenNow(bar, at('2027-11-02', '20:00'))).toBe(true)
  })

  it('respects closed_dates', () => {
    const p = item({ hours: '10:00-18:00', closed_dates: ['2027-11-03'] })
    expect(isOpenNow(p, at('2027-11-03', '12:00'))).toBe(false)
    expect(isOpenNow(p, at('2027-11-04', '12:00'))).toBe(true)
  })

  it('opens dated events only during their times', () => {
    const gig = item({ kind: 'event', dates: [{ date: '2027-11-04', start: '19:00', end: '22:00' }] })
    expect(isOpenNow(gig, at('2027-11-04', '20:00'))).toBe(true)
    expect(isOpenNow(gig, at('2027-11-04', '18:00'))).toBe(false)
    expect(openForAtLeast(gig, at('2027-11-04', '21:30'), 60)).toBe(false)
    expect(isOpenNow(gig, at('2027-11-05', '20:00'))).toBe(false)
    expect(isOpenNow(gig, at('2027-11-03', '20:00'))).toBe(false)
  })

  it('handles multi-day runs and late events', () => {
    const run = item({ kind: 'event', dates: [{ date: '2027-10-31', end_date: '2027-11-07', start: '11:00', end: '20:00' }] })
    expect(isOpenNow(run, at('2027-11-04', '12:00'))).toBe(true)
    expect(isOpenNow(run, at('2027-11-08', '12:00'))).toBe(false)
    const party = item({ kind: 'event', dates: [{ date: '2027-11-06', start: '22:00', end: '03:00' }] })
    expect(isOpenNow(party, at('2027-11-07', '01:00'))).toBe(true)
  })

  it('treats a place\'s dated times as extras on top of its hours', () => {
    const p = item({ hours: '10:00-18:00', dates: [{ date: '2027-11-04', start: '19:00', end: '22:00', note: 'Night opening' }] })
    expect(isOpenNow(p, at('2027-11-04', '12:00'))).toBe(true)
    expect(isOpenNow(p, at('2027-11-04', '20:00'))).toBe(true)
    expect(isOpenNow(p, at('2027-11-05', '20:00'))).toBe(false)
  })

  it('counts unreadable hours as open, flagged maybe', () => {
    const p = item({ hours: 'Varies by event' })
    expect(isOpenNow(p, at('2027-11-03', '14:00'))).toBe(true)
    expect(openState(p, at('2027-11-03', '14:00'))).toBe('maybe')
    expect(openState(item({ hours: null }), at('2027-11-03', '02:00'))).toBe('no') // unknown hours: waking hours only
    expect(openState(item({ hours: '10:00-18:00' }), at('2027-11-03', '14:00'))).toBe('yes')
    // undated event, or a dated event with no times, still only on its date
    const e = item({ kind: 'event', dates: [{ date: '2027-11-04', start: null, end: null }] })
    expect(openState(e, at('2027-11-04', '14:00'))).toBe('maybe')
    expect(isOpenNow(e, at('2027-11-05', '14:00'))).toBe(false)
  })

  it('keeps daylight-only spots to daylight', () => {
    const trail = item({ hours: 'Sunrise to sunset' })
    expect(openState(trail, at('2027-11-03', '12:00'))).toBe('maybe')
    expect(isOpenNow(trail, at('2027-11-03', '23:00'))).toBe(false)
    expect(openForAtLeast(trail, at('2027-11-03', '16:20'), 60)).toBe(false) // Tokyo sunset is about 16:40
  })

  it('uses the item\'s own city clock', () => {
    const p = item({ city: 'honolulu', hours: '10:00-18:00' })
    expect(isOpenNow(p, at('2027-10-28', '12:00', 'honolulu'))).toBe(true)
    expect(isOpenNow(p, at('2027-10-28', '20:00', 'honolulu'))).toBe(false)
  })
})

describe('openNearby', () => {
  const here = { lat: 35.6895, lon: 139.7005 } // Shinjuku
  const items = [
    item({ id: 'far', lat: 35.7101, lon: 139.8107, hours: '10:00-22:00' }), // Skytree, about 10 km
    item({ id: 'near', lat: 35.6938, lon: 139.7034, hours: '10:00-22:00' }), // about 550 m
    item({ id: 'closed', lat: 35.6896, lon: 139.7006, hours: '10:00-18:00' }),
    item({ id: 'seoul', city: 'seoul', lat: 37.5665, lon: 126.978, hours: '10:00-22:00' }),
    item({ id: 'tip', advice: true }),
    item({ id: 'nocoords', hours: 'Varies' }),
  ]

  it('lists open ideas in the city, nearest first, with walking minutes', () => {
    const spots = openNearby(items, 'tokyo', at('2027-11-03', '19:00'), here, prefs)
    expect(spots.map((s) => s.item.id)).toEqual(['near', 'far', 'nocoords'])
    expect(spots[0].walk).toBeGreaterThan(6)
    expect(spots[0].walk).toBeLessThan(9)
    expect(spots[2]).toMatchObject({ open: 'maybe', walk: null })
  })

  it('needs an hour left unless told otherwise', () => {
    expect(openNearby(items, 'tokyo', at('2027-11-03', '17:30'), here, prefs).map((s) => s.item.id)).not.toContain('closed')
    expect(openNearby(items, 'tokyo', at('2027-11-03', '17:30'), here, prefs, 0).map((s) => s.item.id)).toContain('closed')
  })

  it('orders by best match without a location', () => {
    const two = [item({ id: 'meh', tags: ['shopping'] }), item({ id: 'great', tags: ['anime', 'games'] })]
    expect(openNearby(two, 'tokyo', at('2027-11-03', '12:00'), null, prefs).map((s) => s.item.id)).toEqual(['great', 'meh'])
  })
})

describe('pickSurprise', () => {
  const here = { lat: 35.6895, lon: 139.7005 }
  const items = [
    item({ id: 'shut', lat: 35.6896, lon: 139.7006, tags: ['anime', 'games'], hours: '10:00-18:00' }),
    item({ id: 'bar', lat: 35.6900, lon: 139.7010, tags: ['themed-bar'], hours: '18:00-02:00' }),
    item({ id: 'arcade', lat: 35.6910, lon: 139.7020, tags: ['games'], hours: '10:00-24:00' }),
    item({ id: 'far', lat: 35.7101, lon: 139.8107, tags: ['anime', 'games', 'themed-bar'], hours: '18:00-05:00' }),
  ]
  const spots = openNearby(items, 'tokyo', at('2027-11-03', '21:00'), here, prefs)

  it('only ever picks open ideas a short walk away', () => {
    for (let r = 0; r < 1; r += 0.05) {
      const s = pickSurprise(spots, prefs, () => r)!
      expect(['bar', 'arcade']).toContain(s.item.id)
    }
  })

  it('is deterministic for a given random number and weighted by score', () => {
    // bar scores 3 + 1 = 4, arcade 3 + 1 = 4: half each
    expect(pickSurprise(spots, prefs, () => 0.1)!.item.id).toBe('bar')
    expect(pickSurprise(spots, prefs, () => 0.9)!.item.id).toBe('arcade')
    const fav = { starred: new Set(['arcade']), done: new Set<string>() } // +4 makes arcade 8 of 12
    expect(pickSurprise(spots, fav, () => 0.4)!.item.id).toBe('arcade')
  })

  it('skips done ideas and the one already shown', () => {
    const doneBar = { starred: new Set<string>(), done: new Set(['bar']) }
    expect(pickSurprise(spots, doneBar, () => 0)!.item.id).toBe('arcade')
    expect(pickSurprise(spots, prefs, () => 0, 'bar')!.item.id).toBe('arcade')
  })

  it('falls back to the nearest few when nothing is close, and to null when nothing is open', () => {
    const farOnly = openNearby([items[3]], 'tokyo', at('2027-11-03', '21:00'), here, prefs)
    expect(pickSurprise(farOnly, prefs, () => 0.5)!.item.id).toBe('far')
    expect(pickSurprise([], prefs, () => 0.5)).toBeNull()
  })

  it('works without a location', () => {
    const spots: Spot[] = [{ item: items[1], open: 'yes', walk: null }]
    expect(pickSurprise(spots, prefs, () => 0.5)!.item.id).toBe('bar')
  })
})

describe('unknown hours keep sensible hours', () => {
  const base = { kind: 'place' as const, city: 'tokyo' as const, lat: null, lon: null, summary: '', dates: [], confidence: 'likely' as const, hours: 'Varies' }
  const park = { ...base, id: 'p', title: 'P', tags: ['culture'] }
  const bar = { ...base, id: 'b', title: 'B', tags: ['themed-bar'] }
  const at = (hhmm: string) => new Date(Date.parse(`2027-11-03T${hhmm}:00+09:00`))
  it('treats a daytime place as maybe open by day and closed at 2 am', () => {
    expect(openState(park, at('14:00'))).toBe('maybe')
    expect(openState(park, at('02:00'))).toBe('no')
  })
  it('lets a bar with unknown hours be maybe open late evening but not mid-morning', () => {
    expect(openState(bar, at('22:30'))).toBe('maybe')
    expect(openState(bar, at('10:00'))).toBe('no')
  })
})

describe('weekday-specific hours', () => {
  it('reports a Wed-Thu / Fri-Sat venue closed on Sunday evening and open on Wednesday', () => {
    const v = { id: 'yna', kind: 'place' as const, title: 'YNA', city: 'seoul' as const, lat: null, lon: null, tags: ['culture-exchange'], summary: '', dates: [], confidence: 'likely' as const, hours: 'Wed-Thu 19:00-21:00, Fri-Sat 20:00-22:00' }
    expect(openState(v, new Date('2027-11-14T19:30:00+09:00'))).toBe('no') // Sunday
    expect(openState(v, new Date('2027-11-17T19:30:00+09:00'))).toBe('yes') // Wednesday
    expect(openState(v, new Date('2027-11-19T19:30:00+09:00'))).toBe('no') // Friday, opens 20:00
  })
})

describe('split hours', () => {
  const sushi = item({ hours: '11:00-15:00, 17:00-22:30, closed Mondays' })
  it('is open at lunch and dinner and shut in between', () => {
    expect(openState(sushi, at('2027-11-03', '12:00'))).toBe('yes')
    expect(openState(sushi, at('2027-11-03', '15:30'))).toBe('no')
    expect(openState(sushi, at('2027-11-03', '19:00'))).toBe('yes')
    expect(openForAtLeast(sushi, at('2027-11-03', '14:30'), 60)).toBe(false) // lunch ends at 15:00
    expect(openForAtLeast(sushi, at('2027-11-03', '16:45'), 60)).toBe(false) // dinner has not started
    expect(isOpenNow(sushi, at('2027-11-01', '12:00'))).toBe(false) // Monday
  })
  it('keeps a late second range open past midnight', () => {
    expect(isOpenNow(item({ hours: '12:00-15:00, 18:00-02:00' }), at('2027-11-04', '01:00'))).toBe(true)
  })
})
