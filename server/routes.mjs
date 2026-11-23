// Driving and walking routes for the day maps: where you have a car (Oahu), a leg between two stops
// follows the roads instead of a straight line, and a walk follows the streets. The server asks the
// public OSRM routers (OpenStreetMap roads, free, no key: OSRM's own for driving, FOSSGIS's for
// walking) once per leg and keeps the answer in DATA/routes.json, since the roads don't change during
// the trip and the routers ask for at most about one request a second.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isMap, writeJson } from './util.mjs'

const OSRM = { car: 'https://router.project-osrm.org/route/v1/driving/', foot: 'https://routing.openstreetmap.de/routed-foot/route/v1/foot/' }
const GAP_MS = 1100 // between requests to the router
const MAX = 2000 // legs kept; the oldest go first
const SPOT = /^-?\d{1,3}(\.\d+)?,-?\d{1,2}(\.\d+)?$/

/** "lon,lat" with 5 decimals (about a metre), or null when it isn't a place on Earth. */
export function spot(s) {
  if (typeof s !== 'string' || !SPOT.test(s)) return null
  const [lon, lat] = s.split(',').map(Number)
  return Math.abs(lon) <= 180 && Math.abs(lat) <= 90 ? `${+lon.toFixed(5)},${+lat.toFixed(5)}` : null
}

/**
 * The line without the points a map can't show (Douglas-Peucker, within `tol` degrees, about 4 m):
 * a cross-island leg drops from about 1,300 points to a few hundred.
 */
export function simplify(line, tol = 0.00004) {
  const keep = new Uint8Array(line.length)
  keep[0] = keep[line.length - 1] = 1
  const todo = [[0, line.length - 1]]
  while (todo.length) {
    const [a, b] = todo.pop()
    const [x1, y1] = line[a], [x2, y2] = line[b], dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy)
    let far = 0, at = -1
    for (let i = a + 1; i < b; i++) {
      const [x, y] = line[i]
      const d = len ? Math.abs(dy * x - dx * y + x2 * y1 - y2 * x1) / len : Math.hypot(x - x1, y - y1)
      if (d > far) { far = d; at = i }
    }
    if (far > tol) { keep[at] = 1; todo.push([a, at], [at, b]) }
  }
  return line.filter((_, i) => keep[i])
}

/** OSRM's answer as we keep it: the road line (lon, lat to 5 decimals, simplified), km and minutes. */
export function toLeg(body) {
  const r = body?.code === 'Ok' ? body.routes?.[0] : null
  const coords = r?.geometry?.coordinates
  if (!Array.isArray(coords) || coords.length < 2) return null
  return { line: simplify(coords.map(([lon, lat]) => [+lon.toFixed(5), +lat.toFixed(5)])), km: +(r.distance / 1000).toFixed(1), min: Math.round(r.duration / 60) }
}

/** `fetch` is for tests: without it, the other server tests never reach the router. */
export function createRoutes({ dataDir, fetch: given }) {
  const get = given ?? fetch
  const file = join(dataDir, 'routes.json')
  let legs = new Map()
  try {
    const s = JSON.parse(readFileSync(file, 'utf8'))
    if (isMap(s)) legs = new Map(Object.entries(s))
  } catch (e) {
    if (e.code !== 'ENOENT') console.error('routes.json is unreadable; asking the router again')
  }
  let saveQ = Promise.resolve()
  const persist = () => (saveQ = saveQ.then(() => writeJson(file, Object.fromEntries(legs))).catch((e) => console.error('routes.json:', e.message)))

  // One request to the routers at a time, GAP_MS apart; the same leg asked twice shares one request.
  // A walk is kept as "foot:from;to", a drive as plain "from;to" (as before there were walks).
  const asking = new Map()
  let turn = Promise.resolve(), last = 0
  const keyOf = (from, to, by) => `${by === 'foot' ? 'foot:' : ''}${from};${to}`
  function ask(from, to, by) {
    const key = keyOf(from, to, by)
    if (asking.has(key)) return asking.get(key)
    const p = turn.then(async () => {
      const wait = last + GAP_MS - Date.now()
      if (wait > 0) await new Promise((r) => setTimeout(r, wait))
      last = Date.now()
      const r = await get(`${OSRM[by]}${from};${to}?overview=full&geometries=geojson`, {
        headers: { 'User-Agent': 'trip-planner (a private trip site; one request per leg, kept)' }, signal: AbortSignal.timeout(15000),
      })
      if (!r.ok) throw new Error(`router ${r.status}`)
      const leg = toLeg(await r.json())
      if (!leg) throw new Error('no route')
      legs.delete(key) // a refreshed leg moves to the newest end
      legs.set(key, leg)
      while (legs.size > MAX) legs.delete(legs.keys().next().value)
      persist()
      return leg
    })
    turn = p.catch(() => {})
    const shared = p.finally(() => asking.delete(key))
    asking.set(key, shared)
    return shared
  }

  return {
    /** GET /api/route?from=lon,lat&to=lon,lat[&by=foot] (signed in): { line, km, min }, 502 when the router can't say. False for other paths. */
    async handle(req, res, user, url) {
      if (url.pathname !== '/api/route') return false
      const send = (status, body, cache = 'no-store') => {
        res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': cache })
        res.end(JSON.stringify(body))
        return true
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, { error: 'method' })
      const from = spot(url.searchParams.get('from')), to = spot(url.searchParams.get('to'))
      if (!from || !to) return send(400, { error: 'bad-spot', message: 'Send from and to as lon,lat.' })
      const by = url.searchParams.get('by') === 'foot' ? 'foot' : 'car'
      const kept = legs.get(keyOf(from, to, by))
      if (kept) return send(200, kept, 'private, max-age=86400')
      if (!given && process.env.VITEST) return send(502, { error: 'route' })
      try {
        return send(200, await ask(from, to, by), 'private, max-age=86400')
      } catch (e) {
        console.log(`route ${keyOf(from, to, by)}: ${e.message}`)
        return send(502, { error: 'route' })
      }
    },
    flush: () => saveQ,
  }
}
