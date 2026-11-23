#!/usr/bin/env node
// Checks the trip's research/*.json (trip-dir.mjs says which trip) against docs/research-schema.md and exits 1 on any problem.
// Usage: npm run validate [-- trip/research/one-file.json ...]  (ids are always checked across all files)
import { readdirSync, readFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readTrip, TRIP_DIR } from '../trip-dir.mjs'

const DIR = join(TRIP_DIR, 'research')
const DASH = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`) // en and em dash, never typed literally

const KEYS = ['id', 'kind', 'title', 'title_local', 'city', 'area', 'lat', 'lon', 'tags', 'summary', 'tips', 'price', 'url',
  'booking_url', 'hours', 'duration_min', 'best_time', 'booking', 'dates', 'sources', 'confidence', 'checked']
const OPTIONAL = ['only_dates', 'closed_dates', 'advice', 'theme', 'do']
const DATE_KEYS = ['date', 'end_date', 'start', 'end', 'note']
const read = (name) => readTrip(`${name}.json`)
// Your tags (tastes.json) plus the two the planner itself uses for meals.
const TAGS = new Set([...Object.keys(read('tastes').tags), 'breakfast', 'snack'])
const ENUM = {
  kind: ['event', 'place'],
  best_time: ['sunrise', 'morning', 'afternoon', 'sunset', 'evening', 'night', 'any', null],
  booking: ['required', 'recommended', 'walk-in', null],
  confidence: ['verified', 'likely', 'unverified'],
}
// Each city in trip.json: the dates ideas may fall on, and [latMin, latMax, lonMin, lonMax] boxes: the
// metro area (`box`), and a wider one for items tagged day-trip (`wide`). A city without them isn't checked.
export const CITIES = Object.fromEntries(Object.entries(read('trip').cities).map(([k, c]) =>
  [k, { from: c.dates?.[0] ?? '0000-01-01', to: c.dates?.[1] ?? '9999-12-31', box: c.box ?? [-90, 90, -180, 180], wide: c.wide ?? [-90, 90, -180, 180] }]))

const isDate = (v) => typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) && !isNaN(Date.parse(v + 'T00:00:00Z'))
const isTime = (v) => v === null || (typeof v === 'string' && /^\d\d:[0-5]\d$/.test(v))
const strOrNull = (v) => v === null || typeof v === 'string'
const isUrl = (v) => {
  try { const u = new URL(v); return /^https?:$/.test(u.protocol) && u.hostname.includes('.') && !/\s/.test(v) } catch { return false }
}

/** Problems with one item, as strings. `ids` collects ids seen so far (across files) to find repeats. */
export function checkItem(it, ids = new Map(), file = '') {
  const bad = []
  if (!it || typeof it !== 'object' || Array.isArray(it)) return ['not an object']
  for (const k of KEYS) if (!(k in it)) bad.push(`missing "${k}"`)
  for (const k of Object.keys(it)) if (!KEYS.includes(k) && !OPTIONAL.includes(k)) bad.push(`unknown key "${k}"`)

  const city = CITIES[it.city]
  if (!city) bad.push(`city "${it.city}" is not one of ${Object.keys(CITIES).join(', ')}`)
  if (typeof it.id !== 'string' || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(it.id)) bad.push(`id "${it.id}" is not kebab-case`)
  else {
    if (city && !it.id.startsWith(it.city + '-')) bad.push(`id does not start with "${it.city}-"`)
    if (ids.has(it.id)) bad.push(`duplicate id (also in ${ids.get(it.id)})`)
    ids.set(it.id, file)
  }
  for (const k of ['title', 'summary']) if (typeof it[k] !== 'string' || !it[k].trim()) bad.push(`"${k}" must be a non-empty string`)
  for (const k of ['title_local', 'area', 'tips', 'price', 'hours']) if (k in it && !strOrNull(it[k])) bad.push(`"${k}" must be a string or null`)
  for (const [k, ok] of Object.entries(ENUM)) if (k in it && !ok.includes(it[k])) bad.push(`${k} "${it[k]}" is not one of ${ok.map(String).join(', ')}`)

  if (!Array.isArray(it.tags) || !it.tags.length) bad.push('tags must be a non-empty array')
  else for (const t of it.tags) if (!TAGS.has(t)) bad.push(`tag "${t}" is not allowed`)

  if (it.lat !== null || it.lon !== null) {
    if (typeof it.lat !== 'number' || typeof it.lon !== 'number' || !isFinite(it.lat) || !isFinite(it.lon)) bad.push('lat/lon must both be numbers or both null')
    else if (city) {
      const [a, b, c, d] = it.tags?.includes?.('day-trip') ? city.wide : city.box
      const inside = ([a, b, c, d]) => it.lat >= a && it.lat <= b && it.lon >= c && it.lon <= d
      if (!inside([a, b, c, d])) bad.push(`coordinates ${it.lat}, ${it.lon} are outside the ${it.city} region`)
    }
  }
  if (it.duration_min != null && !(Number.isInteger(it.duration_min) && it.duration_min > 0)) bad.push('duration_min must be a positive whole number or null')
  for (const k of ['url', 'booking_url']) if (it[k] != null && !isUrl(it[k])) bad.push(`${k} "${it[k]}" is not a valid http(s) URL`)
  if (!Array.isArray(it.sources)) bad.push('sources must be an array')
  else for (const s of it.sources) if (!isUrl(s)) bad.push(`source "${s}" is not a valid http(s) URL`)
  if (!isDate(it.checked)) bad.push(`checked "${it.checked}" is not YYYY-MM-DD`)

  if (!Array.isArray(it.dates)) bad.push('dates must be an array')
  else {
    if (it.kind === 'event' && !it.dates.length) bad.push('an event needs at least one date')
    it.dates.forEach((d, i) => {
      const at = `dates[${i}]`
      if (!d || typeof d !== 'object') return bad.push(`${at} is not an object`)
      for (const k of Object.keys(d)) if (!DATE_KEYS.includes(k)) bad.push(`${at} has unknown key "${k}"`)
      if (!isDate(d.date)) return bad.push(`${at}.date "${d.date}" is not YYYY-MM-DD`)
      if ('end_date' in d && (!isDate(d.end_date) || d.end_date < d.date)) bad.push(`${at}.end_date "${d.end_date}" is not a date on or after ${d.date}`)
      for (const k of ['start', 'end']) if (!(k in d)) bad.push(`${at} is missing "${k}"`); else if (!isTime(d[k])) bad.push(`${at}.${k} "${d[k]}" is not HH:MM or null`)
      const last = isDate(d.end_date) ? d.end_date : d.date
      if (city && (d.date < city.from || last > city.to)) bad.push(`${at} ${d.date}${last !== d.date ? ' to ' + last : ''} is outside the ${it.city} stay (${city.from} to ${city.to})`)
    })
  }
  if ('only_dates' in it && typeof it.only_dates !== 'boolean') bad.push('only_dates must be true or false')
  if ('advice' in it && typeof it.advice !== 'boolean') bad.push('advice must be true or false')
  if ('do' in it && !(typeof it.do === 'string' && it.do.trim())) bad.push('"do" must be a non-empty string when present')
  if ('theme' in it && !(typeof it.theme === 'string' && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(it.theme))) bad.push(`theme "${it.theme}" is not a kebab-case word like succubus`)
  if ('closed_dates' in it && !(Array.isArray(it.closed_dates) && it.closed_dates.every(isDate))) bad.push('closed_dates must be an array of YYYY-MM-DD')

  const walk = (v, path) => {
    if (typeof v === 'string') { if (DASH.test(v)) bad.push(`${path} contains an em or en dash`) }
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, path ? `${path}.${k}` : k)
  }
  walk(it, '')
  return bad
}

function main(args) {
  const all = readdirSync(DIR).filter((f) => f.endsWith('.json')).sort().map((f) => join(DIR, f))
  const wanted = new Set((args.length ? args : all).map((f) => resolve(f)))
  const ids = new Map(), titles = new Map()
  let problems = 0, items = 0, filesWithProblems = 0
  for (const f of wanted) if (!all.includes(f)) { problems++; console.log(`${f}: not a .json file in ${DIR}`) }
  for (const path of all) {
    const name = basename(path), report = []
    let rows
    try { rows = JSON.parse(readFileSync(path, 'utf8')) } catch (e) { rows = null; report.push(`  file: not valid JSON (${e.message})`) }
    if (rows && !Array.isArray(rows)) { report.push('  file: must be a JSON array'); rows = null }
    for (const [i, it] of (rows ?? []).entries()) {
      const bad = checkItem(it, ids, name)
      const label = typeof it?.id === 'string' ? it.id : `item ${i}`
      for (const b of bad) report.push(`  ${label}: ${b}`)
      const t = typeof it?.title === 'string' && `${it.city}:${it.title.toLowerCase().replace(/[^a-z0-9]+/g, '')}`
      const twin = t && titles.get(t)
      if (twin && twin.id !== it.id) report.push(`  ${label}: same title as ${twin.id} in ${twin.name} (the app keeps only one)`)
      else if (t) titles.set(t, { id: it.id, name })
    }
    if (!wanted.has(path)) continue
    items += rows?.length ?? 0
    if (report.length) { filesWithProblems++; problems += report.length; console.log(`\nresearch/${name}\n${report.join('\n')}`) }
  }
  console.log(`\n${problems ? `${problems} problem${problems > 1 ? 's' : ''} in ${filesWithProblems} file${filesWithProblems > 1 ? 's' : ''}` : 'No problems'}: ${wanted.size} file${wanted.size > 1 ? 's' : ''}, ${items} items checked against docs/research-schema.md`)
  process.exitCode = problems ? 1 : 0
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2))
