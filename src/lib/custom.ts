import { useEffect, useState } from 'preact/hooks'
import { normalise } from '../data/load'
import type { Item } from '../data/types'
import { buildCustom, cleanCustom, isTombstone, slotFor, type CustomInput } from './edits'
import { currentLens, layerOf, LENS_EVENT, ownTrip } from './lens'
import { pinItem, unpinItem } from './overrides'
import { canEdit, persist, STATE_EVENT } from './sync'

// Your own plans added on the trip ("Dinner with Kenji, Nov 4 19:00"), from the Add plan form or
// the assistant. Synced like stars; each one is an event on one day, pinned so the planner keeps it.
// The owner's go in the group plan (`custom`), a friend's in their own plan (`mine:custom`).

const GROUP_KEY = 'custom'
const MINE_KEY = 'mine:custom'
const EVENT = 'trip:custom'
export { buildCustom, CUSTOM_PREFIX, slotFor, type CustomInput } from './edits'

const target = () => (canEdit() ? GROUP_KEY : MINE_KEY)
/** The days your plans can go on: the group's for the owner, your own trip's for a friend. */
const ownDays = () => ownTrip().days

function stored(key = target()): unknown[] {
  try { const raw = JSON.parse(localStorage.getItem(key) ?? '[]'); return Array.isArray(raw) ? raw : [] } catch { return [] }
}

const live = (rows: unknown[] | undefined, source: string) =>
  normalise((rows ?? []).filter((r) => !isTombstone(r)), source).filter((i) => i.id.startsWith('custom-'))

/** The plans your edits change: the group plan's for the owner, your own otherwise. */
export const readCustom = (): Item[] => live(stored(), 'custom')

/** The group plan's custom plans, whoever is looking. */
export const groupCustom = (): Item[] => live(stored(GROUP_KEY), 'custom')

/** The custom plans behind the plan on screen: the group's, plus that person's own. */
export function effectiveCustom(): Item[] {
  const l = currentLens()
  const group = groupCustom()
  if (l.group) return group
  // Someone else's plans come from their app, so only what cleanCustom rebuilds is shown.
  return [...group, ...live(l.mine ? stored(MINE_KEY) : layerOf(l.name).custom?.map(cleanCustom).filter(Boolean), 'custom')]
}

/** Save the plans plus the markers of deleted ones; saving a plan again drops its marker. */
function write(list: Item[], gone = stored().filter(isTombstone)) {
  const ids = new Set(list.map((i) => i.id))
  persist(target(), [...list, ...gone.filter((t) => !ids.has(t.id))])
  dispatchEvent(new CustomEvent(EVENT))
}

/** The custom plans behind the plan on screen; re-renders when they change here or arrive from the server. */
export function useCustom(): Item[] {
  const [list, set] = useState(effectiveCustom)
  useEffect(() => {
    const on = () => set(effectiveCustom())
    for (const e of [EVENT, STATE_EVENT, LENS_EVENT]) addEventListener(e, on)
    return () => { for (const e of [EVENT, STATE_EVENT, LENS_EVENT]) removeEventListener(e, on) }
  }, [])
  return list
}

/** Add a plan and pin it to its day (at its own time, or in the slot given). Returns the new item. */
export function addCustom(input: CustomInput): Item {
  const item = buildCustom(input, undefined, ownDays())
  write([...readCustom(), item])
  pinItem(item.id, input.date, input.slot ?? slotFor(item.dates[0].start))
  return item
}

/** Change a plan in place; moving it to another day moves its pin too. */
export function updateCustom(id: string, input: CustomInput): Item {
  const item = buildCustom(input, id, ownDays())
  write(readCustom().map((i) => (i.id === id ? item : i)))
  pinItem(id, input.date, input.slot ?? slotFor(item.dates[0].start))
  return item
}

/** Delete a plan; returns it so the caller can offer Undo (re-add with restoreCustom). */
export function removeCustom(id: string): Item | undefined {
  const list = readCustom()
  const gone = list.find((i) => i.id === id)
  write(list.filter((i) => i.id !== id), [...stored().filter(isTombstone).filter((t) => t.id !== id), { id, deleted: true, at: new Date().toISOString() }])
  unpinItem(id)
  return gone
}

/** Put a deleted or changed plan back as it was. Its pin is the caller's to restore, so a plan that was skipped stays skipped. */
export function restoreCustom(item: Item) {
  write([...readCustom().filter((i) => i.id !== item.id), item])
}
