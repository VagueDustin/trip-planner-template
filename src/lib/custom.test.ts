import { beforeEach, describe, expect, it, vi } from 'vitest'
import { addCustom, buildCustom, effectiveCustom, readCustom, removeCustom, restoreCustom, slotFor, updateCustom } from './custom'
import { getOverrides } from './overrides'

const store = new Map<string, string>()
beforeEach(() => {
  store.clear()
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) })
  vi.stubGlobal('dispatchEvent', vi.fn())
})

const dinner = { title: 'Dinner with Kenji', date: '2027-11-04', start: '19:00', end: '21:00', area: 'Shibuya' }

describe('custom plans', () => {
  it('builds an event on its day in that day\'s city, and explains bad input', () => {
    const it = buildCustom(dinner, 'custom-x')
    expect(it).toMatchObject({ id: 'custom-x', kind: 'event', city: 'tokyo', custom: true, duration_min: 120, only_dates: true,
      dates: [{ date: '2027-11-04', start: '19:00', end: '21:00' }] })
    expect(buildCustom({ ...dinner, date: '2027-11-14' }, 'custom-y').city).toBe('seoul')
    expect(() => buildCustom({ ...dinner, title: ' ' })).toThrow(/title/)
    expect(() => buildCustom({ ...dinner, date: '2027-11-30' })).toThrow(/not a trip day/)
    expect(() => buildCustom({ ...dinner, start: '7pm' })).toThrow(/not a time/)
    expect(() => buildCustom({ ...dinner, end: '18:00' })).toThrow(/after the start/)
  })

  it("shows someone else's plans only as cleanCustom rebuilds them, so a bad row can't break the plan", () => {
    const theirs = buildCustom(dinner, 'custom-j')
    store.set('people', JSON.stringify({ jordan: { custom: [{ ...theirs, hours: 5, booking_url: 'javascript:alert(1)' },
      { ...theirs, id: 'custom-bad', dates: [{ date: '2027-11-04', start: 5, end: null }] }] } }))
    store.set('lens', JSON.stringify('jordan'))
    expect(effectiveCustom()).toEqual([theirs])
  })

  it('picks a slot from the start time', () => {
    expect([slotFor('09:00'), slotFor('13:30'), slotFor('19:00'), slotFor('22:00'), slotFor(null)])
      .toEqual(['morning', 'afternoon', 'evening', 'night', 'afternoon'])
  })

  it('adds, edits, deletes with a marker that keeps it deleted, and restores', () => {
    const it = addCustom(dinner)
    expect(readCustom().map((i) => i.title)).toEqual(['Dinner with Kenji'])
    expect(getOverrides().pin?.[it.id]).toEqual({ date: '2027-11-04', slot: 'evening' })

    updateCustom(it.id, { ...dinner, date: '2027-11-05', start: '12:00', end: null })
    expect(getOverrides().pin?.[it.id]).toEqual({ date: '2027-11-05', slot: 'afternoon' })

    const gone = removeCustom(it.id)!
    expect(readCustom()).toEqual([])
    expect(getOverrides().pin?.[it.id]).toBeUndefined()
    expect(JSON.parse(store.get('custom')!)).toEqual([expect.objectContaining({ id: it.id, deleted: true })])

    restoreCustom(gone)
    expect(readCustom().map((i) => i.id)).toEqual([it.id])
    expect(getOverrides().pin?.[it.id]).toBeUndefined() // its pin is the caller's to put back
    expect(JSON.parse(store.get('custom')!).some((r: { deleted?: boolean }) => r.deleted)).toBe(false)
  })
})
