import { useEffect, useState } from 'preact/hooks'
import { displayName, GROUP, privateRev, setTrip, tripFor, type Trip, type TripInput } from '../data/trip'
import type { Overrides } from './plan'
import { canEdit, isLocal, onMe, STATE_EVENT, whoAmI, type Person } from './sync'

// Whose plan the app shows. The owner's plan is the group plan ("group"). Everyone also has their
// own: the group plan with their own edits on top (lib/edits.ts layer), on their own trip days and
// stays. A friend sees their own by default and can look at the group's or anyone else's; the
// owner sees the group's and can look at anyone's. Looking at someone else's plan is read-only.

export const GROUP_LENS = 'group'
export const LENS_EVENT = 'trip:lens'
const KEY = 'lens'

/** A person's own edits as the server keeps them (state.data.people[name]). */
export interface Layer { 'plan-overrides'?: Overrides; custom?: unknown[] }

function read<T>(key: string, fallback: T): T {
  try { return (JSON.parse(localStorage.getItem(key) ?? 'null') as T) ?? fallback } catch { return fallback }
}

export const readPeople = () => read<Record<string, Layer>>('people', {})
export const readTrips = () => read<Record<string, TripInput>>('trips', {})

/** Everyone on the trip: the server's team list, else (offline, first load) whoever has edits. */
export function team(): Person[] {
  const { user, role, team } = whoAmI()
  if (team.length) return team
  const names = new Set([...Object.keys(readPeople()), ...Object.keys(readTrips())])
  if (user) names.add(user)
  return [...names].map((name) => ({ name, role: name === user ? role : 'viewer' }))
}

/** The owner's username (the group plan is theirs), or GROUP in `npm run dev` and before the team is known. */
export const ownerName = () => team().find((p) => p.role === 'owner')?.name ?? ((whoAmI().role === 'owner' && whoAmI().user) || GROUP)

export interface Lens {
  id: string // GROUP_LENS or a friend's username
  name: string // whose trip days and own edits: the owner's username for the group
  group: boolean
  mine: boolean // the signed-in person's own plan (for the owner, the group plan)
  label: string // "Group plan", "Your plan", "Jordan's plan"
}

function lensOf(id: string): Lens {
  const { user, role } = whoAmI()
  const valid = id === GROUP_LENS || team().some((p) => p.name === id && p.role !== 'owner')
  const own = role === 'owner' ? GROUP_LENS : user || GROUP_LENS
  const l = valid ? id : own
  const group = l === GROUP_LENS
  const name = group ? ownerName() : l
  const mine = l === own
  return { id: l, name, group, mine, label: mine && !group ? 'Your plan' : group ? 'Group plan' : `${displayName(name)}'s plan` }
}

/** The lens this device last chose, or the signed-in person's own plan. */
export const currentLens = (): Lens => lensOf(read<string>(KEY, ''))

const trips = new Map<string, Trip>()
/** Someone's trip: days and flights from what they entered or the code, stays likewise. The same object until that changes. */
export function tripOf(name: string): Trip {
  const who = name === ownerName() ? GROUP : name, entered = readTrips()[name]
  const key = `${who}|${privateRev}|${JSON.stringify(entered ?? null)}`
  if (!trips.has(key)) trips.set(key, tripFor(who, entered))
  return trips.get(key)!
}

/** The signed-in person's own trip, whatever plan is on screen (the owner's is the group's). */
export const ownTrip = () => tripOf(isLocal || canEdit() ? ownerName() : whoAmI().user)

/** Point DAYS and FLIGHTS (data/trip.ts) at the current lens's trip. */
function follow() { setTrip(tripOf(currentLens().name)) }
follow()

export function setLens(id: string) {
  try { localStorage.setItem(KEY, JSON.stringify(id)) } catch { /* private mode */ }
  follow()
  dispatchEvent(new CustomEvent(LENS_EVENT))
}

// Trips and the team arrive from the server: the days on screen may change with them.
globalThis.addEventListener?.(STATE_EVENT, () => { follow(); dispatchEvent(new CustomEvent(LENS_EVENT)) })
onMe(() => { follow(); globalThis.dispatchEvent?.(new CustomEvent(LENS_EVENT)) })

/** The current lens; re-renders when it, the team or anyone's trip changes. */
export function useLens(): Lens {
  const [l, set] = useState(currentLens)
  useEffect(() => {
    const on = () => set(currentLens())
    addEventListener(LENS_EVENT, on)
    return () => removeEventListener(LENS_EVENT, on)
  }, [])
  return l
}

/** Someone's own edits from the server's copy (the signed-in person's are the mine:* keys, kept by overrides.ts and custom.ts). */
export const layerOf = (name: string): Layer => readPeople()[name] ?? {}
