// The forecast for everyone: the server fetches Open-Meteo (free, no key) for the trip cities every
// 6 hours and keeps it in DATA/weather.json, so a restart doesn't fetch again early. After each
// refresh the assistant's cheapest model writes a few sentences per city about the trip days in the
// next five days, unless that city's forecast barely changed since its last brief.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { CITY, TRAVELERS, tripFor } from '../src/data/trip.ts'
import { addDays, fmtDate, localParts } from '../src/lib/time.ts'
import { fetchCity, toF, wxLabel } from '../src/lib/weather.ts'
import { isMap, writeJson } from './util.mjs'

const EVERY_MS = 6 * 3600e3
const RETRY_MS = 3600e3 // after a failed fetch; Open-Meteo is free, only the brief costs anything
const AHEAD = 5 // days a brief looks ahead
const CITIES = Object.keys(CITY)
const DASHES = new RegExp(`\\s*[${String.fromCharCode(0x2013, 0x2014)}]\\s*`, 'g') // the app never shows these
const SYSTEM = 'You write a short weather brief for four friends on a trip, read on a phone. Two or three plain sentences ' +
  'about what the weather means for their plans, for example "Rain Thursday: a good museum day." Temperatures in °F. ' +
  'You only have daily figures, so never guess the hour. No greeting, no lists, no markdown, no em or en dashes.'

/** What a city's brief is written from: each trip day there in the next five days that has a forecast, in °F. */
export function basisFor(city, days, forecast, nowMs) {
  const today = localParts(new Date(nowMs), city).date, last = addDays(today, AHEAD - 1)
  const dates = [...new Set(days.filter((d) => d.city === city && d.date >= today && d.date <= last).map((d) => d.date))].sort()
  return dates.filter((d) => forecast?.[d]).map((d) => {
    const w = forecast[d]
    return { date: d, sky: wxLabel(w.code), hi: toF(w.tmax), lo: toF(w.tmin), rain: w.pop }
  })
}

/** Same days and skies, temperatures within 3 °F and rain chances within 20 points: the last brief still holds. */
export const barelyChanged = (was, now) => Array.isArray(was) && was.length === now.length && was.every((a, i) => {
  const b = now[i]
  return a.date === b.date && a.sky === b.sky && Math.abs(a.hi - b.hi) <= 3 && Math.abs(a.lo - b.lo) <= 3 && Math.abs(a.rain - b.rain) < 20
})

const promptFor = (city, basis) => `${CITY[city].name}, the trip days in the next five days:\n` +
  basis.map((b) => `${fmtDate(b.date)}: ${b.sky}, high ${b.hi}°F, low ${b.lo}°F, ${b.rain}% chance of rain`).join('\n')

/**
 * `assistant.complete()` (server/assistant.mjs) writes the briefs, counted toward the trip's total.
 * `trips()` gives the trips whose days a brief covers (by default each traveller's trip as written in
 * the code). `fetch` is for tests.
 */
export function createWeather({ dataDir, assistant, fetch: given, trips = () => Object.keys(TRAVELERS).map((n) => tripFor(n)) }) {
  const get = given ?? fetch
  const file = join(dataDir, 'weather.json')
  // { at, cities: { [city]: { at, days } }, brief: { [city]: { at, text, dates, basis } } }
  let saved = { cities: {}, brief: {} }
  try {
    const s = JSON.parse(readFileSync(file, 'utf8'))
    if (isMap(s) && isMap(s.cities)) saved = { ...s, brief: isMap(s.brief) ? s.brief : {} }
  } catch (e) {
    if (e.code !== 'ENOENT') console.error('weather.json is unreadable; fetching the forecast again')
  }
  let saveQ = Promise.resolve()
  const persist = () => (saveQ = saveQ.then(() => writeJson(file, saved)).catch((e) => console.error('weather.json:', e.message)))

  /** A brief per city with trip days ahead; the last one stays while its forecast barely changed. */
  async function briefs(t) {
    const days = trips().flatMap((trip) => trip.days)
    const out = {}
    for (const city of CITIES) {
      const basis = basisFor(city, days, saved.cities[city]?.days, t), old = saved.brief[city]
      if (!basis.length) continue
      if (old && barelyChanged(old.basis, basis)) { out[city] = old; continue }
      const text = await assistant?.complete({ system: SYSTEM, prompt: promptFor(city, basis), maxTokens: 300, who: 'weather' })
      if (text) out[city] = { at: t, text: text.replace(DASHES, ' - '), dates: basis.map((b) => b.date), basis }
    }
    return out
  }

  /** Fetch every city (each on its own), then the briefs. True when every city came back. */
  async function refresh() {
    const got = await Promise.allSettled(CITIES.map((city) => fetchCity(city, get)))
    const t = Date.now()
    got.forEach((r, i) => {
      const city = CITIES[i]
      if (r.status === 'fulfilled') saved.cities[city] = { at: t, days: { ...saved.cities[city]?.days, ...r.value } }
      else console.log(`weather ${city}: ${r.reason?.message ?? r.reason}`)
    })
    if (!got.some((r) => r.status === 'fulfilled')) return false
    saved = { ...saved, at: t, brief: await briefs(t) }
    persist()
    return got.every((r) => r.status === 'fulfilled')
  }

  let timer, live = false
  const schedule = (ms) => { if (live) { clearTimeout(timer); timer = setTimeout(run, ms); timer.unref?.() } }
  async function run() {
    const ok = await refresh().catch((e) => { console.error('weather:', e.message); return false })
    schedule(ok ? EVERY_MS : RETRY_MS) // before the file is written, so the next refresh never waits on the disk
    await saveQ
  }

  const brief = () => Object.fromEntries(Object.entries(saved.brief).map(([city, { basis, ...b }]) => [city, b]))
  return {
    /** GET /api/weather (signed in): { at, cities: { [city]: { at, days } }, brief? }. False for other paths. */
    async handle(req, res, user, url) {
      if (url.pathname !== '/api/weather') return false
      const read = req.method === 'GET' || req.method === 'HEAD'
      res.writeHead(read ? 200 : 405, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify(read ? { at: saved.at, cities: saved.cities, ...(Object.keys(saved.brief).length ? { brief: brief() } : {}) } : { error: 'method' }))
      return true
    },
    /** Forecast by city and date, as the browser's lib/weather.ts keeps it: { [city]: { at, days } }. */
    forecast: () => saved.cities,
    /** Fetch now if any city's saved copy is 6 hours old (else once it is), then every 6 hours. */
    start() {
      // The other server tests build whole servers: only a test that passes `fetch` may reach Open-Meteo or Claude.
      if (!given && process.env.VITEST) return
      live = true
      // The oldest city, not the last refresh: a city that failed then is still owed its retry after a restart.
      const wait = Math.min(...CITIES.map((c) => saved.cities[c]?.at ?? 0)) + EVERY_MS - Date.now()
      if (wait > 0) schedule(wait)
      else return run()
    },
    stop() { live = false; clearTimeout(timer) },
  }
}
