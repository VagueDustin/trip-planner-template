import { describe, expect, it } from 'vitest'
import type { Item } from '../data/types'
import { withPin, withSkip } from './edits'
import { DAYS } from '../data/trip'
import { planTrip, type DayPlan, type Entry } from './plan'
import { slotOf, swapOptions } from './swap'

const item = (id: string, over: Partial<Item> = {}): Item => ({
  id, kind: 'place', title: id, city: 'tokyo', lat: null, lon: null, tags: ['anime'], summary: '',
  dates: [], confidence: 'verified', best_time: 'any', duration_min: 90, hours: '10:00-20:00', ...over,
})
const prefs = { starred: new Set<string>(), done: new Set<string>() }
const day = '2027-11-01'
const shibuya = { lat: 35.6595, lon: 139.7005, area: 'Shibuya' }

describe('swap options', () => {
  const items = [
    item('picked', { tags: ['games'], best_time: 'afternoon', ...shibuya }),
    item('next-door', { tags: ['anime'], best_time: 'afternoon', lat: 35.6605, lon: 139.701, area: 'Shibuya' }),
    item('akiba', { tags: ['anime'], best_time: 'afternoon', lat: 35.6984, lon: 139.7731, area: 'Akihabara' }),
    item('popup', { kind: 'event', tags: ['anime', 'shopping'], best_time: 'afternoon', lat: 35.6984, lon: 139.7731, area: 'Akihabara',
      dates: [{ date: day, end_date: '2027-11-03', start: null, end: null }] }),
    item('ramen', { tags: ['food', 'ramen'], ...shibuya }),
    item('shut', { tags: ['anime'], ...shibuya, hours: '18:00-23:00' }),
  ]
  // The day as planned around the stop at 14:00, with everything else still open in "more".
  const e: Entry = { key: 'picked', kind: 'item', item: items[0], start: 14 * 60, end: 15 * 60 + 30, slot: 'afternoon', label: 'picked', why: [] }
  const plan: DayPlan = { day: DAYS.find((d) => d.date === day)!, entries: [e], more: items.slice(1), sun: { sunrise: 360, sunset: 990 } }

  it('offers ideas for the same slot that are open then, nearby first and events on today', () => {
    const o = swapOptions(plan, e)
    const ids = (l: typeof o.near) => l.map((x) => x.item.id)
    expect(ids(o.near)).toEqual(['next-door'])
    expect(o.near[0].m).toBeLessThan(200)
    expect(ids(o.today)).toEqual(['popup'])
    // Never a restaurant for an afternoon stop, nor somewhere closed at that time.
    expect(ids(o.best)).not.toContain('ramen')
    expect(ids(o.best)).not.toContain('shut')
  })

  it('names the slot an event at a set time stands in', () => {
    expect(slotOf({ start: 10 * 60 })).toBe('morning')
    expect(slotOf({ start: 14 * 60 })).toBe('afternoon')
    expect(slotOf({ start: 19 * 60 })).toBe('evening')
    expect(slotOf({ start: 22 * 60, slot: 'dinner' })).toBe('dinner')
  })

  it('swapping skips the stop that day and plans the chosen one in its slot', () => {
    const before = planTrip(items, prefs).get(day)!.entries.find((x) => x.slot === 'afternoon')!
    const ov = withPin(withSkip({}, day, before.key), 'akiba', day, 'afternoon')
    const after = planTrip(items, prefs, undefined, ov).get(day)!.entries
    expect(after.find((x) => x.slot === 'afternoon')?.key).toBe('akiba')
    expect(after.some((x) => x.key === before.key)).toBe(false)
  })
})
