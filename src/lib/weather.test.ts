import { describe, expect, it } from 'vitest'
import { planTrip } from './plan'
import { briefFor, cachedForecast, isStale, refreshStale, toF, weatherBoost, wentStale, wxLabel, type Served, type Wx } from './weather'
import type { City } from '../data/types'
import type { Item } from '../data/types'

const item = (id: string, tags: string[]): Item => ({
  id, kind: 'place', title: id, city: 'tokyo', lat: null, lon: null, tags, summary: '',
  dates: [], confidence: 'verified', best_time: 'morning', duration_min: 120,
})

describe('weather', () => {
  it('labels codes and converts temperatures', () => {
    expect(wxLabel(0)).toBe('Clear')
    expect(wxLabel(63)).toBe('Rain')
    expect(wxLabel(81)).toBe('Showers')
    expect(toF(20)).toBe(68)
  })

  it('favors indoor ideas on wet days and outdoor ones on clear days', () => {
    const wet = { code: 63, tmax: 15, tmin: 10, pop: 80 }
    const clear = { code: 0, tmax: 18, tmin: 9, pop: 5 }
    expect(weatherBoost(['rainy-day', 'anime'], wet)).toBe(3)
    expect(weatherBoost(['hiking'], wet)).toBe(-3)
    expect(weatherBoost(['hiking'], clear)).toBe(1)
    expect(weatherBoost(['hiking'], undefined)).toBe(0)
  })

  it('swaps a rainy morning hike for an indoor pick', () => {
    const items = [item('hike', ['hiking', 'nature']), item('museum', ['rainy-day', 'culture'])]
    const dry = planTrip(items, { starred: new Set(), done: new Set() })
    const wet = planTrip(items, { starred: new Set(), done: new Set() },
      new Map([['2027-11-01', { code: 63, tmax: 14, tmin: 10, pop: 90 }]]))
    const morning = (p: typeof dry) => p.get('2027-11-01')!.entries.find((e) => e.slot === 'morning')?.key
    expect(morning(dry)).toBe('hike')
    expect(morning(wet)).toBe('museum')
    const old = planTrip(items, { starred: new Set(), done: new Set() },
      new Map([['2027-11-01', { code: 63, tmax: 14, tmin: 10, pop: 90, at: Date.now() - 25 * 3600e3 }]]))
    expect(morning(old)).toBe('hike') // a forecast over a day old no longer steers the plan
  })

  it('knows when a forecast is too old to plan with', () => {
    const wx = { code: 0, tmax: 18, tmin: 9, pop: 5 }
    expect(isStale(wx)).toBe(false) // no age known
    expect(isStale({ ...wx, at: 0 }, 23 * 3600e3)).toBe(false)
    expect(isStale({ ...wx, at: 0 }, 25 * 3600e3)).toBe(true)
  })

  it('notices when a forecast passed a day old since the plan last read it', () => {
    const m = new Map([['2027-11-01', { code: 0, tmax: 18, tmin: 9, pop: 5, at: 0 }]])
    expect(wentStale(m, 20 * 3600e3, 23 * 3600e3)).toBe(false)
    expect(wentStale(m, 23 * 3600e3, 25 * 3600e3)).toBe(true) // offline: the plan must drop it now
    expect(wentStale(m, 25 * 3600e3, 30 * 3600e3)).toBe(false) // already dropped
  })
})

describe('refreshStale', () => {
  const store = new Map<string, string>()
  globalThis.localStorage = {
    getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k), clear: () => store.clear(), key: () => null, length: 0,
  } as Storage
  const day = { '2027-11-01': { code: 0, tmax: 18, tmin: 9, pop: 5 } }
  const t0 = Date.parse('2027-10-22T12:01:00Z')
  // As in `npm run dev`: straight from Open-Meteo, no server.
  const direct = (fetcher: (city: City) => Promise<Record<string, Wx>>, nowMs: number) => refreshStale(fetcher, nowMs, null)

  it('keeps the cities that succeeded when another one fails', async () => {
    store.clear()
    const saved = await direct(async (city) => { if (city === 'seoul') throw new Error('down'); return day }, t0)
    expect(saved).toBe(true)
    expect(store.has('wx:tokyo')).toBe(true)
    expect(store.has('wx:honolulu')).toBe(true)
    expect(store.has('wx:seoul')).toBe(false)
  })

  it('refetches once a cache is six hours old, not before', async () => {
    store.clear()
    await direct(async () => day, t0)
    let calls = 0
    const count = async () => { calls++; return day }
    await direct(count, t0 + 5 * 3600e3 + 59 * 60e3)
    expect(calls).toBe(0)
    await direct(count, t0 + 6 * 3600e3 + 60e3)
    expect(calls).toBe(5)
  })

  it('tells each day how old its forecast is', async () => {
    store.clear()
    await direct(async () => day, t0)
    expect(cachedForecast().get('2027-11-01')).toEqual({ ...day['2027-11-01'], at: t0 })
    expect(cachedForecast().has('2027-11-02')).toBe(false)
  })

  it("takes the server's copy and brief when served, and never asks Open-Meteo", async () => {
    store.clear()
    const at = t0 - 3600e3
    const served: Served = {
      at, cities: { tokyo: { at, days: day }, kyoto: { at, days: {} }, osaka: { at, days: {} }, seoul: { at, days: {} }, honolulu: { at, days: {} } },
      brief: { tokyo: { at, text: 'Clear and mild all week: a good stretch for the hikes.', dates: ['2027-11-01'] } },
    }
    const never = async (): Promise<Record<string, Wx>> => { throw new Error('asked Open-Meteo') }
    expect(await refreshStale(never, t0, async () => served)).toBe(true)
    expect(cachedForecast().get('2027-11-01')).toEqual({ ...day['2027-11-01'], at }) // the server's fetch time, so the age shown is honest
    expect(briefFor('2027-11-01')).toBe('Clear and mild all week: a good stretch for the hikes.')
    expect(briefFor('2027-11-02')).toBeNull() // not a day the brief covers
    let asked = 0
    const again = async () => { asked++; return served }
    expect(await refreshStale(never, t0 + 3600e3, again)).toBe(false) // still fresh: not even the server is asked
    expect(asked).toBe(0)
    expect(await refreshStale(never, at + 6 * 3600e3, again)).toBe(false) // asked, but the server has nothing newer
    expect(asked).toBe(1)
    expect(await refreshStale(never, at + 7 * 3600e3, async () => { throw new Error('offline') })).toBe(false)
    expect(cachedForecast().get('2027-11-01')?.at).toBe(at)
  })
})
