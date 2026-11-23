import type { City } from '../data/types'
import { CITY } from '../data/trip'
import { distanceM } from './geo'

// Train legs on the day maps, the way you'd ride them: scripts/build-rail.mjs keeps OpenStreetMap's
// rail lines around Tokyo and from Seoul to Pyeongtaek in the trip's rail/ folder, and route() finds the
// quickest trip on them between two places (Dijkstra by minutes): walk to a station within about a
// kilometre, ride, change trains, walk the rest. The timeline's own minutes stay lib/plan.ts's rough
// rule; this only draws the way.

type Pt = [number, number] // lon, lat

/** rail/<region>.json as scripts/build-rail.mjs writes it; coordinates in 1e-5 degrees. */
export interface RailData {
  // kind 0 metro, light rail or monorail; 1 train; 2 high-speed. wait: minutes to board a line that runs a few times an hour.
  lines: [name: string, colour: string, kind: number, wait?: number][]
  stations: [x: number, y: number, name: string][]
  segs: [a: number, b: number, line: number, track: number[]][] // track from a to b: x, y, then dx, dy pairs
}

export type Part =
  | { kind: 'walk'; line: Pt[] }
  | { kind: 'ride'; line: Pt[]; name: string; color: string; from: string; to: string; stops: number }
export interface Trip { parts: Part[]; min: number }

const WALK_M_MIN = 75 // as lib/plan.ts walks
const REACH_M = 1000 // stations you'd walk to; with none that close, the nearest within FAR_M
const FAR_M = 5000
const CHANGE_M = 300 // stations this close are a change on foot
const CHANGE_MIN = 5 // a change of trains, on top of its walk
const STOP_MIN = 1 // slowing, the stop and pulling away again

/**
 * Minutes between two stops `km` apart: the stop, then 200 km/h on a Shinkansen, KTX or SRT, else
 * faster the further apart the stops (50 km/h between subway stops a kilometre apart, up to 100 on
 * express and mainline runs), so Tokyo Metro averages about 30 km/h and Line 1 south of Suwon twice that.
 */
const hopMin = (km: number, kind: number) => STOP_MIN + (km * 60) / (kind === 2 ? 200 : Math.min(100, Math.max(50, 30 + 15 * km)))

interface Net {
  data: RailData
  st: Pt[]
  track: Pt[][] // each segment's track from a to b
  plat: { st: number; line: number }[] // a line at a station
  ride: [to: number, min: number, seg: number][][]
  change: [to: number, min: number][][]
  atStation: number[][]
}

const decode = (t: number[]): Pt[] => {
  const out: Pt[] = []
  for (let i = 0, x = 0, y = 0; i < t.length; i += 2) out.push([(x += t[i]) / 1e5, (y += t[i + 1]) / 1e5])
  return out
}
const metres = (a: Pt, b: Pt) => distanceM(a[1], a[0], b[1], b[0])
const length = (line: Pt[]) => line.reduce((m, p, i) => (i ? m + metres(line[i - 1], p) : 0), 0)

/** The network ready to route on: a node per line at each station, rides between them and changes. */
export function prepare(data: RailData): Net {
  const st = data.stations.map(([x, y]): Pt => [x / 1e5, y / 1e5])
  const plat: Net['plat'] = [], ride: Net['ride'] = [], change: Net['change'] = []
  const atStation: number[][] = st.map(() => [])
  const ids = new Map<string, number>()
  const platform = (s: number, line: number) => {
    const k = `${s}:${line}`
    let p = ids.get(k)
    if (p === undefined) { ids.set(k, p = plat.length); plat.push({ st: s, line }); ride.push([]); change.push([]); atStation[s].push(p) }
    return p
  }
  const track = data.segs.map(([a, b, line, t], i) => {
    const geo = decode(t), min = hopMin(length(geo) / 1000, data.lines[line][2])
    const pa = platform(a, line), pb = platform(b, line)
    ride[pa].push([pb, min, i])
    ride[pb].push([pa, min, i])
    return geo
  })
  // Changes: between lines at one station, and on foot to a station close by. Sorted by latitude,
  // only stations within CHANGE_M north of each one are measured.
  const order = st.map((_, i) => i).sort((i, j) => st[i][1] - st[j][1])
  const near = CHANGE_M / 111000
  for (let oi = 0; oi < order.length; oi++) {
    const s = order[oi]
    const close: [number, number][] = [[s, 0]]
    for (let oj = oi + 1; oj < order.length && st[order[oj]][1] - st[s][1] < near; oj++) {
      const d = metres(st[s], st[order[oj]])
      if (d <= CHANGE_M) close.push([order[oj], d])
    }
    for (const [t, d] of close) for (const p of atStation[s]) for (const q of atStation[t]) {
      if (plat[p].line === plat[q].line) continue
      const min = CHANGE_MIN + d / WALK_M_MIN
      change[p].push([q, min])
      if (t !== s) change[q].push([p, min])
    }
  }
  return { data, st, track, plat, ride, change, atStation }
}

/** Stations to walk to from a place, with the metres. */
function reach(net: Net, at: Pt): [number, number][] {
  const all = net.st.map((p, i): [number, number] => [i, Math.abs(p[1] - at[1]) < 0.05 ? metres(at, p) : Infinity])
  const close = all.filter(([, d]) => d <= REACH_M)
  if (close.length) return close
  const nearest = all.reduce((a, b) => (b[1] < a[1] ? b : a), [-1, Infinity])
  return nearest[1] <= FAR_M ? [nearest] : []
}

/** A minimal binary heap of [minutes, state]. */
class Queue {
  private h: [number, number][] = []
  get size() { return this.h.length }
  push(x: [number, number]) {
    const h = this.h
    let i = h.push(x) - 1
    while (i > 0) { const p = (i - 1) >> 1; if (h[p][0] <= x[0]) break; h[i] = h[p]; i = p }
    h[i] = x
  }
  pop(): [number, number] {
    const h = this.h, top = h[0], last = h.pop()!
    if (h.length) {
      let i = 0
      for (;;) {
        let c = 2 * i + 1
        if (c >= h.length) break
        if (c + 1 < h.length && h[c + 1][0] < h[c][0]) c++
        if (h[c][0] >= last[0]) break
        h[i] = h[c]; i = c
      }
      h[i] = last
    }
    return top
  }
}

/**
 * The quickest way by train from a to b, as walk, rides (one per line, with its name and colour) and
 * the walks between them, or null when no station is in reach of one end. A trip always rides at
 * least once: the timeline counts every hop longer than a walk as a train.
 */
export function route(net: Net, a: Pt, b: Pt): Trip | null {
  const from = reach(net, a), to = new Map(reach(net, b))
  if (!from.length || !to.size) return null
  const { plat, ride, change, data } = net
  const wait = (p: number) => data.lines[plat[p].line][3] ?? 0
  // State 2p is on platform p before any ride, 2p + 1 after one; END is arriving at b.
  const END = plat.length * 2, best = new Float64Array(END + 1).fill(Infinity), prev = new Int32Array(END + 1).fill(-1), via = new Int32Array(END + 1).fill(-1)
  const q = new Queue()
  const go = (s: number, min: number, from: number, seg: number) => {
    if (min >= best[s]) return
    best[s] = min; prev[s] = from; via[s] = seg
    q.push([min, s])
  }
  for (const [s, d] of from) for (const p of net.atStation[s]) go(2 * p, d / WALK_M_MIN + wait(p), -1, -1)
  while (q.size) {
    const [min, s] = q.pop()
    if (min > best[s]) continue
    if (s === END) break
    const p = s >> 1, rode = s & 1
    for (const [t, m, seg] of ride[p]) go(2 * t + 1, min + m, s, seg)
    if (!rode) continue
    for (const [t, m] of change[p]) go(2 * t + 1, min + m + wait(t), s, -1)
    const walk = to.get(plat[p].st)
    if (walk !== undefined) go(END, min + walk / WALK_M_MIN, s, -1)
  }
  if (best[END] === Infinity) return null

  // Back from the end: each segment ridden (to station `at`) and each change (seg -1), in order.
  const steps: { seg: number; at: number }[] = []
  for (let s = prev[END]; s !== -1; s = prev[s]) if (via[s] !== -1 || prev[s] !== -1) steps.unshift({ seg: via[s], at: plat[s >> 1].st })
  const parts: Part[] = []
  let here: Pt = a, changed = true
  for (const { seg, at } of steps) {
    if (seg === -1) { changed = true; continue }
    const [sa, sb, line] = data.segs[seg]
    const geo = at === sb ? net.track[seg] : [...net.track[seg]].reverse()
    const last = parts[parts.length - 1]
    if (!changed && last.kind === 'ride') {
      last.line.push(...geo.slice(1)); last.to = data.stations[at][2]; last.stops++
    } else {
      parts.push({ kind: 'walk', line: [here, geo[0]] })
      parts.push({ kind: 'ride', line: [...geo], name: data.lines[line][0], color: data.lines[line][1], from: data.stations[at === sb ? sa : sb][2], to: data.stations[at][2], stops: 1 })
    }
    here = geo[geo.length - 1]
    changed = false
  }
  parts.push({ kind: 'walk', line: [here, b] })
  // Both ends nearest the same station: an out-and-back ride is no route, so the leg stays straight.
  const rides = parts.filter((p) => p.kind === 'ride')
  if (rides.length && rides[0].from === rides[rides.length - 1].to) return null
  return { parts, min: Math.round(best[END]) }
}

// Each city's network is the file its `rail` names in trip.json (built by scripts/build-rail.mjs).
const URLS = import.meta.glob<string>('@trip/rail/*.json', { query: '?url', import: 'default', eager: true })
const fileFor = (city: City) => Object.entries(URLS).find(([path]) => path.endsWith(`/rail/${CITY[city]?.rail}.json`))?.[1]
const nets = new Map<string, Promise<Net | null>>()

/** The city's network, fetched once (it is part of the cached app, so it works offline); null where there is none or it can't load. */
export function railFor(city: City): Promise<Net | null> {
  const url = fileFor(city)
  if (!url) return Promise.resolve(null)
  let p = nets.get(url)
  if (!p) {
    p = fetch(url).then((r) => (r.ok ? r.json() : null)).then((d: RailData | null) => (d ? prepare(d) : null)).catch(() => null)
    p.then((n) => { if (!n) nets.delete(url) })
    nets.set(url, p)
  }
  return p
}
