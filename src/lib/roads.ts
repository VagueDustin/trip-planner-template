import { useEffect, useMemo, useState } from 'preact/hooks'
import { BY_CAR } from '../data/trip'
import type { City } from '../data/types'
import { distanceM } from './geo'
import { WALK_KM } from './plan'
import { railFor, route } from './rail'

// The lines between a day's stops on the maps, each the way the timeline goes (lib/plan.ts
// travelMin): a hop of WALK_KM or less is a walk, a longer one a drive where you have a car (BY_CAR,
// Oahu) and a train everywhere else. Drives follow the roads and walks the streets, from the server
// (server/routes.mjs keeps every leg it has asked OpenStreetMap's routers for); trains ride the real
// lines (lib/rail.ts). Each leg starts straight and is replaced when its way comes back; offline or in
// `npm run dev`, which has no server, drives and walks stay straight.

export type Pt = [number, number] // lon, lat

/** A stretch of the day's line: a walk, a drive, or a ride on one train line (no name: a train leg with no route). */
export interface Leg { mode: 'walk' | 'ride' | 'drive'; line: Pt[]; name?: string; color?: string }

const metres = (a: Pt, b: Pt) => distanceM(a[1], a[0], b[1], b[0])

/** How the timeline gets from a to b. */
export const modeOf = (city: City, a: Pt, b: Pt): Leg['mode'] =>
  metres(a, b) <= WALK_KM * 1000 ? 'walk' : BY_CAR.includes(city) ? 'drive' : 'ride'

/** A leg you drive: where you have a car and too far to walk (lib/plan.ts travelMin). */
export const drives = (city: City, a: Pt, b: Pt) => modeOf(city, a, b) === 'drive'

const legs = new Map<string, Promise<Pt[] | null>>()

/** The road (or with by 'foot', street) line for one leg, or null when the server can't say; a miss is asked again next time. */
export function roadLeg(a: Pt, b: Pt, get: typeof fetch = fetch, by: 'car' | 'foot' = 'car'): Promise<Pt[] | null> {
  const key = `from=${a[0]},${a[1]}&to=${b[0]},${b[1]}${by === 'foot' ? '&by=foot' : ''}`
  let p = legs.get(key)
  if (!p) {
    p = get(`/api/route?${key}`).then((r) => (r.ok ? r.json() : null)).then((j) => (Array.isArray(j?.line) ? (j.line as Pt[]) : null)).catch(() => null)
    p.then((line) => { if (!line) legs.delete(key) })
    legs.set(key, p)
  }
  return p
}

const SAME_SPOT_M = 30 // two stops at one place (check-in and dinner at the hotel) have no leg between them
const STREETS_M = 150 // shorter walks stay straight: a street route adds nothing but requests

/** A walk, straight at once and along the streets when the server has them. */
function walk(a: Pt, b: Pt, done: (l: Leg) => void): Leg {
  if (metres(a, b) > STREETS_M) roadLeg(a, b, fetch, 'foot').then((s) => s && done({ mode: 'walk', line: [a, ...s, b] }))
  return { mode: 'walk', line: [a, b] }
}

/** The day's legs through `pts`: straight at once, then each along its way as it arrives. */
export function useDayLegs(city: City | undefined, pts: Pt[]): Leg[] {
  const key = `${city}|${pts.join(';')}`
  const hops = useMemo(() => pts.slice(1).map((b, i): [Pt, Pt] => [pts[i], b]).filter(([a, b]) => metres(a, b) > SAME_SPOT_M), [key])
  const straight = useMemo(() => hops.map(([a, b]): Leg => ({ mode: city ? modeOf(city, a, b) : 'walk', line: [a, b] })), [key])
  const [shown, setShown] = useState<{ key: string; legs: Leg[] }>({ key, legs: straight })
  useEffect(() => {
    let gone = false
    const parts: Leg[][] = straight.map((l) => [l])
    const draw = () => { if (!gone) setShown({ key, legs: parts.flat() }) }
    draw()
    if (city) hops.forEach(([a, b], i) => {
      const mode = straight[i].mode
      if (mode === 'drive') roadLeg(a, b).then((road) => { if (road) { parts[i] = [{ mode, line: [a, ...road, b] }]; draw() } })
      else if (mode === 'walk') parts[i] = [walk(a, b, (l) => { parts[i] = [l]; draw() })]
      else railFor(city).then((net) => {
        const trip = net && route(net, a, b)
        if (!trip || gone) return
        parts[i] = trip.parts.map((p, j) => p.kind === 'ride' ? { mode: 'ride', line: p.line, name: p.name, color: p.color }
          // The walks to and from the stations along the streets; changes inside a station stay straight.
          : j === 0 || j === trip.parts.length - 1 ? walk(p.line[0], p.line[1], (l) => { parts[i][j] = l; draw() }) : { mode: 'walk', line: p.line })
        draw()
      })
    })
    return () => { gone = true }
  }, [key])
  return shown.key === key ? shown.legs : straight // until this day's first draw
}
