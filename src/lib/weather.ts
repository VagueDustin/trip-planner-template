import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { CITY, DAYS, type TripDay } from '../data/trip'
import type { City } from '../data/types'

export interface Wx {
  code: number
  tmax: number // °C
  tmin: number
  pop: number // max chance of precipitation, %
  at?: number // when the forecast was fetched (ms, real clock); unknown when absent
}

/** A city's forecast as saved here and on the server: when it was fetched (ms) and each date's weather. */
export interface CityWx { at: number; days: Record<string, Wx> }
/** The server's few sentences about a city's coming trip days, and which days they cover. */
export interface Brief { at: number; text: string; dates: string[] }
/** GET /api/weather. */
export interface Served { at?: number; cities: Partial<Record<City, CityWx>>; brief?: Partial<Record<City, Brief>> }

const TZ: Record<City, string> = { honolulu: 'Pacific/Honolulu', tokyo: 'Asia/Tokyo', kyoto: 'Asia/Tokyo', osaka: 'Asia/Tokyo', seoul: 'Asia/Seoul' }
const MAX_AGE_MS = 6 * 3600 * 1000 // the server refreshes this often; `npm run dev` fetches Open-Meteo no more often
export const STALE_MS = 24 * 3600 * 1000
// Served by server/server.mjs, which fetches the forecast every 6 hours for everyone; `npm run dev` has no server.
const SERVED = import.meta.env?.DEV !== true

/** Over a day old (offline for a while): still worth showing with its age, but not for planning. */
export const isStale = (wx: Wx, nowMs = Date.now()) => wx.at !== undefined && nowMs - wx.at > STALE_MS

/** Did any day's forecast pass a day old between `since` and `nowMs`? */
export const wentStale = (m: Map<string, Wx>, since: number, nowMs: number) =>
  [...m.values()].some((w) => isStale(w, nowMs) && !isStale(w, since))

/** Open-Meteo daily forecast (free, no key; 16 days ahead). Only the city centre is sent. The server uses it too. */
export async function fetchCity(city: City, get: typeof fetch = fetch): Promise<Record<string, Wx>> {
  const c = CITY[city]
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${c.lat}&longitude=${c.lon}` +
    `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=${encodeURIComponent(TZ[city])}&forecast_days=16`
  const r = await get(url)
  if (!r.ok) throw new Error(`weather ${r.status}`)
  const d = (await r.json()).daily as Record<string, (number | string | null)[]>
  const out: Record<string, Wx> = {}
  ;(d.time as string[]).forEach((date, i) => {
    if (d.weather_code[i] == null) return
    out[date] = { code: d.weather_code[i] as number, tmax: d.temperature_2m_max[i] as number,
      tmin: d.temperature_2m_min[i] as number, pop: (d.precipitation_probability_max[i] as number) ?? 0 }
  })
  return out
}

const BRIEF = 'wx:brief'

function readCache(city: City): CityWx | null {
  try { return JSON.parse(localStorage.getItem('wx:' + city) ?? 'null') } catch { return null }
}
const save = (key: string, v: unknown) => { try { localStorage.setItem(key, JSON.stringify(v)) } catch { /* no storage */ } }

const CHECK_MS = 5 * 60 * 1000 // look for stale caches this often, so one never outlives 6 h by much

/** The server's copy of every city, as it last fetched them, with its brief. */
async function getServed(): Promise<Served> {
  const r = await fetch('/api/weather', { cache: 'no-store' })
  if (!r.ok) throw new Error(`weather ${r.status}`)
  return r.json()
}

/** Keep each city the server fetched more recently than this device, and the brief. True if a forecast was new. */
function saveServed(s: Served | null) {
  if (!s) return false
  const fresh = (Object.entries(s.cities) as [City, CityWx][]).filter(([city, c]) => c.at > (readCache(city)?.at ?? -1))
  for (const [city, c] of fresh) save('wx:' + city, { at: c.at, days: { ...readCache(city)?.days, ...c.days } })
  save(BRIEF, s.brief ?? {})
  return fresh.length > 0
}

/**
 * Bring every city whose cache is missing or older than MAX_AGE_MS up to date: from the server when
 * the app is served by it, else from Open-Meteo, each city on its own so one failing request can't
 * hide another city's fresh forecast. True if anything new was saved.
 */
export async function refreshStale(fetcher: (city: City) => Promise<Record<string, Wx>> = fetchCity, nowMs = Date.now(),
  served: (() => Promise<Served>) | null = SERVED ? getServed : null) {
  const stale = [...new Set(DAYS.map((d) => d.city))].filter((city) => {
    const cached = readCache(city)
    return !cached || nowMs - cached.at >= MAX_AGE_MS
  })
  if (!stale.length) return false
  if (served) return saveServed(await served().catch(() => null)) // offline: keep what we have
  const results = await Promise.allSettled(stale.map(async (city) => {
    const days = await fetcher(city)
    save('wx:' + city, { at: nowMs, days: { ...readCache(city)?.days, ...days } })
  }))
  return results.some((r) => r.status === 'fulfilled')
}

/** The server's few sentences about the weather ahead in a trip day's city, when they cover that day. */
export function briefFor(date: string): string | null {
  const city = DAYS.find((d) => d.date === date)?.city
  try {
    const b = city && (JSON.parse(localStorage.getItem(BRIEF) ?? 'null') as Served['brief'])?.[city]
    return b && b.dates.includes(date) ? b.text : null
  } catch { return null }
}

/** The saved forecast for each trip day (of the trip on screen, by default), each with the time it was fetched (`at`). */
export function cachedForecast(days: TripDay[] = DAYS): Map<string, Wx> {
  const m = new Map<string, Wx>()
  for (const d of days) {
    const c = readCache(d.city)
    const w = c?.days[d.date]
    if (w) m.set(d.date, { ...w, at: c.at })
  }
  return m
}

/**
 * Forecast for each of these trip days (the trip on screen), from cache first and refreshed once it
 * is 6 hours old. The map is keyed by date only, so it is rebuilt whenever the days change: another
 * person's Nov 14 can be in Tokyo while the group's is in Seoul.
 */
export function useWeather(now: Date, days: TripDay[]): Map<string, Wx> {
  const [saved, setSaved] = useState(0)
  const wx = useMemo(() => cachedForecast(days), [days, saved])
  const built = useRef(Date.now())
  useEffect(() => {
    let live = true
    // Staleness uses the real clock: cache timestamps are real even when ?now= simulates a trip day.
    refreshStale().then((fresh) => {
      const t = Date.now()
      // Offline nothing new arrives, but a forecast that just passed a day old must stop steering
      // the plan, so the plan gets a new map to re-read.
      if (live && (fresh || wentStale(cachedForecast(days), built.current, t))) { built.current = t; setSaved((n) => n + 1) }
    })
    return () => { live = false }
  }, [Math.floor(now.getTime() / CHECK_MS), days])
  return wx
}

export function wxLabel(code: number): string {
  if (code === 0) return 'Clear'
  if (code <= 2) return 'Partly cloudy'
  if (code === 3) return 'Cloudy'
  if (code === 45 || code === 48) return 'Fog'
  if (code >= 95) return 'Thunderstorms'
  if (code >= 71 && code <= 77) return 'Snow'
  if (code >= 80 && code <= 82) return 'Showers'
  if (code >= 51 && code <= 67) return code <= 57 ? 'Drizzle' : 'Rain'
  return 'Mixed'
}

export const toF = (c: number) => Math.round(c * 9 / 5 + 32)

/** How the forecast shifts an idea's score: indoor ideas up on wet days, outdoor ones down. */
export function weatherBoost(tags: string[], wx: Wx | undefined): number {
  if (!wx) return 0
  const outdoor = tags.some((t) => t === 'hiking' || t === 'nature' || t === 'day-trip')
  if (wx.pop >= 60) return (tags.includes('rainy-day') ? 3 : 0) - (outdoor ? 3 : 0)
  if (wx.pop <= 20 && wx.code <= 3) return outdoor || tags.includes('photography') ? 1 : 0
  return 0
}
