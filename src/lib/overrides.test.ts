import { describe, expect, it } from 'vitest'
import { editedOn, getOverrides, pinItem, resetDay, skipItem, swapSlot, undoable } from './overrides'

// No localStorage under Node, so the store runs in memory here.
describe('overrides', () => {
  const day = '2027-11-01'

  it('skipping a pinned idea unpins it; pinning it again un-skips it', () => {
    pinItem('a', day, 'evening')
    skipItem(day, 'a')
    expect(getOverrides().pin?.a).toBeUndefined()
    expect(getOverrides().skip?.[day]).toEqual(['a'])
    pinItem('a', day, 'night')
    expect(getOverrides().skip?.[day]).toEqual([])
  })

  it('counts swaps and undoes a whole day', () => {
    swapSlot(day, 'night'); swapSlot(day, 'night')
    expect(getOverrides().swap?.[`${day}|night`]).toBe(2)
    expect(editedOn(getOverrides(), day)).toBe(true)
    resetDay(day)
    expect(editedOn(getOverrides(), day)).toBe(false)
  })

  it("Undo takes back only that change: a friend's pin that synced in meanwhile stays", () => {
    const undo = undoable(() => swapSlot(day, 'evening'))
    pinItem('x', day, 'night') // added to the group plan by a friend, before the Undo tap
    undo()
    expect(getOverrides().swap?.[`${day}|evening`]).toBeUndefined()
    expect(getOverrides().pin?.x).toEqual({ date: day, slot: 'night' })
  })
})
