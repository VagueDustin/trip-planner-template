// Trip planner server. Serves the built site only to signed-in people and keeps the trip state:
// the owner's plan edits (stars, done marks, plan changes, bookings, journal, home bases) are the
// group plan everyone sees; each friend's own plan edits, the flights and stays people entered, "I'm
// in", suggestions and recent changes are kept here too. Users, sessions and state are JSON files in
// DATA (see users.mjs to add people). It imports the app's TypeScript, so it runs as the bundle
// (scripts/build-server.mjs) or under vitest:
//   node scripts/build-server.mjs && ROOT=dist DATA=.data PORT=8080 node dist-server/server.mjs
import { createHash, randomBytes } from 'node:crypto'
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { dirname, extname, join, resolve, sep } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import { ITEMS } from '../src/data/load.ts'
import { checkTrip, displayName, GROUP, TRIP_TITLE, tripFor } from '../src/data/trip.ts'
import { buildCustom, cleanCustom, isTombstone, newCustomId, slotFor, withoutPin, withPin, withSkip } from '../src/lib/edits.ts'
import { SLOT_LABEL } from '../src/lib/plan.ts'
import { clock12 } from '../src/lib/time.ts'
import { createAssistant } from './assistant.mjs'
import { createPush } from './push.mjs'
import { CHECK_IN, checkInOpens } from '../src/data/checkin.ts'
import { createRoutes } from './routes.mjs'
import { createWeather } from './weather.mjs'
import { hashPassword, isMap, NAME, rateLimit, readJson, readJsonOrSetAside, ROLES, verifyPassword, writeJson } from './util.mjs'

export { hashPassword, NAME, readJson, readJsonOrSetAside, ROLES, verifyPassword, writeJson }
/** localStorage keys of the group plan: only the owner writes them; anything else in a PUT is refused. */
export const STATE_KEYS = ['starred', 'done', 'homeBase', 'bookings', 'plan-overrides', 'journal', 'custom']
/** Everyone's own plan edits, stored per person in data.people[name] (without the prefix). */
export const MINE_KEYS = ['mine:plan-overrides', 'mine:custom']
const COOKIE = 'trip_session'
const SESSION_MS = 90 * 864e5 // covers the whole trip without signing in again
const LIMIT = { ip: 5, user: 20, windowMs: 15 * 60e3 } // failed sign-ins before a 15 minute wait
const MAX_STATE = 2_000_000
// What one friend can add, so nobody's app or uploads get swamped (the owner's are unlimited).
const MAX_MINE = 256 * 1024 // their own plan, as stored
const MAX_ADDS = 40 // pins of theirs in the group plan (each plan of their own there has one)
const WRITES = { calls: 30, windowMs: 60e3 } // changes a minute
const ITEM_ID = /^[a-z0-9]+(-[a-z0-9]+)*$/
const YMD = /^\d{4}-\d\d-\d\d$/
const MAX_RSVP_IDS = 2000
const MAX_SUGGESTIONS = 200
const MAX_ACTIVITY = 200
const MAX_CHAT = 500 // group chat messages kept, oldest dropped first
const MAX_CHANGES = 6 // one save that changes more than this (an undo, a restore) is announced as one line
// Needed before signing in: the login page itself, and what iOS fetches to add the app to the home screen.
const PUBLIC = new Set(['/manifest.webmanifest', '/icon.svg', '/icon-192.png', '/icon-512.png', '/apple-touch-icon.png', '/favicon.ico'])
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.woff2': 'font/woff2',
  '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
}

const isState = (s) => isMap(s) && Number.isInteger(s.rev) && isMap(s.data)

/** The newest hourly backup that still reads, if any. */
async function newestBackup(dir) {
  const names = (await readdir(dir).catch(() => [])).filter((n) => /^state-.*\.json$/.test(n)).sort().reverse()
  for (const n of names) {
    try {
      const s = JSON.parse(await readFile(join(dir, n), 'utf8'))
      if (isState(s)) { console.error(`!!! started from backups/${n} (rev ${s.rev}); edits made after it are lost`); return s }
    } catch { /* damaged too: try the one before */ }
  }
  console.error('!!! no readable backup; starting with an empty shared plan')
}

// Merges for a save made on an older copy (offline, or on another device). `prev` is the device's
// copy of that key when it last synced: with it, only what the device changed since then is applied,
// so its removals stick and edits made elsewhere meanwhile stay. Without it (an older app, or a
// device's first sync), the incoming copy wins key by key and nothing is removed.
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

/** Keyed maps (bookings, home bases, each part of the plan overrides). */
export function mergeKeys(have, incoming, prev) {
  if (!isMap(incoming)) return incoming
  if (!isMap(prev)) return isMap(have) ? { ...have, ...incoming } : incoming
  const out = isMap(have) ? { ...have } : {}
  for (const k of Object.keys(prev)) if (!Object.hasOwn(incoming, k)) delete out[k]
  for (const [k, v] of Object.entries(incoming)) if (!same(v, prev[k])) out[k] = v
  return out
}

const byId = (list) => Object.fromEntries((Array.isArray(list) ? list : []).filter((e) => e && typeof e.id === 'string').map((e) => [e.id, e]))

/**
 * Lists of { id } (journal, custom plans), merged by id like keyed maps. A deletion marker
 * ({ id, deleted: true }) already here stays, so an older copy can't bring the entry back; only a
 * device that had that very marker and put the entry back (Undo) restores it.
 */
export function mergeJournal(have, incoming, prev) {
  if (!Array.isArray(have) || !Array.isArray(incoming)) return incoming
  const was = byId(have), inc = byId(incoming), p = Array.isArray(prev) ? byId(prev) : undefined
  const out = mergeKeys(was, inc, p)
  for (const [id, e] of Object.entries(was)) if (e.deleted && !(p && same(p[id], e) && inc[id] && !inc[id].deleted)) out[id] = e
  return Object.values(out)
}

/** Stars and done marks: only the device's own adds and removes since `prev`; without it, replace. */
export function mergeSet(have, incoming, prev) {
  if (!Array.isArray(incoming) || !Array.isArray(prev)) return incoming
  const was = new Set(prev), now = new Set(incoming), out = new Set(Array.isArray(have) ? have : [])
  for (const x of was) if (!now.has(x)) out.delete(x)
  for (const x of now) if (!was.has(x)) out.add(x)
  return [...out]
}

/** Plan overrides: swap, skip, pin and pace each merge as keyed maps. */
export function mergeOverrides(have, incoming, prev) {
  if (!isMap(have) || !isMap(incoming)) return incoming
  const base = isMap(prev) ? prev : undefined
  const out = { ...have }
  for (const k of new Set([...Object.keys(incoming), ...Object.keys(base ?? {})]))
    out[k] = mergeKeys(have[k], incoming[k] ?? {}, base ? base[k] ?? {} : undefined)
  return out
}

const MERGE = {
  starred: mergeSet, done: mergeSet, journal: mergeJournal, custom: mergeJournal, bookings: mergeKeys, homeBase: mergeKeys, 'plan-overrides': mergeOverrides,
  'mine:plan-overrides': mergeOverrides, 'mine:custom': mergeJournal,
}
// What each person's own copy must look like: they are shown to everyone else's app.
const PACES = ['chill', 'normal', 'packed']
const all = (m, ok) => m === undefined || (isMap(m) && Object.entries(m).every(([k, v]) => ok(k, v)))
const MINE_OK = {
  // The planner and everyone's lens bar read these directly, so only the shapes lib/edits.ts makes.
  'mine:plan-overrides': (o) => isMap(o) && Object.keys(o).every((k) => ['pin', 'skip', 'passed', 'swap', 'pace'].includes(k)) &&
    all(o.pin, (id, p) => ITEM_ID.test(id) && isMap(p) && YMD.test(p.date ?? '') && SLOTS.includes(p.slot) && (p.by === undefined || typeof p.by === 'string')) &&
    all(o.skip, (d, ids) => YMD.test(d) && Array.isArray(ids) && ids.every((x) => typeof x === 'string')) &&
    all(o.passed, (d, ids) => YMD.test(d) && Array.isArray(ids) && ids.every((x) => typeof x === 'string')) &&
    all(o.swap, (k, n) => typeof k === 'string' && Number.isInteger(n) && n >= 0) &&
    all(o.pace, (d, p) => YMD.test(d) && PACES.includes(p)),
  'mine:custom': (l) => Array.isArray(l) && l.every((c) => isMap(c) && typeof c.id === 'string'),
}
// Custom plans go out to everyone's app as they're stored, so each is rebuilt the way lib/edits.ts makes them.
const cleanRows = (list) => (Array.isArray(list) ? list : []).map(cleanCustom).filter(Boolean)

/** What a viewer may see of the state: booking notes often hold confirmation numbers, so only "booked" goes out. */
export function forViewer(data) {
  if (!data.bookings || typeof data.bookings !== 'object') return data
  const bookings = Object.fromEntries(Object.entries(data.bookings).map(([id, m]) => [id, { booked: !!m?.booked }]))
  return { ...data, bookings }
}

/**
 * What of private.json someone signed in gets: all of it for the owner. A viewer gets the confirmation
 * codes listed in `everyone` (the stay the whole group shares) and the stays whose `trips` name them.
 */
export function privateFor(priv, user) {
  if (user.role === 'owner') return priv
  const everyone = new Set(Array.isArray(priv.everyone) ? priv.everyone : [])
  const confirmations = Object.fromEntries(Object.entries(priv.confirmations ?? {}).filter(([id]) => everyone.has(id)))
  const stays = (Array.isArray(priv.stays) ? priv.stays : []).filter((s) => Array.isArray(s?.trips) && s.trips.includes(user.name))
  return { ...(Object.keys(confirmations).length ? { confirmations } : {}), ...(stays.length ? { stays } : {}) }
}

/** The state as one person's app gets it: the group plan (owner or viewer cut), plus their own edits as the mine:* keys. */
export function viewFor(user, data) {
  const own = data.people?.[user.name] ?? {}
  const out = { ...(user.role === 'owner' ? data : forViewer(data)) }
  for (const k of MINE_KEYS) { const v = own[k.slice(5)]; if (v !== undefined) out[k] = v }
  return out
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const dayLabel = (date) => new Date(date + 'T12:00:00Z').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
const ITEM = new Map(ITEMS.map((i) => [i.id, i]))
const liveCustom = (data) => new Map((Array.isArray(data?.custom) ? data.custom : []).filter((c) => isMap(c) && !isTombstone(c) && typeof c.id === 'string').map((c) => [c.id, c]))
const SLOTS = Object.keys(SLOT_LABEL)

/**
 * What changed in the group plan between two copies, as short lines ("added Ramen Nagi to Thu,
 * Nov 4 (lunch)"), each with its date and city. Swaps, skips and pace aren't news; pins and custom
 * plans are.
 */
export function planChanges(before, after) {
  const out = []
  const pb = isMap(before?.['plan-overrides']?.pin) ? before['plan-overrides'].pin : {}
  const pa = isMap(after?.['plan-overrides']?.pin) ? after['plan-overrides'].pin : {}
  const cb = liveCustom(before), ca = liveCustom(after)
  const title = (id) => ITEM.get(id)?.title ?? ca.get(id)?.title ?? cb.get(id)?.title ?? id
  const city = (id) => ITEM.get(id)?.city ?? ca.get(id)?.city ?? cb.get(id)?.city
  const slot = (p) => (SLOT_LABEL[p.slot] ?? String(p.slot ?? '')).toLowerCase()
  const when = (c, p) => (c?.dates?.[0]?.start ? ` at ${clock12(c.dates[0].start)}` : ` (${slot(p)})`)
  for (const [id, p] of Object.entries(pa)) {
    if (!isMap(p) || !YMD.test(p.date ?? '')) continue
    const was = pb[id], c = ca.get(id), old = cb.get(id)
    const timeChanged = c && old && (c.title !== old.title || !same(c.dates?.[0], old.dates?.[0]))
    if (!was || (c && !old)) out.push({ id, text: `added ${title(id)} to ${dayLabel(p.date)}${when(c, p)}`, date: p.date, city: city(id) })
    else if (was.date !== p.date || (!c && was.slot !== p.slot) || timeChanged) out.push({ id, text: `moved ${title(id)} to ${dayLabel(p.date)}${when(c, p)}`, date: p.date, city: city(id) })
  }
  for (const [id, p] of Object.entries(pb))
    if (isMap(p) && !pa[id] && YMD.test(p.date ?? '')) out.push({ id, text: `removed ${title(id)} from ${dayLabel(p.date)}`, date: p.date, city: city(id) })
  return out
}

function loginHtml(error = '', name = '') {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#0f1115"><meta name="apple-mobile-web-app-capable" content="yes">
<link rel="manifest" href="/manifest.webmanifest"><link rel="icon" href="/icon.svg"><link rel="apple-touch-icon" href="/apple-touch-icon.png">
<title>Trip: sign in</title>
<style>
:root{--bg:#0f1115;--bg2:#171a21;--line:#2a2f3a;--fg:#eceef2;--fg2:#a3a9b6;--accent:#e5484d;color-scheme:dark;
font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','Hiragino Sans',system-ui,sans-serif;font-size:16px;line-height:1.45}
@media (prefers-color-scheme:light){:root{--bg:#f6f6f8;--bg2:#fff;--line:#dcdfe5;--fg:#15171c;--fg2:#5d6472;color-scheme:light}}
*{box-sizing:border-box}html,body{margin:0;background:var(--bg);color:var(--fg)}
main{min-height:100dvh;display:grid;place-items:center;padding:24px 16px calc(24px + env(safe-area-inset-bottom,0px))}
form{width:100%;max-width:360px;background:var(--bg2);border:1px solid var(--line);border-radius:14px;padding:24px}
img{display:block;width:56px;height:56px;border-radius:14px;margin-bottom:16px}
h1{font-size:1.4rem;margin:0 0 4px}p{margin:0 0 20px;color:var(--fg2)}
label{display:block;font-size:.85rem;color:var(--fg2);margin:14px 0 6px}
input{width:100%;font:inherit;color:inherit;background:var(--bg);border:1px solid var(--line);border-radius:10px;padding:12px;font-size:16px}
input:focus{outline:2px solid var(--accent);outline-offset:1px}
button{width:100%;margin-top:22px;font:inherit;font-weight:600;color:#fff;background:var(--accent);border:0;border-radius:10px;padding:13px;cursor:pointer}
.err{color:var(--accent);margin:16px 0 0}
</style></head><body><main>
<form method="post" action="/login">
<img src="/apple-touch-icon.png" alt="">
<h1>${esc(TRIP_TITLE)}</h1><p>Sign in to see the trip.</p>
<label for="u">Username</label>
<input id="u" name="username" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" required maxlength="32" value="${esc(name)}"${name ? '' : ' autofocus'}>
<label for="p">Password</label>
<input id="p" name="password" type="password" autocomplete="current-password" required maxlength="1024"${name ? ' autofocus' : ''}>
${error ? `<p class="err" role="alert">${esc(error)}</p>` : ''}
<button>Sign in</button>
</form></main></body></html>`
}

async function readBody(req, max) {
  const chunks = []
  let size = 0
  for await (const c of req) {
    size += c.length
    if (size > max) throw Object.assign(new Error('Too large'), { status: 413 })
    chunks.push(c)
  }
  return Buffer.concat(chunks).toString('utf8')
}

export async function createTripServer({ root, dataDir, privateFile, env = process.env }) {
  root = resolve(root)
  await mkdir(join(dataDir, 'backups'), { recursive: true })
  const usersFile = join(dataDir, 'users.json')
  const sessionsFile = join(dataDir, 'sessions.json')
  const stateFile = join(dataDir, 'state.json')
  const priv = privateFile && existsSync(privateFile) ? JSON.parse(readFileSync(privateFile, 'utf8')) : {}

  // users.json is edited by users.mjs while the server runs, so pick up changes on the next request.
  let users = {}, usersMtime = -1
  const currentUsers = () => {
    try {
      const m = statSync(usersFile).mtimeMs
      if (m !== usersMtime) { users = JSON.parse(readFileSync(usersFile, 'utf8')); usersMtime = m }
    } catch (e) {
      if (e.code === 'ENOENT') { users = {}; usersMtime = -1 } else console.error('users.json:', e.message) // keep the last good copy
    }
    return users
  }
  const userNamed = (name) => (NAME.test(name) && Object.hasOwn(currentUsers(), name) ? users[name] : undefined)
  /** Everyone who can sign in, names and roles only. */
  const team = () => Object.entries(currentUsers()).filter(([, u]) => ROLES.includes(u?.role)).map(([name, u]) => ({ name, role: u.role }))

  // A damaged sessions file only means everyone signs in again; a damaged state file falls back to
  // the newest hourly backup. Either way the site stays up.
  const sessions = new Map(Object.entries((await readJsonOrSetAside(sessionsFile, {}, isMap)) ?? {}))
  const good = await readJsonOrSetAside(stateFile, { rev: 0, data: {} }, isState)
  let state = good ?? (await newestBackup(join(dataDir, 'backups'))) ?? { rev: 0, data: {} }
  // Starting over (from a backup, or empty) begins a new epoch, so a device that saw revisions after
  // `from` knows its copy is newer even once others' saves carry rev past it (lib/sync.ts). Kept in
  // state.json, so a restart is not a new one.
  const newEpoch = typeof good?.epoch !== 'string'
  const epoch = newEpoch ? randomBytes(6).toString('base64url') : good.epoch
  const epochFrom = newEpoch || !Number.isInteger(good.from) ? state.rev : good.from
  const assistant = createAssistant({ dataDir })
  const push = createPush({ dataDir, env })
  // The brief covers the days people entered too (Jordan and Riley after Nov 13); read when it runs.
  const weather = createWeather({ dataDir, env, assistant, trips: () => team().map((p) => tripFor(p.name, state.data.trips?.[p.name])) })
  const routes = createRoutes({ dataDir })
  const dummy = await hashPassword(randomBytes(18).toString('base64url')) // unknown names cost the same time
  const fails = new Map()
  const writes = rateLimit(WRITES.calls, WRITES.windowMs)

  // One write at a time per file; each write saves whatever is current when it runs.
  let sessionsQ = Promise.resolve(), stateQ = Promise.resolve()
  const saveSessions = () => (sessionsQ = sessionsQ.then(() => {
    const now = Date.now()
    for (const [k, s] of sessions) if (s.exp < now) sessions.delete(k)
    return writeJson(sessionsFile, Object.fromEntries(sessions))
  }).catch((e) => console.error('sessions.json:', e.message)))
  const saveState = () => (stateQ = stateQ.catch(() => {}).then(async () => {
    // Hourly snapshot of the previous copy, so a bad edit is never the only version.
    const snap = join(dataDir, 'backups', `state-${new Date().toISOString().slice(0, 13).replace(':', '')}.json`)
    if (existsSync(stateFile) && !existsSync(snap)) await copyFile(stateFile, snap)
    await writeJson(stateFile, { ...state, epoch, from: epochFrom })
  }))
  if (newEpoch) await saveState().catch((e) => console.error('state.json:', e.message)) // the site stays up

  const tokenId = (t) => createHash('sha256').update(t).digest('base64url')
  const tokenOf = (req) => (req.headers.cookie ?? '').match(/(?:^|;\s*)trip_session=([A-Za-z0-9_-]{20,})/)?.[1]
  const sessionUser = (req) => {
    const token = tokenOf(req)
    const s = token && sessions.get(tokenId(token))
    const u = s && userNamed(s.user)
    // Changing a password (users.mjs passwd) moves `since` forward and ends older sessions.
    if (!u || !ROLES.includes(u.role) || s.exp < Date.now() || s.created < (Date.parse(u.since) || 0)) return null
    return { name: s.user, role: u.role }
  }

  const https = (req) => req.headers['x-forwarded-proto'] === 'https' || /"scheme":"https"/.test(req.headers['cf-visitor'] ?? '')
  const cookie = (req, value, maxAge) =>
    `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${https(req) ? '; Secure' : ''}`
  const clientIp = (req) => String(req.headers['cf-connecting-ip'] ?? req.socket.remoteAddress ?? '')
  const waitFor = (key, now) => { const f = fails.get(key); return f && f.n >= (key.startsWith('ip:') ? LIMIT.ip : LIMIT.user) && now < f.until ? f.until - now : 0 }
  const fail = (key, now) => {
    const f = fails.get(key)
    if (!f || now >= f.until) fails.set(key, { n: 1, until: now + LIMIT.windowMs })
    else { f.n++; f.until = now + LIMIT.windowMs }
    if (fails.size > 10000) for (const [k, v] of fails) if (now >= v.until) fails.delete(k)
  }

  const send = (res, status, body, type, extra = {}) => {
    res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', ...extra })
    res.end(body)
  }
  const json = (res, status, v) => send(res, status, JSON.stringify(v), 'application/json')
  const page = (res, status, error, name) => send(res, status, loginHtml(error, name), 'text/html; charset=utf-8')
  const redirect = (res, to, extra = {}) => send(res, 303, '', 'text/plain', { Location: to, ...extra })

  async function login(req, res) {
    const now = Date.now(), ip = clientIp(req)
    const form = new URLSearchParams(await readBody(req, 4096))
    const name = (form.get('username') ?? '').trim().toLowerCase()
    const password = form.get('password') ?? ''
    const wait = Math.max(waitFor('ip:' + ip, now), waitFor('user:' + name, now))
    if (wait) return page(res, 429, `Too many tries. Try again in ${Math.ceil(wait / 60e3)} min.`, name)
    const u = userNamed(name)
    const ok = (await verifyPassword(password, u?.hash ?? dummy)) && !!u && ROLES.includes(u.role)
    if (!ok) {
      fail('ip:' + ip, now); fail('user:' + name, now)
      // Only a real user's name is logged: anything else typed could be a password in the wrong box.
      console.log(`sign-in failed for ${u ? `"${name}"` : '(unknown name)'} from ${ip}`)
      return page(res, 401, 'Wrong username or password.', name)
    }
    fails.delete('ip:' + ip)
    const token = randomBytes(32).toString('base64url')
    sessions.set(tokenId(token), { user: name, created: now, exp: now + SESSION_MS })
    await saveSessions()
    console.log(`signed in: ${name} from ${ip}`)
    redirect(res, '/', { 'Set-Cookie': cookie(req, token, SESSION_MS / 1000) })
  }

  // ---- Recent changes and notifications.

  /** Is this person somewhere on that date (in that city), going by their own trip? */
  const onTrip = (name, date, city) => tripFor(name, state.data.trips?.[name]).days.some((d) => d.date === date && (!city || d.city === city))

  /**
   * Note a change in the activity list (state is saved by the caller) and tell the people it
   * concerns on their phones (push.mjs; each person's notification settings decide).
   */
  function record(by, text, { kind = 'plan', date, to = [] } = {}) {
    const entry = { id: randomBytes(6).toString('base64url'), at: new Date().toISOString(), by, text, kind, ...(date ? { date } : {}) }
    state = { ...state, data: { ...state.data, activity: [...(Array.isArray(state.data.activity) ? state.data.activity : []), entry].slice(-MAX_ACTIVITY) } }
    const names = [...new Set(to)].filter((n) => n && n !== by && userNamed(n)) // not someone since removed
    const title = kind === 'requests' ? 'Suggestion' : kind === 'rsvp' ? "Who's in" : date ? `Plan for ${dayLabel(date)}` : 'Trip plan'
    if (names.length) push.notify(names, { title, body: text, url: date ? `#/day/${date}` : '#/', tag: `${kind}-${date ?? 'trip'}`, kind })
    return entry
  }

  /** Announce what changed in the group plan to everyone it concerns. */
  function announce(by, before, after) {
    const changes = planChanges(before, after)
    const who = displayName(by)
    const everyone = team().map((p) => p.name)
    if (changes.length > MAX_CHANGES) {
      const dates = [...new Set(changes.map((c) => c.date))].sort()
      return record(by, `${who} changed ${changes.length} things in the group plan (${dates.slice(0, 3).map(dayLabel).join(', ')}${dates.length > 3 ? ', ...' : ''})`,
        { date: dates.length === 1 ? dates[0] : undefined, to: everyone.filter((n) => dates.some((d) => onTrip(n, d))) })
    }
    for (const c of changes) record(by, `${who} ${c.text}`, { date: c.date, to: everyone.filter((n) => onTrip(n, c.date, c.city)) })
  }

  const ownerNames = () => team().filter((p) => p.role === 'owner').map((p) => p.name)
  const saved = async (ok) => {
    try { await saveState(); return ok() } catch (e) { console.error('state.json:', e.message); return [500, { error: 'not saved' }] }
  }
  const revBody = (user) => ({ rev: state.rev, epoch, from: epochFrom, data: viewFor(user, state.data) })

  // ---- Every change people make through the HTTP API below. Each returns [status, body].
  const ops = {
    /** Upload of synced keys: the owner's group plan and anyone's own edits, merged when made on an older copy. */
    async putState(user, body) {
      const set = body?.set
      if (!isMap(set)) return [400, { error: 'unknown keys' }]
      const keys = Object.keys(set)
      if (!keys.every((k) => STATE_KEYS.includes(k) || MINE_KEYS.includes(k))) return [400, { error: 'unknown keys' }]
      if (user.role !== 'owner' && !keys.every((k) => MINE_KEYS.includes(k))) return [403, { error: 'read-only' }]
      if (!keys.every((k) => !MINE_KEYS.includes(k) || set[k] === null || MINE_OK[k](set[k]))) return [400, { error: 'bad value' }]
      // Edits made on an older copy (offline, or on another device) still land, merged key by key so
      // nothing saved elsewhere meanwhile is dropped.
      const stale = body.base !== state.rev
      const prev = isMap(body.prev) ? body.prev : {}
      const before = state.data
      const data = { ...state.data }
      const own = { ...(isMap(data.people?.[user.name]) ? data.people[user.name] : {}) }
      for (const [k, sent] of Object.entries(set)) {
        const mine = MINE_KEYS.includes(k), key = mine ? k.slice(5) : k
        const target = mine ? own : data
        const v = k === 'mine:custom' && sent !== null ? cleanRows(sent) : sent
        if (v === null) delete target[key]
        else target[key] = stale ? MERGE[k](target[key], v, prev[k]) : v
      }
      if (keys.some((k) => MINE_KEYS.includes(k))) {
        if (JSON.stringify(own).length > MAX_MINE) return [413, { error: 'too-large', message: 'Your own plan is too big to save. Take some plans out of it first.' }]
        data.people = { ...(isMap(data.people) ? data.people : {}), [user.name]: own }
      }
      state = { rev: state.rev + 1, data, at: new Date().toISOString(), by: user.name }
      if (user.role === 'owner') announce(user.name, before, data)
      return saved(() => [200, revBody(user)])
    },

    /** "I'm in" for an idea: everyone may set their own, never someone else's. */
    async rsvp(user, id, going) {
      if (typeof id !== 'string' || id.length > 100 || !ITEM_ID.test(id) || typeof going !== 'boolean') return [400, { error: 'bad rsvp' }]
      const rsvp = { ...(state.data.rsvp ?? {}) }
      const names = new Set(rsvp[id] ?? [])
      const already = names.has(user.name)
      going ? names.add(user.name) : names.delete(user.name)
      if (names.size) rsvp[id] = [...names]; else delete rsvp[id]
      if (Object.keys(rsvp).length > MAX_RSVP_IDS) return [413, { error: 'too many' }]
      // The revision stays: it counts plan edits, so the owner's next save isn't treated as made on
      // an older copy. Clients still see the change, since they compare these keys' contents.
      state = { ...state, data: { ...state.data, rsvp } }
      if (going && !already) {
        const title = ITEM.get(id)?.title ?? liveCustom(state.data).get(id)?.title ?? id
        record(user.name, `${displayName(user.name)} is in for ${title}`, { kind: 'rsvp', to: [...ownerNames(), ...names] })
      }
      return saved(() => [200, { rsvp }])
    },

    /** A suggestion for the group plan: anyone adds; the owner or the author clears one. */
    async suggest(user, body) {
      const list = Array.isArray(state.data.suggestions) ? state.data.suggestions : []
      const text = typeof body?.text === 'string' ? body.text.trim().slice(0, 2000) : ''
      const itemId = typeof body?.itemId === 'string' && ITEM_ID.test(body.itemId) && body.itemId.length <= 100 ? body.itemId : undefined
      const date = typeof body?.date === 'string' && YMD.test(body.date) ? body.date : undefined
      if (!text) return [400, { error: 'empty' }]
      const s = { id: randomBytes(6).toString('base64url'), by: user.name, at: new Date().toISOString(), text, ...(itemId ? { itemId } : {}), ...(date ? { date } : {}) }
      const suggestions = [...list, s].slice(-MAX_SUGGESTIONS)
      state = { ...state, data: { ...state.data, suggestions } }
      record(user.name, `${displayName(user.name)} suggested: ${text.slice(0, 140)}`, { kind: 'requests', date, to: ownerNames() })
      return saved(() => [200, { suggestions, id: s.id }])
    },

    /** A group chat message from anyone: text, a location pin ({ lat, lon, label }), or both. */
    async chat(user, body) {
      const list = Array.isArray(state.data.chat) ? state.data.chat : []
      const text = typeof body?.text === 'string' ? body.text.trim().slice(0, 2000) : ''
      const p = body?.pin
      const ok = isMap(p) && Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180
      if (p !== undefined && !ok) return [400, { error: 'bad-pin' }]
      const pin = ok ? { lat: p.lat, lon: p.lon, ...(typeof p.label === 'string' && p.label.trim() ? { label: p.label.trim().slice(0, 80) } : {}) } : undefined
      if (!text && !pin) return [400, { error: 'empty' }]
      // Sent by the assistant for them (src/lib/assistant/tools.ts post_to_chat), shown as "via Claude".
      const via = body?.via === 'claude' ? { via: 'claude' } : {}
      const m = { id: randomBytes(6).toString('base64url'), by: user.name, at: new Date().toISOString(), ...(text ? { text } : {}), ...(pin ? { pin } : {}), ...via }
      const chat = [...list, m].slice(-MAX_CHAT)
      state = { ...state, data: { ...state.data, chat } }
      const others = team().map((x) => x.name).filter((n) => n !== user.name)
      const said = text || `Shared a location${pin.label ? `: ${pin.label}` : ''}`
      if (others.length) push.notify(others, { title: `${displayName(user.name)}${via.via ? ' (via Claude)' : ''} in the group chat`, body: said.slice(0, 140), url: '#/chat', tag: 'chat', kind: 'chat' })
      return saved(() => [200, { chat, id: m.id }])
    },

    /** Delete a chat message: whoever sent it, or the owner. */
    async unchat(user, id) {
      const list = Array.isArray(state.data.chat) ? state.data.chat : []
      const m = list.find((x) => x.id === id)
      if (!m) return [404, { error: 'not found' }]
      if (user.role !== 'owner' && m.by !== user.name) return [403, { error: 'read-only' }]
      const chat = list.filter((x) => x !== m)
      state = { ...state, data: { ...state.data, chat } }
      return saved(() => [200, { chat }])
    },

    /** Clear a suggestion; `outcome` "planned" tells its author the owner added it. */
    async dismiss(user, id, outcome) {
      const list = Array.isArray(state.data.suggestions) ? state.data.suggestions : []
      const s = list.find((x) => x.id === id)
      if (!s) return [404, { error: 'not found' }]
      if (user.role !== 'owner' && s.by !== user.name) return [403, { error: 'read-only' }]
      const suggestions = list.filter((x) => x !== s)
      state = { ...state, data: { ...state.data, suggestions } }
      if (s.by !== user.name) record(user.name, `${displayName(user.name)} ${outcome === 'planned' ? 'added your suggestion to the plan' : 'saw your suggestion'}: ${s.text.slice(0, 100)}`, { kind: 'requests', date: s.date, to: [s.by] })
      return saved(() => [200, { suggestions }])
    },

    /**
     * Add something to the group plan (friends too): an idea on a day and slot, or a plan of their
     * own ({ plan: CustomInput }). Additions only: an idea already planned stays where it is.
     */
    async groupAdd(user, body) {
      const group = tripFor(GROUP).days
      const ov = isMap(state.data['plan-overrides']) ? state.data['plan-overrides'] : {}
      const custom = Array.isArray(state.data.custom) ? state.data.custom : []
      if (user.role !== 'owner' && Object.values(ov.pin ?? {}).filter((p) => p?.by === user.name).length >= MAX_ADDS)
        return [409, { error: 'too-many', message: `You have ${MAX_ADDS} things in the group plan. Take one back first.` }]
      let next, nextCustom = custom, id
      if (body?.plan) {
        let item
        try { item = buildCustom(body.plan, newCustomId(), group, user.role === 'owner' ? undefined : user.name) } catch (e) { return [400, { error: 'bad-plan', message: e.message }] }
        id = item.id
        nextCustom = [...custom, item]
        next = withPin(ov, id, item.dates[0].date, SLOTS.includes(body.plan.slot) ? body.plan.slot : slotFor(item.dates[0].start), user.role === 'owner' ? undefined : user.name)
      } else {
        id = body?.itemId
        const it = ITEM.get(id) ?? liveCustom(state.data).get(id)
        const day = group.find((d) => d.date === body?.date)
        if (!it) return [400, { error: 'bad-plan', message: 'No idea with that id.' }]
        if (!day || day.city !== it.city) return [400, { error: 'bad-plan', message: `${it.title} is not in the group's city on ${body?.date}.` }]
        if (!SLOTS.includes(body?.slot)) return [400, { error: 'bad-plan', message: `Slot must be one of ${SLOTS.join(', ')}.` }]
        const pinned = ov.pin?.[id]
        if (pinned) return [409, { error: 'already-planned', message: `${it.title} is already in the plan on ${dayLabel(pinned.date)}.`, date: pinned.date }]
        next = withPin(ov, id, day.date, body.slot, user.role === 'owner' ? undefined : user.name)
      }
      const before = state.data
      state = { rev: state.rev + 1, data: { ...state.data, 'plan-overrides': next, custom: nextCustom }, at: new Date().toISOString(), by: user.name }
      announce(user.name, before, state.data)
      return saved(() => [200, { ...revBody(user), id }])
    },

    /** Take back something a friend added to the group plan (that friend, or the owner). */
    async groupRemove(user, id) {
      const ov = isMap(state.data['plan-overrides']) ? state.data['plan-overrides'] : {}
      const pin = ov.pin?.[id]
      if (!pin) return [404, { error: 'not found' }]
      if (user.role !== 'owner' && pin.by !== user.name) return [403, { error: 'read-only', message: 'You can only take back what you added.' }]
      const custom = Array.isArray(state.data.custom) ? state.data.custom : []
      // Taking back deletes a plan only when whoever pinned it also made it. A friend who pinned
      // someone else's plan again only takes their pin back, and the Skip that pin undid comes back:
      // for a timed plan a skip is the only way it was off its day before.
      const c = liveCustom(state.data).get(id)
      const made = c && c.by === pin.by
      const nextCustom = made ? [...custom.filter((x) => x?.id !== id), { id, deleted: true, at: new Date().toISOString() }] : custom
      const nextOv = c && !made ? withSkip(ov, pin.date, id) : withoutPin(ov, id)
      const before = state.data
      state = { rev: state.rev + 1, data: { ...state.data, 'plan-overrides': nextOv, custom: nextCustom }, at: new Date().toISOString(), by: user.name }
      announce(user.name, before, state.data)
      return saved(() => [200, revBody(user)])
    },

    /** Someone's flights and stays: their own, or anyone's for the owner. Null clears it. */
    async setTrip(user, name, trip) {
      const who = typeof name === 'string' && name ? name.toLowerCase() : user.name
      if (who !== user.name && user.role !== 'owner') return [403, { error: 'read-only', message: 'You can only change your own trip.' }]
      if (!team().some((p) => p.name === who)) return [404, { error: 'not found', message: `No one called ${who} is on the trip.` }]
      let clean = null
      if (trip !== null) {
        const r = checkTrip(trip)
        if ('error' in r) return [400, { error: 'bad-trip', message: r.error }]
        clean = r.trip
      }
      const trips = { ...(isMap(state.data.trips) ? state.data.trips : {}) }
      if (clean) trips[who] = clean; else delete trips[who]
      // A new rev, so a device that saw this save knows its copy is newer than a backup from before it.
      state = { rev: state.rev + 1, data: { ...state.data, trips }, at: new Date().toISOString(), by: user.name }
      record(user.name, `${displayName(user.name)} updated ${who === user.name ? 'their' : `${displayName(who)}'s`} flights and stays`, { kind: 'plan', to: [...ownerNames(), who] })
      return saved(() => [200, { ...revBody(user), trips }]) // `trips` too, for an app still running older code
    },
  }

  async function jsonBody(req, max = 8192) {
    if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) throw Object.assign(new Error('json only'), { status: 415 })
    try { return JSON.parse(await readBody(req, max)) } catch (e) { throw Object.assign(new Error('bad body'), { status: e.status ?? 400 }) }
  }
  /** Read a JSON body, run an op and send its answer. */
  async function run(req, res, max, op) {
    let body
    try { body = await jsonBody(req, max) } catch (e) { return json(res, e.status, { error: e.message }) }
    const [status, out] = await op(body)
    json(res, status, out)
  }

  async function sendFile(req, res, file, cache) {
    let st
    try { st = await stat(file) } catch { return false }
    if (!st.isFile()) return false
    const etag = `"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`
    const headers = { 'Content-Type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream', 'Cache-Control': cache, ETag: etag }
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); res.end(); return true }
    res.writeHead(200, { ...headers, 'Content-Length': st.size })
    if (req.method === 'HEAD') res.end()
    else await pipeline(createReadStream(file), res).catch(() => res.destroy())
    return true
  }

  // `private` everywhere behind the login, so Cloudflare (or any shared cache) never keeps a copy
  // it could hand to someone who isn't signed in.
  const cacheFor = (path) => (path.startsWith('/assets/') || path.startsWith('/thumbs/') || path.endsWith('.mjs')
    ? 'private, max-age=31536000, immutable' : 'private, no-cache')

  async function serveStatic(req, res, path, cache) {
    let rel
    try { rel = decodeURIComponent(path) } catch { return send(res, 400, 'Bad path', 'text/plain') }
    const file = resolve(root, '.' + rel)
    if (rel.includes('\0') || (file !== root && !file.startsWith(root + sep))) return send(res, 404, 'Not found', 'text/plain')
    if (await sendFile(req, res, file, cache ?? cacheFor(rel))) return
    if (await sendFile(req, res, join(file, 'index.html'), 'private, no-cache')) return
    // The app routes with #/..., so any other extension-less path is the app.
    if (!extname(rel) && await sendFile(req, res, join(root, 'index.html'), 'private, no-cache')) return
    send(res, 404, 'Not found', 'text/plain')
  }

  async function handle(req, res) {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'same-origin')
    res.setHeader('X-Frame-Options', 'DENY')
    const url = new URL(req.url ?? '/', 'http://x')
    const path = url.pathname
    const read = req.method === 'GET' || req.method === 'HEAD'

    if (path === '/healthz') return send(res, 200, 'ok', 'text/plain')
    if (path === '/login') {
      if (req.method === 'POST') return login(req, res)
      return sessionUser(req) ? redirect(res, '/') : page(res, 200)
    }
    if (path === '/logout' && req.method === 'POST') {
      const token = tokenOf(req)
      if (token && sessions.delete(tokenId(token))) await saveSessions()
      return redirect(res, '/login', { 'Set-Cookie': cookie(req, '', 0) })
    }
    if (read && PUBLIC.has(path)) return serveStatic(req, res, path, 'public, max-age=86400')

    const user = sessionUser(req)
    if (!user) {
      const nav = req.headers['sec-fetch-mode'] === 'navigate' || /text\/html/.test(req.headers.accept ?? '')
      return nav && read ? redirect(res, '/login') : json(res, 401, { error: 'signed-out' })
    }
    // A friend's changes, counted together; the owner's app is trusted to save as often as it needs.
    const wait = !read && user.role !== 'owner' && ['/api/state', '/api/rsvp', '/api/suggest', '/api/group', '/api/trip', '/api/chat'].includes(path) && writes(user.name)
    if (wait) return send(res, 429, JSON.stringify({ error: 'rate-limit', message: `Too many changes at once. Try again in ${wait} s.` }), 'application/json', { 'Retry-After': String(wait) })
    if (path === '/api/me' && read) {
      const shared = privateFor(priv, user)
      return json(res, 200, { user: user.name, role: user.role, team: team(), ...(user.role === 'owner' || Object.keys(shared).length ? { private: shared } : {}) })
    }
    if (path === '/api/state') {
      if (read) return json(res, 200, revBody(user))
      if (req.method === 'PUT') {
        return run(req, res, MAX_STATE, (body) => ops.putState(user, body))
      }
    }
    if (path === '/api/rsvp' && req.method === 'PUT') return run(req, res, 8192, (b) => ops.rsvp(user, b?.id, b?.going))
    if (path === '/api/suggest') {
      if (req.method === 'POST') return run(req, res, 8192, (b) => ops.suggest(user, b))
      if (req.method === 'DELETE') { const [s, out] = await ops.dismiss(user, url.searchParams.get('id'), url.searchParams.get('outcome')); return json(res, s, out) }
      return json(res, 405, { error: 'method' })
    }
    if (path === '/api/chat') {
      if (read) return json(res, 200, { chat: Array.isArray(state.data.chat) ? state.data.chat : [] })
      if (req.method === 'POST') return run(req, res, 8192, (b) => ops.chat(user, b))
      if (req.method === 'DELETE') { const [s, out] = await ops.unchat(user, url.searchParams.get('id')); return json(res, s, out) }
      return json(res, 405, { error: 'method' })
    }
    if (path === '/api/group') {
      if (req.method === 'POST') return run(req, res, 16384, (b) => ops.groupAdd(user, b))
      if (req.method === 'DELETE') { const [s, out] = await ops.groupRemove(user, url.searchParams.get('id')); return json(res, s, out) }
      return json(res, 405, { error: 'method' })
    }
    if (path === '/api/trip' && req.method === 'PUT') return run(req, res, 65536, async (b) => (b?.trip === undefined ? [400, { error: 'bad-trip', message: 'Send { trip } (or trip: null to clear it).' }] : ops.setTrip(user, b.user, b.trip)))
    if (path === '/api/push' || path.startsWith('/api/push/')) { if (await push.handle(req, res, user, url)) return }
    if (path === '/api/weather') { if (await weather.handle(req, res, user, url)) return }
    if (path === '/api/route') { if (await routes.handle(req, res, user, url)) return }
    if (path === '/api/assistant') return assistant.handle(req, res, user)
    if (path.startsWith('/api/')) return json(res, 404, { error: 'not found' })
    if (!read) return send(res, 405, 'Method not allowed', 'text/plain')
    return serveStatic(req, res, path)
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((e) => {
      if (e.status === 413) return res.headersSent ? res.destroy() : send(res, 413, 'Too large', 'text/plain')
      console.error(e)
      if (!res.headersSent) send(res, 500, 'Server error', 'text/plain')
      else res.destroy()
    })
  })
  // cloudflared reuses idle connections for up to 90 s; closing them sooner makes it send requests
  // into a socket that is going away, and the visitor sees a 502.
  server.keepAliveTimeout = 120_000
  server.headersTimeout = 125_000
  weather.start()
  // Once a minute: anyone whose flight's online check-in has opened, and who hasn't taken off yet, hears so once.
  const checkIns = () => {
    const now = Date.now()
    for (const p of team()) for (const f of tripFor(p.name, state.data.trips?.[p.name]).flights) {
      const opens = checkInOpens(f)
      if (opens === null || now < opens || now >= Date.parse(f.depart)) continue
      push.remind(p.name, `checkin-${f.id}`, { title: `Check in for ${f.code}`, body: `Online check-in is open. ${CHECK_IN[f.id].where}.`, url: '#/', tag: `checkin-${f.id}`, kind: 'checkin' })
        .catch((e) => console.error('push:', e.message))
    }
  }
  const checkInTimer = setInterval(checkIns, 60e3)
  checkInTimer.unref?.()
  checkIns()
  const stopAll = () => { assistant.stopAll(); weather.stop(); clearInterval(checkInTimer) }
  return { server, stopAssistant: stopAll, flush: () => Promise.all([sessionsQ, stateQ.catch(() => {}), assistant.flush(), push.flush(), routes.flush()]) }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const here = dirname(fileURLToPath(import.meta.url))
  const port = Number(process.env.PORT ?? 8080)
  const { server, flush, stopAssistant } = await createTripServer({
    root: process.env.ROOT ?? join(here, '..', 'dist'),
    dataDir: process.env.DATA ?? join(here, '..', '.data'),
    privateFile: process.env.PRIVATE ?? join(here, 'private.json'),
  })
  server.listen(port, () => console.log(`trip server listening on :${port}`))
  const stop = () => {
    stopAssistant() // ends open assistant streams; their partial cost is settled and flush() saves it
    server.close(() => flush().then(() => process.exit(0)))
    setTimeout(() => server.closeIdleConnections(), 500).unref() // keep-alive sockets the ended streams leave behind
  }
  process.on('SIGTERM', stop)
  process.on('SIGINT', stop)
}
