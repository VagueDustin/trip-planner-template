import { useEffect, useState } from 'preact/hooks'
import { FLIGHTS, setPrivate, type Private } from '../data/trip'

// Who is signed in, and the shared trip state. The owner's edits (stars, done marks, plan changes,
// bookings, journal, home bases) save to the server: that is the group plan everyone sees. Each
// friend's own edits to their plan (the mine:* keys, layered on the group plan by lib/lens.ts) save
// the same way. Everything also stays in localStorage, so the app works offline and edits made
// offline go up when the connection comes back.

export type Role = 'owner' | 'viewer'
export interface Person { name: string; role: Role }
export interface Me { user: string; role: Role; team?: Person[]; private?: Private }

/** The group plan: only the owner writes these. Must match STATE_KEYS in server/server.mjs. */
export const SHARED = ['starred', 'done', 'homeBase', 'bookings', 'plan-overrides', 'journal', 'custom']
/** Everyone's own plan edits, kept per person on the server. Must match MINE_KEYS in server/server.mjs. */
export const MINE = ['mine:plan-overrides', 'mine:custom']
/**
 * Kept by the server and written through their own endpoints (lib/social.ts), so viewers can add to
 * them; never pushed. `people` holds everyone's own plan edits, `trips` the flights and stays they
 * entered, `activity` the recent changes.
 */
export const PULLED = ['rsvp', 'suggestions', 'people', 'trips', 'activity', 'chat']
export const STATE_EVENT = 'trip:state' // fired after server data replaces local copies
// PREV holds each shared key as this device last synced it, sent with an upload so the server
// applies only this device's own changes (its removals included) on top of edits made elsewhere.
// EPOCH changes whenever the server starts over from a backup (or empty), however far rev has moved since.
const ME = 'me', REV = 'state-rev', DIRTY = 'state-dirty', PREV = 'state-prev', EPOCH = 'state-epoch'
const SETS = ['starred', 'done'] // an absent set is an empty one; other absent keys have no synced copy
/** Service worker caches that hold no plan data and are slow to fill again: kept on sign out. */
const KEEP_CACHES = ['map-tiles', 'map-style', 'thumbs']
const POLL_MS = 60_000

function read<T>(key: string, fallback: T): T {
  try { return (JSON.parse(localStorage.getItem(key) ?? 'null') as T) ?? fallback } catch { return fallback }
}
function write(key: string, value: unknown) {
  try { value === undefined ? localStorage.removeItem(key) : localStorage.setItem(key, JSON.stringify(value)) } catch { /* private mode */ }
}

let me = read<Me | null>(ME, null)
// `npm run dev` has no server: you're the owner and everything stays on this device.
const local = import.meta.env?.DEV === true
export const isLocal = local
const subs = new Set<() => void>()

export const canEdit = () => local || me?.role === 'owner'
/** The signed-in person ('' in `npm run dev`) and everyone on the trip, as the server last said. */
export const whoAmI = () => ({ user: local ? '' : me?.user ?? '', role: (local ? 'owner' : me?.role ?? 'viewer') as Role, team: me?.team ?? [] })
/** The keys this device may upload: the group plan for the owner, and everyone's own edits. */
const pushable = () => (local || !me ? [] : me.role === 'owner' ? [...SHARED, ...MINE] : MINE)
const SYNCED = [...SHARED, ...MINE]

/** Run `f` whenever who is signed in changes; returns the unsubscribe. */
export function onMe(f: () => void) { subs.add(f); return () => { subs.delete(f) } }

function setMe(next: Me | null) {
  me = next
  write(ME, next ?? undefined)
  // Confirmation codes and private stays come from the server, only to the people they're shared with, and are never in the build.
  for (const f of FLIGHTS) f.confirmation = next?.private?.confirmations?.[f.id]
  setPrivate(next?.private)
  subs.forEach((f) => f())
}
setMe(me)

/** Signed-in name and whether this device may change the plan; re-renders when that changes. */
export function useAccess() {
  const [, bump] = useState(0)
  useEffect(() => { const f = () => bump((n) => n + 1); subs.add(f); return () => { subs.delete(f) } }, [])
  return { user: local ? '' : me?.user ?? '', canEdit: canEdit() }
}

/** Save a synced key locally and, when this person may change it, queue it for the server. */
export function persist(key: string, value: unknown) {
  write(key, value)
  if (!pushable().includes(key)) return
  const dirty = read<string[]>(DIRTY, [])
  if (!dirty.includes(key)) write(DIRTY, [...dirty, key])
  clearTimeout(pushTimer)
  pushTimer = setTimeout(push, 800)
}

/** `epoch` is new whenever the server starts over from a backup (or empty); `from` is the rev it started over from. */
interface State { rev: number; epoch?: string; from?: number; data: Record<string, unknown> }

const stored = (key: string) => { try { return localStorage.getItem(key) ?? 'null' } catch { return 'null' } }

/** Take the server's copy, except keys with edits not yet uploaded. When nothing changed, nothing is re-rendered. */
export function apply(s: State) {
  const epoch = read<string | null>(EPOCH, null)
  if (s.epoch) write(EPOCH, s.epoch)
  // Others' saves since a restore can carry rev past this device's, so a new epoch says it too, but
  // only to a device that saw revisions after the copy the server started over from: an older one
  // just takes the server's copy. None stored yet: a first sync, not a restore.
  const rev = read(REV, 0), newer = !!epoch && !!s.epoch && s.epoch !== epoch && rev > (s.from ?? Infinity)
  if (pushable().length && (s.rev < rev || newer)) return restored(s)
  const dirty = read<string[]>(DIRTY, [])
  const prev = read<Record<string, unknown>>(PREV, {})
  for (const k of SYNCED) if (!dirty.includes(k)) prev[k] = s.data[k] ?? (SETS.includes(k) ? [] : undefined)
  write(PREV, prev)
  // With uploads pending, keep the older revision so the server knows they were made on that copy.
  if (!dirty.length) write(REV, s.rev)
  const keys = [...SYNCED.filter((k) => !dirty.includes(k)), ...PULLED]
  if (keys.every((k) => stored(k) === JSON.stringify(s.data[k] ?? null))) return // the usual 60 s poll
  for (const k of keys) write(k, s.data[k] ?? undefined)
  dispatchEvent(new CustomEvent(STATE_EVENT))
}

/**
 * The server went back to an older copy (restored from a backup), so this device's copy is newer:
 * upload all of it, merged in whole rather than as changes since a copy the server no longer has.
 */
function restored(s: State) {
  write(DIRTY, pushable().filter((k) => stored(k) !== 'null'))
  write(PREV, undefined)
  write(REV, -1) // any base the server can't have, so the upload merges
  // Flights and stays are never pushed (lib/social.ts writes them), so send back yours if the backup
  // lacks or differs from it, and as the owner anyone's it lacks. First, so the upload's answer has them.
  const mine = read<Record<string, unknown>>('trips', {}), theirs = (s.data.trips ?? {}) as Record<string, unknown>
  const lost = Object.entries(mine).filter(([name, t]) =>
    name === me?.user ? JSON.stringify(t) !== JSON.stringify(theirs[name] ?? null) : me?.role === 'owner' && theirs[name] === undefined)
  void resendTrips(lost).then(push)
}

async function resendTrips(lost: [string, unknown][]) {
  for (const [user, trip] of lost) {
    try {
      const r = await fetch('/api/trip', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user, trip }) })
      if (!r.ok) continue
      const { trips } = (await r.json()) as { trips: unknown }
      fresh()
      write('trips', trips)
      dispatchEvent(new CustomEvent(STATE_EVENT))
    } catch { /* offline: the upload fails too */ }
  }
}

const signedOut = () => { location.href = '/login' }
let pushTimer: ReturnType<typeof setTimeout> | undefined
let pushing = false
let uploads = 0 // a pull answered before an upload landed carries an older copy than that upload's answer

/** A write straight to the server (lib/social.ts) landed: like an upload, it makes pulls already on their way stale. */
export const fresh = () => { uploads++ }

async function push() {
  const dirty = read<string[]>(DIRTY, [])
  if (!dirty.length || pushing || !pushable().length) return
  pushing = true
  let again = false
  try {
    const base = read(REV, 0)
    const set = Object.fromEntries(dirty.map((k) => [k, read(k, null)]))
    const was = read<Record<string, unknown>>(PREV, {})
    const prev = Object.fromEntries(dirty.filter((k) => was[k] !== undefined).map((k) => [k, was[k]]))
    const r = await fetch('/api/state', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ base, set, prev }) })
    if (r.status === 401) return signedOut()
    if (!r.ok) return // tried again on the next poll
    const s = (await r.json()) as State
    // Anything edited again while this was uploading stays queued, and goes up right after as
    // changes since what this upload sent.
    write(DIRTY, read<string[]>(DIRTY, []).filter((k) => JSON.stringify(read(k, null)) !== JSON.stringify(set[k])))
    write(PREV, { ...read(PREV, {}), ...set })
    // Nobody else saved in between, so those queued edits were made on the new revision.
    if (s.rev === base + 1) write(REV, s.rev)
    uploads++
    apply(s)
    again = read<string[]>(DIRTY, []).length > 0
  } catch { /* offline: tried again when back online */ } finally {
    pushing = false
    if (again) { clearTimeout(pushTimer); pushTimer = setTimeout(push, 800) }
  }
}

async function pull() {
  const n = uploads
  try {
    const r = await fetch('/api/state', { cache: 'no-store' })
    if (r.status === 401) return signedOut()
    const s = r.ok && ((await r.json()) as State)
    if (s && n === uploads) apply(s) // else it could look like the server went back to an older copy
  } catch { /* offline: keep the local copy */ }
}

const sync = () => push().then(pull)

/** Check who's signed in, then keep the shared state in step. Offline it keeps the last known role. */
export async function startSync() {
  if (local) return
  try {
    const r = await fetch('/api/me', { cache: 'no-store' })
    if (r.status === 401) return signedOut()
    if (r.ok) {
      const next = (await r.json()) as Me
      // Someone else on this device: their queue, revision and own plan aren't yours.
      if (me && me.user !== next.user) {
        for (const k of [DIRTY, REV, PREV, EPOCH, ...MINE, 'lens']) write(k, undefined)
        dispatchEvent(new CustomEvent(STATE_EVENT)) // overrides.ts drops its copy of their edits
      }
      // First sync on this device as the owner: an empty server takes this device's edits; otherwise
      // only its journal merges in, so an old browser can't overwrite the plan.
      if (next.role === 'owner' && read(REV, null) === null) {
        const s = await fetch('/api/state', { cache: 'no-store' }).then((x) => x.json() as Promise<State>)
        write(DIRTY, (s.rev === 0 ? SHARED : ['journal']).filter((k) => localStorage.getItem(k) !== null))
      }
      setMe(next)
    }
  } catch { /* offline */ }
  await sync()
  setInterval(() => document.visibilityState === 'visible' && sync(), POLL_MS)
  addEventListener('online', sync)
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && sync())
}

/**
 * Sign out: drop this device's copy of the trip (unless edits would be lost), then end the session.
 * Saved map areas and photos stay. Offline it refuses: the server must end the session.
 */
export async function signOut() {
  if (!navigator.onLine) return alert('You are offline. Sign out needs a connection, so try again when you are back online.')
  if (read<string[]>(DIRTY, []).length && !confirm('Some changes have not reached the server yet and will be lost. Sign out anyway?')) return
  for (const k of [...SYNCED, ...PULLED, ME, REV, DIRTY, PREV, EPOCH, 'lens']) write(k, undefined)
  try { await Promise.all((await caches.keys()).filter((k) => !KEEP_CACHES.includes(k)).map((k) => caches.delete(k))) } catch { /* no Cache API */ }
  try { await Promise.all((await navigator.serviceWorker.getRegistrations()).map((r) => r.unregister())) } catch { /* no SW */ }
  const form = Object.assign(document.createElement('form'), { method: 'post', action: '/logout' })
  document.body.append(form)
  form.submit()
}
