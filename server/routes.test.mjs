// Driving routes: each leg asked of the router once, then kept (also across a restart); bad spots and
// router failures answer without a line, so the map keeps its straight one. The router is a fake.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createRoutes, simplify, spot, toLeg } from './routes.mjs'

const tmp = () => mkdtempSync(join(tmpdir(), 'trip-routes-'))
const OK = { code: 'Ok', routes: [{ distance: 48321, duration: 2950, geometry: { coordinates: [[-158.0509091, 21.6648415], [-158.02, 21.6], [-157.8239, 21.27466]] } }] }
const router = (body = OK) => vi.fn(async () => ({ ok: true, json: async () => body }))

/** GET /api/route through the handler, as the server calls it. */
async function call(routes, query) {
  const res = { status: 0, headers: {}, body: '', writeHead(s, h) { this.status = s; this.headers = h }, end(b) { this.body = b } }
  const url = new URL(`http://x/api/route?${query}`)
  await routes.handle({ method: 'GET' }, res, { name: 'alex' }, url)
  return { status: res.status, cache: res.headers['Cache-Control'], body: JSON.parse(res.body) }
}

const LEG = 'from=-158.0509091,21.6648415&to=-157.8239,21.27466'

describe('route legs', () => {
  it('reads spots as lon,lat to 5 decimals and refuses anything else', () => {
    expect(spot('-158.0509091,21.6648415')).toBe('-158.05091,21.66484')
    expect(spot('21.6,-158.0, 1')).toBeNull()
    expect(spot('200,10')).toBeNull()
    expect(spot(null)).toBeNull()
  })

  it("keeps OSRM's line, km and minutes", () => {
    expect(toLeg(OK)).toEqual({ line: [[-158.05091, 21.66484], [-158.02, 21.6], [-157.8239, 21.27466]], km: 48.3, min: 49 })
    expect(toLeg({ code: 'NoRoute', routes: [] })).toBeNull()
  })

  it('drops the points of a straight stretch and keeps every bend', () => {
    const road = [[0, 0], [0.0005, 0.000001], [0.001, 0], [0.001, 0.001], [0.0015, 0.0010005], [0.002, 0.001]]
    expect(simplify(road)).toEqual([[0, 0], [0.001, 0], [0.001, 0.001], [0.002, 0.001]])
  })

  it('asks the router once per leg, by car, and answers from what it kept after a restart', async () => {
    const dataDir = tmp(), get = router()
    const routes = createRoutes({ dataDir, fetch: get })
    const [a, b] = await Promise.all([call(routes, LEG), call(routes, LEG)])
    expect(a).toEqual({ status: 200, cache: 'private, max-age=86400', body: toLeg(OK) })
    expect(b.body).toEqual(a.body)
    expect(get).toHaveBeenCalledTimes(1)
    expect(get.mock.calls[0][0]).toBe('https://router.project-osrm.org/route/v1/driving/-158.05091,21.66484;-157.8239,21.27466?overview=full&geometries=geojson')
    await routes.flush()

    const again = createRoutes({ dataDir, fetch: router() })
    expect((await call(again, LEG)).body).toEqual(a.body)
  })

  it('asks the walking router for a walk and keeps it apart from the drive', async () => {
    const get = router()
    const routes = createRoutes({ dataDir: tmp(), fetch: get })
    await call(routes, `${LEG}&by=foot`)
    await call(routes, LEG)
    await call(routes, `${LEG}&by=foot`)
    expect(get.mock.calls.map((c) => c[0].split('route/v1/')[0])).toEqual(['https://routing.openstreetmap.de/routed-foot/', 'https://router.project-osrm.org/'])
  })

  it('answers 400 for a bad spot and 502 when the router has no route, without keeping it', async () => {
    const get = router({ code: 'NoRoute', routes: [] })
    const routes = createRoutes({ dataDir: tmp(), fetch: get })
    expect((await call(routes, 'from=abc&to=1,2')).status).toBe(400)
    expect(await call(routes, LEG)).toMatchObject({ status: 502, body: { error: 'route' } })
    await call(routes, LEG)
    expect(get).toHaveBeenCalledTimes(2)
  })
})
