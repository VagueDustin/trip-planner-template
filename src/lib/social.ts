import { useEffect, useState } from 'preact/hooks'
import type { TripInput } from '../data/trip'
import type { CustomInput } from './edits'
import type { Slot } from './plan'
import { apply, fresh, isLocal, STATE_EVENT } from './sync'

// Things friends (viewers) can do too: say "I'm in" for an idea, suggest something, add to the group
// plan, and enter their own flights and stays. The server keeps all of it and hands it out with the
// shared state; writes go straight to the server (no offline queue: they need a connection, and the
// UI says so when one fails).

export type Rsvp = Record<string, string[]> // item id -> names who are in
export interface Suggestion { id: string; by: string; at: string; text: string; itemId?: string; date?: string }
/** A recent change, newest last (server.mjs record): what notifications are sent from. */
export interface Activity { id: string; at: string; by: string; text: string; kind: 'plan' | 'requests' | 'rsvp'; date?: string }

const EVENT = 'trip:social'

function read<T>(key: string, fallback: T): T {
  try { return (JSON.parse(localStorage.getItem(key) ?? 'null') as T) ?? fallback } catch { return fallback }
}
function write(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)) } catch { /* private mode */ }
  dispatchEvent(new CustomEvent(EVENT))
}

function useStored<T>(key: string, fallback: T): T {
  const [v, set] = useState(() => read(key, fallback))
  useEffect(() => {
    const on = () => set(read(key, fallback))
    addEventListener(EVENT, on)
    addEventListener(STATE_EVENT, on)
    return () => { removeEventListener(EVENT, on); removeEventListener(STATE_EVENT, on) }
  }, [key])
  return v
}

export const useRsvp = () => useStored<Rsvp>('rsvp', {})
export const useSuggestions = () => useStored<Suggestion[]>('suggestions', [])
export const useActivity = () => useStored<Activity[]>('activity', [])
export const useTrips = () => useStored<Record<string, TripInput>>('trips', {})
export const useChat = () => useStored<ChatMsg[]>('chat', [])
export const readSuggestions = () => read<Suggestion[]>('suggestions', [])
export const readActivity = () => read<Activity[]>('activity', [])
export const readChat = () => read<ChatMsg[]>('chat', [])

/** A group chat message (server.mjs ops.chat): text, a shared spot, or both. */
export interface ChatPin { lat: number; lon: number; label?: string }
export interface ChatMsg { id: string; by: string; at: string; text?: string; pin?: ChatPin; via?: 'claude' }

/** Send to the group chat (`via` the assistant, for its post_to_chat). Needs a connection, like the other writes here. */
export async function sendChat(text: string, user: string, pin?: ChatPin, via?: 'claude') {
  const body = { text: text.trim().slice(0, 2000) || undefined, pin, via }
  if (isLocal) return write('chat', [...read<ChatMsg[]>('chat', []), { id: Date.now().toString(36), by: user || 'me', at: new Date().toISOString(), ...body }])
  online()
  write('chat', (await call<{ chat: ChatMsg[] }>('POST', '/api/chat', body)).chat)
}

/** Delete one of your messages (the owner: anyone's). */
export async function deleteChat(id: string) {
  if (isLocal) return write('chat', read<ChatMsg[]>('chat', []).filter((m) => m.id !== id))
  online()
  write('chat', (await call<{ chat: ChatMsg[] }>('DELETE', `/api/chat?id=${encodeURIComponent(id)}`)).chat)
}

/** Fetch just the chat, for quicker updates than the 60 s state poll while it's open. Quiet on failure. */
export async function refreshChat() {
  if (isLocal || !navigator.onLine) return
  try {
    const r = await fetch('/api/chat', { cache: 'no-store' })
    if (!r.ok) return
    const { chat } = await r.json() as { chat: ChatMsg[] }
    if (JSON.stringify(chat) !== localStorage.getItem('chat')) write('chat', chat)
  } catch { /* the next poll tries again */ }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined })
  if (r.status === 401) { location.href = '/login'; throw new Error('Signed out.') }
  const data = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(data.message || (data.error === 'read-only' ? 'Only the owner can do that.' : data.error || `Server error ${r.status}.`))
  fresh() // a pull already on its way carries the copy from before this write
  return data as T
}

/** Say you're in (or out) for an idea. Optimistic; throws (after rolling back) if it didn't save. */
export async function setGoing(id: string, user: string, going: boolean) {
  const before = read<Rsvp>('rsvp', {})
  const names = new Set(before[id] ?? [])
  going ? names.add(user || 'me') : names.delete(user || 'me')
  write('rsvp', { ...before, [id]: [...names] })
  if (isLocal) return
  try { write('rsvp', (await call<{ rsvp: Rsvp }>('PUT', '/api/rsvp', { id, going })).rsvp) } catch (e) {
    write('rsvp', before)
    throw new Error(navigator.onLine ? (e as Error).message : 'You are offline. Try again with a connection.')
  }
}

const online = () => { if (!navigator.onLine) throw new Error('You are offline. Try again with a connection.') }

/** Suggest something to the owner (anyone signed in), optionally for a day. */
export async function suggest(text: string, user: string, itemId?: string, date?: string) {
  const s: Suggestion = { id: Date.now().toString(36), by: user || 'me', at: new Date().toISOString(), text: text.trim().slice(0, 2000), itemId, date }
  if (isLocal) return write('suggestions', [...read<Suggestion[]>('suggestions', []), s])
  online()
  write('suggestions', (await call<{ suggestions: Suggestion[] }>('POST', '/api/suggest', { text: s.text, itemId, date })).suggestions)
}

/** Clear a suggestion (the owner, or whoever made it); `planned` tells its author it made the plan. */
export async function dismissSuggestion(id: string, planned = false) {
  if (isLocal) return write('suggestions', read<Suggestion[]>('suggestions', []).filter((s) => s.id !== id))
  write('suggestions', (await call<{ suggestions: Suggestion[] }>('DELETE', `/api/suggest?id=${encodeURIComponent(id)}${planned ? '&outcome=planned' : ''}`)).suggestions)
}

type State = { rev: number; data: Record<string, unknown> }

/**
 * Add to the group plan (friends too): an idea on a day and slot, or a plan of your own. Additions
 * only; the owner and whoever added it can take it back. Returns the id that went in.
 */
export async function addToGroup(add: { itemId: string; date: string; slot: Slot } | { plan: CustomInput }): Promise<string> {
  online()
  const r = await call<State & { id: string }>('POST', '/api/group', add)
  apply(r)
  return r.id
}

/** Take back something you added to the group plan (the owner: anything). */
export async function removeFromGroup(id: string) {
  online()
  apply(await call<State>('DELETE', `/api/group?id=${encodeURIComponent(id)}`))
}

/** Save someone's flights and stays (your own; the owner anyone's); null clears them. */
export async function saveTrip(trip: TripInput | null, user?: string) {
  if (isLocal) { write('trips', { ...read<Record<string, TripInput>>('trips', {}), [user || 'me']: trip ?? undefined }); return void dispatchEvent(new CustomEvent(STATE_EVENT)) }
  online()
  const r = await call<State & { trips: Record<string, TripInput> }>('PUT', '/api/trip', { user, trip })
  write('trips', r.trips) // first: should apply() find the server restored, it sends back this trip, not the older one
  apply(r) // the save's new rev, so after a restore this device knows its trip is newer (lib/sync.ts)
  dispatchEvent(new CustomEvent(STATE_EVENT)) // the days on screen may change (lib/lens.ts)
}
