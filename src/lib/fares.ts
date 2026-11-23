import { CITY } from '../data/trip'
import type { City } from '../data/types'

/** A train fare in the local currency. */
export interface Fare { amount: number; cur: string }

// Rails wind: a ride is about this much longer than the straight line between two stops.
const RAIL_DETOUR = 1.3

const band = (bands: [number, number][], km: number) => bands.find(([max]) => km <= max)?.[1] ?? null

/**
 * A rough fare for a train ride between two points `km` apart in a straight line, from the city's
 * `fare` in trip.json: distance bands tried in order (the city subway's, then the longer lines'),
 * or a base fare plus distance steps. Null where there is no table (you drive), or past its end.
 */
export function trainFare(city: City, km: number): Fare | null {
  const f = CITY[city]?.fare
  if (!f) return null
  const rail = km * RAIL_DETOUR
  if ('bands' in f) {
    const amount = f.bands.map((b) => band(b, rail)).find((v) => v !== null) ?? null
    return amount === null ? null : { amount, cur: f.cur }
  }
  if (rail > (f.maxKm ?? Infinity)) return null
  let amount = f.base, from = f.baseKm
  for (const s of f.steps) {
    if (rail <= from) break
    const to = s.to ?? Infinity
    amount += Math.ceil((Math.min(rail, to) - from) / s.every) * s.add
    from = to
  }
  return { amount, cur: f.cur }
}

const SIGN: Record<string, string> = { JPY: '¥', KRW: '₩', USD: '$', EUR: '€', GBP: '£' }
/** "¥210" or "₩2,050". */
export const fmtFare = (f: Fare) => `${SIGN[f.cur] ?? f.cur + ' '}${f.amount.toLocaleString('en-US')}`
