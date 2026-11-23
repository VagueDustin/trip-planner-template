import { useEffect, useState } from 'preact/hooks'
import { diffOverrides, editedOn, layer, restoreOverrides, withoutDay, withoutPin, withPace, withPassed, withPin, withSkip, withSwap } from './edits'
import { currentLens, layerOf, LENS_EVENT } from './lens'
import type { Overrides, Pace, Slot } from './plan'
import { canEdit, persist, STATE_EVENT } from './sync'

// Plan edits, synced like stars and done marks. Two copies: the group plan's (`plan-overrides`,
// which only the owner changes) and your own (`mine:plan-overrides`, layered on top of the group's
// for your plan). The owner's edits change the group plan; a friend's change their own plan.
const GROUP_KEY = 'plan-overrides'
const MINE_KEY = 'mine:plan-overrides'
const load = (key: string): Overrides => {
  try { return JSON.parse(localStorage.getItem(key) ?? '{}') || {} } catch { return {} }
}
let group = load(GROUP_KEY)
let mine = load(MINE_KEY)
const subs = new Set<() => void>()
const changed = () => subs.forEach((f) => f())
// The server's copy arrived, or the plan on screen is someone else's now: everyone re-reads.
const reload = () => { group = load(GROUP_KEY); mine = load(MINE_KEY); changed() }
globalThis.addEventListener?.(STATE_EVENT, reload)
globalThis.addEventListener?.(LENS_EVENT, changed)

const editsGroup = () => canEdit()

function save(next: Overrides) {
  if (editsGroup()) group = next; else mine = next
  persist(editsGroup() ? GROUP_KEY : MINE_KEY, next)
  changed()
}

/** The copy your edits change (the group plan's for the owner, your own otherwise); snapshot it for Undo. */
export const getOverrides = (): Overrides => (editsGroup() ? group : mine)

/** Put back an earlier copy (Undo after a Swap, Skip or assistant change). */
export const setOverrides = (o: Overrides) => save(o)

/**
 * Make a plan edit and return its Undo, which takes back only the keys the edit touched: edits that
 * synced in meanwhile (a friend's addition to the group plan) stay.
 */
export function undoable(change: () => void): () => void {
  const before = getOverrides()
  change()
  const touched = diffOverrides(before, getOverrides())
  return () => save(restoreOverrides(getOverrides(), touched))
}

/** The group plan's edits, whoever is looking. */
export const groupOverrides = () => group

/** The own edits of the person whose plan is on screen, without the group's under them; none for the group plan. */
export function lensOverrides(): Overrides | undefined {
  const l = currentLens()
  return l.group ? undefined : l.mine ? mine : layerOf(l.name)['plan-overrides']
}

/** The edits behind the plan on screen: the group's, or someone's own on top of them. */
export const effectiveOverrides = (): Overrides => layer(group, lensOverrides())

function useStore<T>(get: () => T): T {
  const [v, set] = useState(get)
  useEffect(() => { const f = () => set(get); subs.add(f); set(get); return () => { subs.delete(f) } }, [])
  return v
}

/** The edits behind the plan on screen; re-renders whenever anything changes them. */
export const useOverrides = () => useStore(effectiveOverrides)

/** Only the edits you made yourself (for "Undo my changes" and the "own plan" badge). */
export const useMyOverrides = () => useStore(getOverrides)

/** Swap: the slot takes the next best idea; repeated taps cycle back round to the first. */
export const swapSlot = (date: string, slot: Slot) => save(withSwap(getOverrides(), date, slot, effectiveOverrides()))

/**
 * Skip: drop the idea from this day, along with its pin if you had put it here. Once its time has
 * come (`begun`: it's on now, or over), the rest of the day stays as it is: nothing new goes into time that's gone.
 */
export const skipItem = (date: string, id: string, begun = false) =>
  save(begun ? withPassed(getOverrides(), date, id) : withSkip(getOverrides(), date, id))

/** Swap a stop for one you picked: skip it that day (with its pin there) and put the other in its slot. */
export const swapFor = (date: string, fromId: string, toId: string, slot: Slot) =>
  save(withPin(withSkip(getOverrides(), date, fromId), toId, date, slot))

/** Plan for: put the idea on one day and slot (moving it from any other), un-skipping it there. */
export const pinItem = (id: string, date: string, slot: Slot) => save(withPin(getOverrides(), id, date, slot))

export const unpinItem = (id: string) => save(withoutPin(getOverrides(), id))

export const setPace = (date: string, pace: Pace) => save(withPace(getOverrides(), date, pace))

export { editedOn }

/** Undo every swap, skip and pin you made on one day. */
export const resetDay = (date: string) => save(withoutDay(getOverrides(), date))
