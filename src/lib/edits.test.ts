import { describe, expect, it } from 'vitest'
import { ITEMS } from '../data/load'
import { buildCustom, changesOn, cleanCustom, editedOn, layer, withoutDay, withPassed, withPin, withSkip, withSwap } from './edits'
import { planTrip, type Overrides } from './plan'

const prefs = { starred: new Set<string>(), done: new Set<string>() }
const tokyo = ITEMS.filter((i) => i.city === 'tokyo' && !i.advice && i.kind === 'place' && !i.only_dates)
const seoul = ITEMS.find((i) => i.city === 'seoul' && !i.advice && i.kind === 'place')!
const day = '2027-11-04'
const ids = (ov: Overrides) => planTrip(ITEMS, prefs, new Map(), ov).get(day)!.entries.filter((e) => e.kind === 'item').map((e) => e.key)

describe('layering your own plan on the group plan', () => {
  const group = withPin({}, tokyo[0].id, day, 'evening')

  it('adds your pins, swaps and pace, and keeps the group pins you did not touch', () => {
    const mine = withPin(withSwap({}, day, 'morning'), tokyo[1].id, day, 'afternoon')
    const o = layer(group, { ...mine, pace: { [day]: 'packed' } })
    expect(o.pin).toMatchObject({ [tokyo[0].id]: { date: day }, [tokyo[1].id]: { date: day, slot: 'afternoon' } })
    expect([o.swap?.[`${day}|morning`], o.pace?.[day]]).toEqual([1, 'packed'])
    expect(layer(group, null)).toBe(group)
  })

  it('lets you skip a group pin, and un-skips what you pinned yourself', () => {
    expect(ids(group)).toContain(tokyo[0].id)
    expect(ids(layer(group, withSkip({}, day, tokyo[0].id)))).not.toContain(tokyo[0].id)
    const skippedByGroup = withSkip({}, day, tokyo[2].id)
    expect(layer(skippedByGroup, withPin({}, tokyo[2].id, day, 'evening')).skip?.[day]).toBeUndefined()
    expect(editedOn(withSkip({}, day, 'x'), day)).toBe(true)
  })

  it('skips a stop once its time has come without dropping its pin, and counts that as a change', () => {
    const pinned = withPin({}, tokyo[2].id, day, 'evening')
    const o = withPassed(pinned, day, tokyo[2].id)
    expect([o.pin?.[tokyo[2].id]?.date, o.passed?.[day]]).toEqual([day, [tokyo[2].id]])
    expect(ids(pinned)).toContain(tokyo[2].id)
    expect(ids(o)).not.toContain(tokyo[2].id)
    expect([editedOn(withPassed({}, day, 'x'), day), changesOn(withPassed({}, day, 'x'), day)]).toEqual([true, 1])
    expect(withoutDay(o, day).passed?.[day]).toBeUndefined()
    expect(withPin(o, tokyo[2].id, day, 'night').passed?.[day]).toEqual([]) // planning it again puts it back
    // Your own pin wins over the group's skip, but not over a skip of your own.
    expect(layer(withPassed({}, day, tokyo[2].id), pinned).passed?.[day]).toBeUndefined()
    expect(layer({}, o).passed?.[day]).toEqual([tokyo[2].id])
  })

  it("ignores a pin in another city that day (the group in Korea while you're still in Tokyo)", () => {
    expect(ids(withPin({}, seoul.id, day, 'evening'))).not.toContain(seoul.id)
  })

  it('validates custom plans against the days it is given', () => {
    const days = [{ date: '2027-11-15', city: 'tokyo' as const, free: ['08:00', '26:00'] as [string, string] }]
    expect(buildCustom({ title: 'Shopping', date: '2027-11-15' }, 'custom-z', days, 'jordan')).toMatchObject({ city: 'tokyo', by: 'jordan' })
    expect(() => buildCustom({ title: 'Shopping', date: '2027-11-30' })).toThrow(/not a trip day/)
  })

  it('keeps tags short, and refuses a time or city that is not one', () => {
    expect(buildCustom({ title: 'Walk', date: day, tags: [' ' + 'x'.repeat(50), '  ', 'food', 'a', 'b', 'c'] }, 'custom-t').tags).toEqual(['x'.repeat(30), 'food', 'a', 'b'])
    expect(() => buildCustom({ title: 'Walk', date: day, start: ['19:00'] as never })).toThrow(/not a time/)
    expect(() => buildCustom({ title: 'Walk', date: day, city: 'mars' as never })).toThrow(/city/)
  })
})

describe("cleaning someone else's custom plans", () => {
  const mine = buildCustom({ title: 'Dinner with Kenji', date: day, start: '19:00', end: '21:00', area: 'Shibuya', url: 'https://maps.app.goo.gl/x', note: 'Booked', tags: ['food'] }, 'custom-k')

  it("gives back what the app makes as it was, and a deletion marker as one", () => {
    expect(cleanCustom(mine)).toEqual(mine)
    expect(cleanCustom({ ...mine, by: 'jordan' })).toEqual({ ...mine, by: 'jordan' })
    expect(cleanCustom({ id: 'custom-k', deleted: true, at: '2027-10-31T10:00:00.000Z', x: 1 })).toEqual({ id: 'custom-k', deleted: true, at: '2027-10-31T10:00:00.000Z' })
  })

  it('rebuilds anything else so the planner and the sheet can show it, or drops it', () => {
    const evil = { ...mine, kind: 'place', hours: 5, tips: {}, price: [1], booking_url: 'javascript:alert(1)', sources: [5], url: 'javascript:alert(1)//maps.app.goo.gl', lat: 'x', extra: 1 }
    expect(cleanCustom(evil)).toEqual({ ...mine, url: null })
    for (const bad of [null, 5, { ...mine, id: 'tokyo-ghibli-museum' }, { ...mine, city: 'mars' }, { ...mine, dates: [] }, { ...mine, dates: [{ date: day, start: 5 }] },
      { ...mine, dates: [{ date: 20271104 }] }, { ...mine, title: 7 }, { ...mine, dates: [{ date: '2027-13-45', start: '12:00', end: null }] },
      { ...mine, dates: [{ date: '2027-02-30', start: null, end: null }] }])
      expect(cleanCustom(bad)).toBeNull()
    // What comes out can go through the planner with the ideas.
    expect(() => planTrip([...ITEMS, cleanCustom(evil) as never], prefs, new Map(), withPin({}, 'custom-k', day, 'evening'))).not.toThrow()
  })
})
