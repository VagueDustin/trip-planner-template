import { useEffect, useState } from 'preact/hooks'
import { CITY, DEFAULT_BASES as KNOWN, setTrip, stayOn, TRIP, type Trip } from '../data/trip'
import type { City } from '../data/types'
import { ownTrip } from './lens'
import { persist, STATE_EVENT } from './sync'
import { currentDay } from './time'

/** Where you're staying in a city, so Explore and Nearby can measure from it. */
export interface Base {
  lat: number
  lon: number
  label: string
  // Where you're staying, filled in on the trip (Explore/Nearby base editor). Friends see it too.
  name?: string // "Hotel Gracery Shinjuku"
  name_local?: string // "ホテルグレイスリー新宿"
  address_local?: string // in Japanese/Korean, to show a taxi driver
  phone?: string
  check_in?: string // YYYY-MM-DD
  check_out?: string
}
export type Bases = Partial<Record<City, Base>>

const KEY = 'homeBase'

// Known before the trip (data/trip.ts); a stay saved in the app replaces it.
export const DEFAULT_BASES: Bases = KNOWN
const valid = (b: Partial<Base> | null) => !!b && Number.isFinite(b.lat) && Number.isFinite(b.lon) && typeof b.label === 'string'

// Shared like stars and done marks; anything missing or malformed just means no base.
export function readBases(): Bases {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, Partial<Base> | null>
    return { ...DEFAULT_BASES, ...(Object.fromEntries(Object.entries(raw).filter(([c, b]) => Object.hasOwn(CITY, c) && valid(b))) as Bases) }
  } catch {
    return { ...DEFAULT_BASES }
  }
}

/** Set (or with null, clear) a city's base; returns the new set of bases. */
export function saveBase(bases: Bases, city: City, base: Base | null): Bases {
  const next = { ...bases }
  if (base) next[city] = base
  else delete next[city]
  persist(KEY, next)
  return next
}

/**
 * The stay in a city on your own trip (Your trip), whatever plan is on screen: tonight's while
 * you're there, else the one for your first day there.
 */
export function tripStay(city: City, now: Date, trip: Trip = ownTrip()) {
  const was = TRIP
  setTrip(trip) // currentDay reads the trip's flights and days
  try {
    const cur = currentDay(now)
    return stayOn(trip.stays, cur?.city === city ? cur.day.date : trip.days.find((d) => d.city === city)?.date ?? '', city)
  } finally { setTrip(was) }
}

/** Where you sleep in each city: the stay from Your trip, else the one saved in Near me. */
export function staysNow(now: Date, bases: Bases, trip: Trip = ownTrip()): Bases {
  const out = { ...bases }
  for (const c of Object.keys(CITY) as City[]) out[c] = tripStay(c, now, trip) ?? bases[c]
  return out
}

export function useBases() {
  const [bases, setBases] = useState(readBases)
  useEffect(() => {
    const on = () => setBases(readBases())
    addEventListener(STATE_EVENT, on)
    return () => removeEventListener(STATE_EVENT, on)
  }, [])
  // Merge into the latest state: a slow "use my location" callback must not overwrite a base set meanwhile.
  return [bases, (city: City, base: Base | null) => setBases((latest) => saveBase(latest, city, base))] as const
}
