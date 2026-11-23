// Builds the rail networks the day maps route train legs on (src/lib/rail.ts): every subway, train,
// light rail and monorail route OpenStreetMap has in each network's box (trip.json `rail`), from
// the public Overpass API. Each region becomes one file in the trip's rail/ folder: the stations, the stretch
// of track between each pair of consecutive stops (simplified to about 10 m) and each line's English
// name, colour, kind and wait to board. Run it again to pick up new or changed lines (a few minutes;
// the public Overpass servers are often busy, so it waits and retries):
//
//   node scripts/build-rail.mjs                 both regions
//   node scripts/build-rail.mjs korea           one region
//   node scripts/build-rail.mjs --raw .rail-raw keeps the downloads there and reuses them next time
//
// When Overpass doesn't answer at all, read Geofabrik's extracts instead (about 520 and 290 MB; keep
// them out of the repo, in a temp folder), with pyosmium in the project's .venv:
//
//   .venv/Scripts/python -m pip install osmium
//   curl -LO https://download.geofabrik.de/asia/japan/kanto-latest.osm.pbf        (into the temp folder)
//   curl -LO https://download.geofabrik.de/asia/south-korea-latest.osm.pbf
//   node scripts/build-rail.mjs --pbf <temp folder>   (scripts/rail_extract.py reads them; the same data as Overpass)
//
// The example's rail/ was built this way on 2026-10-27, when no Overpass server answered.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { simplify } from '../server/routes.mjs'
import { readTrip, TRIP_DIR } from '../trip-dir.mjs'

// `rail` in trip.json: each network's box (south, west, north, east: wide enough for the day trips and
// the airport) and the Geofabrik extract it is cut from. A city names its network with its own `rail`.
const RAIL = readTrip('trip.json').rail ?? {}
const REGIONS = Object.fromEntries(Object.entries(RAIL).map(([k, r]) => [k, r.box]))
const PBF = Object.fromEntries(Object.entries(RAIL).map(([k, r]) => [k, r.pbf]))
const PYTHON = process.platform === 'win32' ? '.venv/Scripts/python' : '.venv/bin/python'
const SERVERS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter']
const ROUTES = 'rel[type=route][route~"^(subway|train|light_rail|monorail)$"]'
const TRACK = 'way(r)[railway~"^(rail|subway|light_rail|monorail|narrow_gauge|tram|construction|preserved)$"]'
const OUT = join(TRIP_DIR, 'rail')
const SAME_NAME_M = 700 // stops with one name this close are one station (big stations spread out)
const UNNAMED_M = 150 // a stop without a name joins the nearest station this close
// Through services repeat the lines they run over (Chiyoda-Joban, the "bypass" lines); the lines themselves are enough.
const THROUGH = /直通|through|bypass/i
const FAST = /新幹線|shinkansen|KTX|SRT|고속철도/i

const args = process.argv.slice(2)
const flag = (f) => (args.includes(f) ? args[args.indexOf(f) + 1] : null)
const pbfAt = flag('--pbf'), rawAt = flag('--raw') ?? pbfAt
const only = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'))

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** One Overpass query, retried across the public servers with a growing wait while they're busy. */
async function overpass(query, label) {
  const file = rawAt && join(rawAt, `${label}.json`)
  if (file) try { return JSON.parse(readFileSync(file, 'utf8')) } catch { /* not downloaded yet */ }
  for (let i = 0; i < 14; i++) {
    const url = SERVERS[i % SERVERS.length]
    try {
      const r = await fetch(url, { method: 'POST', body: new URLSearchParams({ data: query }),
        headers: { 'User-Agent': 'trip-planner build-rail (a private trip site; run by hand)' }, signal: AbortSignal.timeout(900_000) })
      const text = await r.text()
      if (r.ok && text.startsWith('{')) {
        const j = JSON.parse(text)
        if (j.remark && /error|timed out|out of memory/i.test(j.remark)) throw new Error(j.remark)
        if (file) { mkdirSync(rawAt, { recursive: true }); writeFileSync(file, text) }
        return j
      }
      console.log(`${label}: ${new URL(url).host} said ${r.status}`)
    } catch (e) {
      console.log(`${label}: ${new URL(url).host} failed: ${e.message}`)
    }
    await sleep(Math.min(30_000 * 2 ** Math.floor(i / SERVERS.length), 240_000))
  }
  throw new Error(`${label}: no Overpass server answered`)
}

const R = Math.PI / 180
/** Metres between two [lon, lat]. */
function metres([x1, y1], [x2, y2]) {
  const h = Math.sin(((y2 - y1) * R) / 2) ** 2 + Math.cos(y1 * R) * Math.cos(y2 * R) * Math.sin(((x2 - x1) * R) / 2) ** 2
  return 12742000 * Math.asin(Math.sqrt(h))
}

/**
 * The name people say: "Tokyo Metro Hibiya Line (Naka-meguro --> Kita-Senju)" is "Hibiya Line",
 * "Seoul Metropolitan Subway Line 1" is "Line 1"; a Japanese name loses its direction (" : 中目黒→北千住").
 */
export const lineName = (s) => s.replace(/\s*[(（].*$/, '').replace(/\s*[:：].*$/, '').replace(/\s+/g, ' ').trim()
  .replace(/^(Tokyo Metro|Toei|Seoul Metropolitan Subway|Seoul Subway|Seoul Metro) (?=\S)/, '')

// Long dashes in OpenStreetMap names become hyphens (the house style); built from char codes on purpose.
const DASHES = new RegExp(`\\s*[${String.fromCharCode(0x2013, 0x2014)}]\\s*`, 'g')
const plain = (s) => s.replace(DASHES, ' - ')

const colourOf = (c) => (typeof c === 'string' && /^(#[0-9a-f]{3}|#[0-9a-f]{6}|[a-z]{3,20})$/i.test(c.trim()) ? c.trim().toLowerCase() : null)
/** A steady colour of its own for a line OpenStreetMap gives none (most Shinkansen and long-distance trains). */
function hashColour(s) {
  let h = 0
  for (const ch of s) h = (h * 31 + ch.codePointAt(0)) >>> 0
  return `hsl(${h % 360}, 65%, 45%)`
}

/**
 * The way along a route's own track between two of its nodes, fewest nodes first: between two
 * consecutive stops there is one way along the line, give or take a crossover a few metres across.
 */
function trackPath(adj, at, from, to) {
  const prev = new Map([[from, from]])
  for (let i = 0, queue = [from]; i < queue.length && !prev.has(to); i++)
    for (const m of adj.get(queue[i]) ?? []) if (!prev.has(m)) { prev.set(m, queue[i]); queue.push(m) }
  if (!prev.has(to)) return null
  const path = [to]
  while (path[path.length - 1] !== from) path.push(prev.get(path[path.length - 1]))
  return path.reverse().map((n) => at.get(n))
}

/** The region's network as src/lib/rail.ts reads it (format in its RailData). */
export function buildRegion(meta, tracks) {
  const nodes = new Map(), at = new Map(), wayNodes = new Map(), masterOf = new Map(), routes = []
  for (const e of meta.elements) {
    if (e.type === 'node') nodes.set(e.id, e)
    else if (e.tags?.type === 'route_master') for (const m of e.members ?? []) masterOf.set(m.ref, e)
    else if (e.type === 'relation') routes.push(e)
  }
  for (const w of tracks.elements) {
    if (w.type !== 'way' || !w.geometry) continue
    w.nodes.forEach((id, i) => w.geometry[i] && at.set(id, [w.geometry[i].lon, w.geometry[i].lat]))
    wayNodes.set(w.id, w.nodes.filter((id) => at.has(id)))
  }

  const stations = [] // { pt, name, sum: [lon, lat], n }
  const stationFor = (pt, name) => {
    let best = null, bestD = Infinity
    for (const s of stations) {
      const d = metres(pt, s.pt)
      if ((name ? s.name === name && d < SAME_NAME_M : d < UNNAMED_M) && d < bestD) { best = s; bestD = d }
    }
    if (!best) stations.push(best = { pt, name: name ?? '', en: '', sum: [0, 0], n: 0, id: stations.length })
    best.sum[0] += pt[0]; best.sum[1] += pt[1]; best.n++
    if (!best.name && name) best.name = name
    return best
  }

  const lines = new Map(), segs = new Map()
  let straight = 0, skipped = 0
  for (const r of routes) {
    const t = r.tags ?? {}, master = masterOf.get(r.id)?.tags ?? {}
    const full = t['name:en'] || master['name:en'] || t.name || master.name || t.ref || ''
    if (THROUGH.test(`${t.name ?? ''} ${t['name:en'] ?? ''}`) || !full) { skipped++; continue }
    // Track first: the ways of this route, as a graph of their nodes.
    const adj = new Map()
    const link = (a, b) => { adj.set(a, [...(adj.get(a) ?? []), b]); adj.set(b, [...(adj.get(b) ?? []), a]) }
    for (const m of r.members) if (m.type === 'way') { const ns = wayNodes.get(m.ref); if (ns) for (let i = 1; i < ns.length; i++) link(ns[i - 1], ns[i]) }
    if (!adj.size) { skipped++; continue }
    const trackNodes = [...adj.keys()]
    const onTrack = (n) => {
      if (adj.has(n.id)) return n.id
      let best = null, bestD = 300
      for (const id of trackNodes) { const d = metres([n.lon, n.lat], at.get(id)); if (d < bestD) { best = id; bestD = d } }
      return best
    }
    // The stops in order; routes mapped with platforms only use those.
    let stops = r.members.filter((m) => m.type === 'node' && /^stop/.test(m.role)).map((m) => nodes.get(m.ref)).filter(Boolean)
    if (stops.length < 2) stops = r.members.filter((m) => m.type === 'node' && /^platform/.test(m.role)).map((m) => nodes.get(m.ref)).filter(Boolean)
    const placed = stops.map((n) => ({ n, track: onTrack(n) })).filter((s) => s.track !== null)
      .filter((s, i, all) => i === 0 || s.track !== all[i - 1].track)
    if (placed.length < 2) { skipped++; continue }

    const name = plain(lineName(full)), own = colourOf(t.colour) ?? colourOf(master.colour)
    const colour = own ?? hashColour(name)
    const key = masterOf.get(r.id)?.id ?? `${name}|${colour}`
    const kind = FAST.test(`${full} ${t.name ?? ''}`) || /^high_?speed$/.test(t.service ?? '') ? 2 : /^(subway|light_rail|monorail)$/.test(t.route) ? 0 : 1
    // Limited expresses (the Narita Express, Romancecar, Hitachi: no colour of their own and no "line"
    // in the name) need a reserved seat and run a few times a day; the lines they run on are enough.
    if (!own && kind !== 2 && !/線|선|line/i.test(`${t.name ?? ''} ${full}`)) { skipped++; continue }
    // Other lines with no colour (country lines) and the Shinkansen, KTX and SRT run a few times an
    // hour: boarding one costs a wait, so the router only takes them where they save real time.
    if (!lines.has(key)) lines.set(key, { id: lines.size, name, colour, kind, wait: kind === 2 || !own ? 15 : 0 })
    const line = lines.get(key)

    let prev = null
    for (const { n, track } of placed) {
      const st = stationFor([n.lon, n.lat], n.tags?.name)
      if (!st.en && n.tags?.['name:en']) st.en = n.tags['name:en']
      if (prev && prev.st !== st) {
        const [a, b] = prev.st.id < st.id ? [prev, { st, track }] : [{ st, track }, prev]
        const k = `${line.id}:${a.st.id}:${b.st.id}`
        if (!segs.has(k)) {
          let geo = trackPath(adj, at, a.track, b.track)
          if (!geo) { geo = [at.get(a.track), at.get(b.track)]; straight++ }
          segs.set(k, [a.st.id, b.st.id, line.id, geo])
        }
      }
      prev = { st, track }
    }
  }

  // Only stations a kept segment uses, renumbered; coordinates as integers in 1e-5 degrees (about a metre).
  const used = [...new Set([...segs.values()].flatMap(([a, b]) => [a, b]))].sort((x, y) => x - y)
  const num = new Map(used.map((id, i) => [id, i]))
  const fix = (v) => Math.round(v * 1e5)
  const out = {
    lines: [...lines.values()].map((l) => [l.name, l.colour, l.kind, l.wait]),
    stations: used.map((id) => { const s = stations[id]; return [fix(s.sum[0] / s.n), fix(s.sum[1] / s.n), plain(s.en || s.name)] }),
    // [station a, station b, line, track from a to b as x, y then dx, dy pairs]
    segs: [...segs.values()].map(([a, b, l, geo]) => {
      const pts = simplify(geo, 0.0001).map(([x, y]) => [fix(x), fix(y)])
      return [num.get(a), num.get(b), l, pts.flatMap(([x, y], i) => (i ? [x - pts[i - 1][0], y - pts[i - 1][1]] : [x, y]))]
    }),
  }
  return { out, straight, skipped, routes: routes.length }
}

async function main() {
  mkdirSync(OUT, { recursive: true })
  for (const [region, [s, w, n, e]] of Object.entries(REGIONS)) {
    if (only.length && !only.includes(region)) continue
    const box = `(${s},${w},${n},${e})`
    if (pbfAt) execFileSync(PYTHON, ['scripts/rail_extract.py', join(pbfAt, PBF[region]), `${s},${w},${n},${e}`,
      join(pbfAt, `${region}-meta.json`), join(pbfAt, `${region}-tracks.json`)], { stdio: 'inherit' })
    const meta = await overpass(`[out:json][timeout:600];${ROUTES}${box}->.r;.r out body;rel(br.r)[type=route_master];out body;node(r.r)${box};out;`, `${region}-meta`)
    const tracks = await overpass(`[out:json][timeout:900][maxsize:2000000000];${ROUTES}${box};${TRACK}${box};out skel geom qt;`, `${region}-tracks`)
    const { out, straight, skipped, routes } = buildRegion(meta, tracks)
    const text = JSON.stringify(out)
    writeFileSync(join(OUT, `${region}.json`), text)
    console.log(`${region}: ${routes} routes (${skipped} left out), ${out.lines.length} lines, ${out.stations.length} stations, ${out.segs.length} segments (${straight} straight), ${(text.length / 1e6).toFixed(2)} MB`)
  }
}

if (process.argv[1]?.endsWith('build-rail.mjs')) await main()
