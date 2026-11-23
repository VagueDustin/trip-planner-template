import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { tripFor, type TripDay } from '../data/trip'
import { addCustom, buildCustom, readCustom } from '../lib/custom'
import { getOverrides, pinItem, skipItem } from '../lib/overrides'
import type { Overrides } from '../lib/plan'
import { pinNote } from '../views/DayView'
import { inputOf } from './AddPlan'
import { backToGroup, changesOn, whereOn, whereText } from './LensBar'
import { startOn } from './PlanPicker'

const day = '2027-11-04'
const tokyo: TripDay = { date: day, city: 'tokyo', free: ['09:00', '23:00'] }
const seoul: TripDay = { date: day, city: 'seoul', free: ['09:00', '23:00'] }

describe('changesOn', () => {
  it('counts swapped slots, skips, pins and pace on that day only', () => {
    const mine = {
      swap: { [`${day}|morning`]: 2, '2027-11-05|night': 1 },
      skip: { [day]: ['a', 'b'] },
      pin: { c: { date: day, slot: 'evening' as const }, d: { date: '2027-11-05', slot: 'night' as const } },
      pace: { [day]: 'chill' as const },
    }
    expect(changesOn(mine, day)).toBe(5)
    expect(changesOn(mine, '2027-11-05')).toBe(2)
    expect(changesOn(undefined, day)).toBe(0)
    expect(changesOn({}, day)).toBe(0)
  })

  it('leaves out what the group plan already has: the same pin, the same pace', () => {
    const group = { pin: { c: { date: day, slot: 'evening' as const } }, pace: { [day]: 'chill' as const } }
    expect(changesOn({ pin: { c: { date: day, slot: 'evening' } }, pace: { [day]: 'chill' } }, day, group)).toBe(0)
    expect(changesOn({ pin: { c: { date: day, slot: 'night' } } }, day, group)).toBe(1) // moved within the day
    expect(changesOn({ pace: { [day]: 'normal' } }, day)).toBe(0) // normal is the default
  })

  it("counts a friend's malformed edits from the server as nothing instead of throwing", () => {
    const bad = (o: unknown) => changesOn(o as Overrides, day)
    expect(bad({ pin: { a: null, b: 'x', c: { date: day, slot: 'night' } } })).toBe(1)
    expect(bad({ pin: [null] })).toBe(0)
    expect(bad({ skip: { [day]: 'abc' }, swap: null, pace: null })).toBe(0)
    expect(bad('nonsense')).toBe(0)
  })
})

describe('backToGroup', () => {
  const store = new Map<string, string>()
  beforeEach(() => {
    store.clear()
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) })
    vi.stubGlobal('dispatchEvent', vi.fn())
  })
  const undoOf = (text: string) => (dispatchEvent as Mock).mock.calls.map(([e]) => e.detail).find((t) => t?.text === text).action.run

  it('takes your own plans off that day too, and Undo puts everything back', () => {
    const dinner = addCustom({ title: 'Dinner with Kenji', date: day, start: '19:00' })
    const lunch = addCustom({ title: 'Lunch', date: '2027-11-05', start: '12:00' })
    skipItem(day, 'a')
    expect(changesOn(getOverrides(), day)).toBe(2)

    backToGroup(day)
    expect(readCustom().map((i) => i.id)).toEqual([lunch.id]) // other days keep theirs
    expect(changesOn(getOverrides(), day)).toBe(0)
    expect(getOverrides().pin?.[lunch.id]).toEqual({ date: '2027-11-05', slot: 'afternoon' })

    undoOf('Back to the group plan')()
    expect(readCustom().map((i) => i.id).sort()).toEqual([dinner.id, lunch.id].sort())
    expect(getOverrides().pin?.[dinner.id]).toEqual({ date: day, slot: 'evening' })
    expect(getOverrides().skip?.[day]).toEqual(['a'])
  })

  it('Undo leaves what synced in meanwhile alone, and puts a plan back in its own slot', () => {
    const walk = addCustom({ title: 'Walk', date: day, slot: 'night' }) // no time: restoring alone would pin it in the afternoon
    skipItem(day, 'b')
    backToGroup(day)
    pinItem('x', day, 'evening') // came in from the server before the Undo tap
    undoOf('Back to the group plan')()
    expect(getOverrides().pin?.x).toEqual({ date: day, slot: 'evening' })
    expect(getOverrides().pin?.[walk.id]).toEqual({ date: day, slot: 'night' })
    expect(getOverrides().skip?.[day]).toContain('b')
  })

  it('Undo keeps an own plan skipped if it was skipped before', () => {
    const walk = addCustom({ title: 'Walk', date: day, start: '19:00' })
    skipItem(day, walk.id) // drops its pin and skips it
    backToGroup(day)
    undoOf('Back to the group plan')()
    expect(getOverrides().pin?.[walk.id]).toBeUndefined()
    expect(getOverrides().skip?.[day]).toContain(walk.id)
  })
})

describe('startOn (Plan for)', () => {
  const sam = tripFor('sam').days // from Oct 30: not in Honolulu with the group

  it("leaves out a group pin on a day you aren't on the trip", () => {
    const honolulu = { date: '2027-10-28', slot: 'afternoon' as const }
    expect(sam.some((d) => d.date === honolulu.date)).toBe(false)
    expect(startOn(sam, honolulu, undefined, '')).toEqual({ pin: undefined, date: sam[0].date })
    expect(startOn([], honolulu, undefined, '')).toEqual({ pin: undefined, date: undefined }) // no day for it: no picker
  })

  it('starts on the day you picked, else the pin, else the next day from today', () => {
    const pin = { date: day, slot: 'evening' as const }
    expect(startOn(sam, pin, undefined, '')).toEqual({ pin, date: day })
    expect(startOn(sam, pin, '2027-11-05', '')).toEqual({ pin, date: '2027-11-05' })
    expect(startOn(sam, pin, '2027-10-28', '').date).toBe(day) // a pick from the other plan's days
    expect(startOn(sam, undefined, undefined, '2027-11-09').date).toBe('2027-11-09')
  })
})

describe('inputOf', () => {
  it('gives back a plan as the form sent it, so its group copy is the same plan', () => {
    const timed = buildCustom({ title: 'Dinner with Kenji', date: day, start: '19:00', end: '21:00', area: 'Shibuya', note: 'Booked', tags: ['food'] }, 'custom-x')
    expect(buildCustom(inputOf(timed), 'custom-x')).toEqual(timed)
    const bare = buildCustom({ title: 'Walk', date: day }, 'custom-y')
    expect(inputOf(bare, 'evening')).toMatchObject({ slot: 'evening', note: null })
    expect(buildCustom(inputOf(bare, 'evening'), 'custom-y')).toEqual(bare)
  })
})

describe('whereOn', () => {
  it('says who is with the group, on their own plan, elsewhere or not on the trip', () => {
    expect(whereOn(tokyo, tokyo, 0)).toEqual({ kind: 'group' })
    expect(whereOn(tokyo, tokyo, 2)).toEqual({ kind: 'own', n: 2 })
    expect(whereOn(tokyo, seoul, 2)).toEqual({ kind: 'away', city: 'tokyo' })
    expect(whereOn(tokyo, undefined, 0)).toEqual({ kind: 'away', city: 'tokyo' }) // after the group has gone home
    expect(whereOn(undefined, tokyo, 0)).toEqual({ kind: 'off' })
  })

  it('reads plainly', () => {
    expect(whereText({ kind: 'group' })).toBe('with the group')
    expect(whereText({ kind: 'own', n: 1 })).toBe('own plan (1 change)')
    expect(whereText({ kind: 'own', n: 3 })).toBe('own plan (3 changes)')
    expect(whereText({ kind: 'away', city: 'tokyo' })).toBe('in Tokyo')
    expect(whereText({ kind: 'off' })).toBe('not on the trip')
  })
})

describe('pinNote', () => {
  const pin = { date: day, slot: 'evening' as const }
  const owner = 'alex'

  it('on the group plan: the owner pinned it, or a friend added it', () => {
    expect(pinNote(undefined, pin, { lens: owner, me: owner, owner })).toBe('Pinned by you')
    expect(pinNote(undefined, pin, { lens: owner, me: 'jordan', owner })).toBe('Alex pinned this')
    expect(pinNote(undefined, { ...pin, by: 'jordan' }, { lens: owner, me: owner, owner })).toBe('Added by Jordan')
    expect(pinNote(undefined, { ...pin, by: 'jordan' }, { lens: owner, me: 'jordan', owner })).toBe('Added by you')
  })

  it("on someone's own plan: their own pins are theirs", () => {
    expect(pinNote(pin, undefined, { lens: 'jordan', me: 'jordan', owner })).toBe('Pinned by you')
    expect(pinNote(pin, { ...pin, by: 'sam' }, { lens: 'jordan', me: owner, owner })).toBe('Jordan pinned this')
    expect(pinNote(undefined, { ...pin, by: 'sam' }, { lens: 'jordan', me: 'jordan', owner })).toBe('Added by Sam')
  })
})
