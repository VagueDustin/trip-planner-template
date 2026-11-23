import { useEffect, useState } from 'preact/hooks'
import { CITIES, CITY, CONF } from '../data/trip'

/** An ISO currency code. Home's is `homeCurrency` in trip.json; each city may name its own. */
export type Cur = string
export const HOME_CUR: Cur = CONF.homeCurrency
/** The trip's currencies, home's last. */
export const CURS: Cur[] = [...new Set(CITIES.map((c) => CITY[c].currency ?? HOME_CUR).filter((c) => c !== HOME_CUR)), HOME_CUR]
const FOREIGN = CURS.filter((c) => c !== HOME_CUR)

/** Each foreign currency per 1 of home's (`rates.JPY`), the ECB reference date they are for, and where they came from. */
export interface Rates {
  date: string
  at?: number // when this device fetched them (ms)
  source: 'live' | 'cached' | 'fallback'
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  [cur: string]: any
}

// `fallbackRates` in trip.json, used only until the first successful fetch.
export const FALLBACK: Rates = { date: '', ...CONF.fallbackRates, source: 'fallback' }

const KEY = 'fx'
const API = `https://api.frankfurter.dev/v1/latest?base=${HOME_CUR}&symbols=${FOREIGN.join(',')}` // free, no key, CORS open
const MAX_AGE_MS = 12 * 3600 * 1000 // ECB publishes once a working day

const rate = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0
const valid = (r: Partial<Rates> | null | undefined): r is Rates =>
  !!r && typeof r.date === 'string' && FOREIGN.every((c) => rate(r[c]))

/** How many of a currency one of home's buys. */
export const perHome = (r: Record<string, unknown>, cur: Cur) => (cur === HOME_CUR ? 1 : Number(r[cur]))

export function convert(amount: number, from: Cur, to: Cur, r: Record<string, unknown>): number {
  return (amount / perHome(r, from)) * perHome(r, to)
}

export function fmtMoney(amount: number, cur: Cur): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: cur }).format(amount)
}

/** The last rates this device saw, or the built-in fallback. */
export function readRates(): Rates {
  try {
    const c = JSON.parse(localStorage.getItem(KEY) ?? 'null')
    if (valid(c)) return { ...c, source: 'cached' }
  } catch { /* no storage or bad JSON: fall back */ }
  return FALLBACK
}

/** Fetch today's rates and cache them; throws when offline or the reply looks wrong. */
export async function fetchRates(): Promise<Rates> {
  if (!FOREIGN.length) return FALLBACK
  const res = await fetch(API)
  if (!res.ok) throw new Error(`fx ${res.status}`)
  const j = await res.json()
  const r = { date: j?.date, ...Object.fromEntries(FOREIGN.map((c) => [c, j?.rates?.[c]])), at: Date.now() }
  if (!valid(r)) throw new Error('fx: unexpected reply')
  try { localStorage.setItem(KEY, JSON.stringify(r)) } catch { /* private mode: still use them now */ }
  return { ...r, source: 'live' }
}

/** Cached rates straight away, refreshed in the background when older than 12 hours. */
export function useRates(): Rates {
  const [rates, setRates] = useState(readRates)
  useEffect(() => {
    if (rates.source === 'cached' && Date.now() - (rates.at ?? 0) < MAX_AGE_MS) return
    fetchRates().then(setRates).catch(() => { /* offline: keep the last rates */ })
  }, [])
  return rates
}
