// The server's forecast: fetched every 6 hours for everyone, kept across restarts, a short brief
// after each refresh unless the forecast barely changed, and only for people who are signed in.
// Open-Meteo and the assistant are fakes: no network.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TRAVELERS, tripFor } from '../src/data/trip.ts'
import { createTripServer } from './server.mjs'
import { hashPassword } from './util.mjs'
import { barelyChanged, createWeather } from './weather.mjs'

const T0 = Date.parse('2027-10-31T15:30:00Z') // 00:30 on Nov 1 in Tokyo: everyone is in Tokyo, the next 18 hours stay on Nov 1
const H = 3600e3
const tmp = () => mkdtempSync(join(tmpdir(), 'trip-weather-'))

/** A fake Open-Meteo: 16 days from Oct 31, every day `hi` °C, as `forecast.hi` is when it's asked. */
function openMeteo(forecast = { hi: 18 }) {
  const time = Array.from({ length: 16 }, (_, i) => new Date(Date.parse('2027-10-31') + i * 864e5).toISOString().slice(0, 10))
  return vi.fn(async () => ({
    ok: true,
    json: async () => ({ daily: { time, weather_code: time.map(() => 61), temperature_2m_max: time.map(() => forecast.hi),
      temperature_2m_min: time.map(() => forecast.hi - 8), precipitation_probability_max: time.map(() => 70) } }),
  }))
}
const brief = (text = 'Rain most days: good museum weather.') => ({ complete: vi.fn(async () => text) })

afterEach(() => { vi.useRealTimers() })

describe('weather refresh', () => {
  it('fetches every trip city for 16 days at start, then every 6 hours until stopped', async () => {
    vi.useFakeTimers({ now: T0 })
    const get = openMeteo()
    const w = createWeather({ dataDir: tmp(), assistant: brief(), fetch: get })
    await w.start()
    expect(get).toHaveBeenCalledTimes(5)
    expect(get.mock.calls.map(([url]) => url).join(' ')).toMatch(/latitude=35\.6812.*forecast_days=16/)
    await vi.advanceTimersByTimeAsync(6 * H - 60e3)
    expect(get).toHaveBeenCalledTimes(5)
    await vi.advanceTimersByTimeAsync(60e3)
    expect(get).toHaveBeenCalledTimes(10)
    await vi.advanceTimersByTimeAsync(6 * H)
    expect(get).toHaveBeenCalledTimes(15)
    w.stop()
    await vi.advanceTimersByTimeAsync(24 * H)
    expect(get).toHaveBeenCalledTimes(15)
    expect(w.forecast().tokyo).toMatchObject({ at: T0 + 12 * H, days: { '2027-11-01': { code: 61, tmax: 18, tmin: 10, pop: 70 } } })
  })

  it('tries again in an hour when Open-Meteo is down', async () => {
    vi.useFakeTimers({ now: T0 })
    const get = vi.fn(async () => ({ ok: false, status: 503 }))
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const w = createWeather({ dataDir: tmp(), assistant: brief(), fetch: get })
    await w.start()
    await vi.advanceTimersByTimeAsync(H)
    expect(get).toHaveBeenCalledTimes(10)
    expect(w.forecast()).toEqual({})
    w.stop()
  })

  it('keeps the saved copy across a restart and keeps to the 6 hour schedule', async () => {
    vi.useFakeTimers({ now: T0 })
    const dataDir = tmp()
    const first = createWeather({ dataDir, assistant: brief(), fetch: openMeteo() })
    await first.start()
    first.stop()
    await vi.advanceTimersByTimeAsync(2 * H)
    const get = openMeteo()
    const again = createWeather({ dataDir, assistant: brief(), fetch: get })
    expect(again.forecast()).toEqual(first.forecast())
    await again.start()
    expect(get).not.toHaveBeenCalled() // 2 hours old: no early fetch for a restart
    await vi.advanceTimersByTimeAsync(4 * H)
    expect(get).toHaveBeenCalledTimes(5)
    again.stop()
  })

  it('fetches right away after a restart when a city missed the last refresh', async () => {
    vi.useFakeTimers({ now: T0 })
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const dataDir = tmp(), good = openMeteo()
    const seoulDown = vi.fn(async (url) => (url.includes('latitude=37.5665') ? { ok: false, status: 503 } : good(url)))
    const first = createWeather({ dataDir, assistant: brief(), fetch: seoulDown })
    await first.start()
    first.stop()
    expect(first.forecast()).not.toHaveProperty('seoul')
    await vi.advanceTimersByTimeAsync(H / 2) // a deploy inside the hour before Seoul's retry
    const get = openMeteo()
    const again = createWeather({ dataDir, assistant: brief(), fetch: get })
    await again.start()
    expect(get).toHaveBeenCalledTimes(5)
    expect(again.forecast()).toHaveProperty('seoul')
    again.stop()
  })
})

describe('weather brief', () => {
  it('asks for one per city with trip days ahead, and skips it while the forecast barely changes', async () => {
    vi.useFakeTimers({ now: T0 })
    const forecast = { hi: 18 }
    const dash = String.fromCharCode(0x2014)
    const assistant = brief(`Rain most days ${dash} good museum weather.`)
    const w = createWeather({ dataDir: tmp(), assistant, fetch: openMeteo(forecast) })
    await w.start()
    expect(assistant.complete).toHaveBeenCalledTimes(1) // Tokyo only: nobody is in Honolulu or Seoul in the next five days
    const ask = assistant.complete.mock.calls[0][0]
    expect(ask).toMatchObject({ who: 'weather', maxTokens: 300 })
    expect(ask.system).toMatch(/°F/)
    expect(ask.prompt).toMatch(/^Tokyo/)
    expect(ask.prompt).toContain('Mon, Nov 1: Rain, high 64°F, low 50°F, 70% chance of rain')
    expect(ask.prompt).not.toContain('Nov 6')
    const res = { writeHead: vi.fn(), end: vi.fn() }
    await w.handle({ method: 'GET' }, res, { name: 'sam', role: 'viewer' }, new URL('http://x/api/weather'))
    expect(JSON.parse(res.end.mock.calls[0][0]).brief).toEqual({ tokyo: { at: T0, text: 'Rain most days - good museum weather.',
      dates: ['2027-11-01', '2027-11-02', '2027-11-03', '2027-11-04', '2027-11-05'] } })

    forecast.hi = 19 // 2 °F warmer: the same brief still holds
    await vi.advanceTimersByTimeAsync(6 * H)
    expect(assistant.complete).toHaveBeenCalledTimes(1)
    forecast.hi = 24 // 11 °F warmer
    await vi.advanceTimersByTimeAsync(6 * H)
    expect(assistant.complete).toHaveBeenCalledTimes(2)
    w.stop()
  })

  it('writes a new one when a day moves into the five days, and none with the assistant off', async () => {
    vi.useFakeTimers({ now: T0 })
    const assistant = brief()
    const w = createWeather({ dataDir: tmp(), assistant, fetch: openMeteo() })
    await w.start()
    await vi.advanceTimersByTimeAsync(24 * H) // Nov 2 in Tokyo: Nov 6 is now ahead
    expect(assistant.complete).toHaveBeenCalledTimes(2)
    w.stop()

    const off = createWeather({ dataDir: tmp(), assistant: { complete: async () => null }, fetch: openMeteo() })
    await off.start()
    off.stop()
    const res = { writeHead: vi.fn(), end: vi.fn() }
    await off.handle({ method: 'GET' }, res, { name: 'sam', role: 'viewer' }, new URL('http://x/api/weather'))
    expect(JSON.parse(res.end.mock.calls[0][0])).not.toHaveProperty('brief')
  })

  it('covers the days people entered, not only the trips in the code', async () => {
    vi.useFakeTimers({ now: Date.parse('2027-11-13T15:30:00Z') }) // 00:30 on Nov 14: Alex and Sam are in Korea
    const stayLonger = { flights: [
      { id: 'in', code: 'JL61', airline: 'JAL', from: 'LAX', to: 'NRT', depart: '2027-10-29T11:00:00-07:00', arrive: '2027-10-30T15:30:00+09:00' },
      { id: 'home', code: 'JL62', airline: 'JAL', from: 'NRT', to: 'LAX', depart: '2027-11-19T17:00:00+09:00', arrive: '2027-11-19T10:00:00-08:00' },
    ] }
    const asked = async (trips) => {
      const assistant = brief()
      const w = createWeather({ dataDir: tmp(), assistant, fetch: openMeteo(), ...(trips ? { trips } : {}) })
      await w.start()
      w.stop()
      return assistant.complete.mock.calls.map(([a]) => a.prompt.split(',')[0])
    }
    expect(await asked()).toEqual(['Seoul']) // by the code, nobody is in Japan after Nov 13
    expect(await asked(() => Object.keys(TRAVELERS).map((n) => tripFor(n, n === 'jordan' ? stayLonger : undefined))))
      .toEqual(['Tokyo', 'Seoul'])
  })

  it('judges small changes as barely changed and anything else as new', () => {
    const day = { date: '2027-11-01', sky: 'Rain', hi: 64, lo: 50, rain: 70 }
    expect(barelyChanged([day], [{ ...day, hi: 67, lo: 47, rain: 89 }])).toBe(true)
    expect(barelyChanged([day], [{ ...day, hi: 68 }])).toBe(false)
    expect(barelyChanged([day], [{ ...day, rain: 50 }])).toBe(false)
    expect(barelyChanged([day], [{ ...day, sky: 'Clear' }])).toBe(false)
    expect(barelyChanged([day], [day, { ...day, date: '2027-11-02' }])).toBe(false)
    expect(barelyChanged(undefined, [day])).toBe(false)
  })
})

describe('GET /api/weather', () => {
  it('needs a session, and gives the saved forecast and brief', async () => {
    const dir = tmp(), root = join(dir, 'site'), dataDir = join(dir, 'data')
    mkdirSync(root, { recursive: true })
    mkdirSync(dataDir, { recursive: true })
    writeFileSync(join(root, 'index.html'), '<!doctype html>')
    writeFileSync(join(dataDir, 'users.json'), JSON.stringify({ sam: { role: 'viewer', hash: await hashPassword('sam-pass-12'), since: new Date(Date.now() - 1000).toISOString() } }))
    const at = Date.now()
    const days = { '2027-11-01': { code: 0, tmax: 18, tmin: 9, pop: 5 } }
    writeFileSync(join(dataDir, 'weather.json'), JSON.stringify({
      at, cities: { tokyo: { at, days } },
      brief: { tokyo: { at, text: 'Clear and mild.', dates: ['2027-11-01'], basis: [] } },
    }))
    const { server } = await createTripServer({ root, dataDir, env: {} })
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
    const base = `http://127.0.0.1:${server.address().port}`
    try {
      const out = await fetch(base + '/api/weather')
      expect(out.status).toBe(401)
      const login = await fetch(base + '/login', { method: 'POST', redirect: 'manual', body: new URLSearchParams({ username: 'sam', password: 'sam-pass-12' }) })
      const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0]
      const r = await fetch(base + '/api/weather', { headers: { cookie } })
      expect(r.status).toBe(200)
      expect(await r.json()).toEqual({ at, cities: { tokyo: { at, days } }, brief: { tokyo: { at, text: 'Clear and mild.', dates: ['2027-11-01'] } } })
      expect((await fetch(base + '/api/weather', { method: 'POST', headers: { cookie } })).status).toBe(405)
    } finally {
      await new Promise((ok) => server.close(ok))
    }
  }, 20000)
})
