import { useEffect, useMemo, useState } from 'preact/hooks'
import { persist, STATE_EVENT } from './sync'

// The trip journal: notes, ratings and (only when you tap for it) where you were.
// The owner's journal syncs to the server (lib/sync.ts); export/import still makes a copy.

export interface JournalEntry {
  id: string
  itemId?: string // the idea this is about; absent for a free-form moment
  title: string
  note: string
  rating?: number // 1-5
  at: string // ISO time the moment was saved
  lat?: number
  lon?: number
}

const KEY = 'journal'
const EVENT = 'trip:journal'
const MAX_IMPORT = 2_000_000 // characters; a journal is a few KB

export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const inRange = (v: unknown, lim: number): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= lim

/** One entry from untrusted JSON (storage or an imported file), or null if it isn't one. */
export function parseEntry(raw: unknown): JournalEntry | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  const title = str(r.title, 200)
  if (!title || typeof r.at !== 'string' || !Number.isFinite(Date.parse(r.at))) return null
  const e: JournalEntry = { id: str(r.id, 100) || newId(), title, note: str(r.note, 5000), at: new Date(r.at).toISOString() }
  const itemId = str(r.itemId, 200)
  if (itemId) e.itemId = itemId
  if (Number.isInteger(r.rating) && (r.rating as number) >= 1 && (r.rating as number) <= 5) e.rating = r.rating as number
  if (inRange(r.lat, 90) && inRange(r.lon, 180)) { e.lat = r.lat; e.lon = r.lon }
  return e
}

/** Entries from a journal export ({ entries: [...] }) or a bare array; invalid rows are dropped. */
export function parseJournal(raw: unknown): JournalEntry[] {
  const rows = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? (raw as { entries?: unknown }).entries : null
  if (!Array.isArray(rows)) throw new Error('Not a journal file')
  const seen = new Set<string>()
  return rows.map(parseEntry).filter((e): e is JournalEntry => !!e && !seen.has(e.id) && !!seen.add(e.id))
}

/** Your entries; deletion markers (and anything else that isn't an entry) are left out. */
export function loadJournal(): JournalEntry[] {
  try { return parseJournal(JSON.parse(localStorage.getItem(KEY) ?? '[]')) } catch { return [] }
}

/** What a deleted entry leaves in the synced list, so a sync from an older copy can't bring it back (server.mjs mergeById). */
interface Tombstone { id: string; deleted: true; at: string }
const isTombstone = (r: unknown): r is Tombstone =>
  !!r && typeof r === 'object' && (r as Tombstone).deleted === true && typeof (r as Tombstone).id === 'string'

function tombstones(): Tombstone[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(raw) ? raw.filter(isTombstone) : []
  } catch { return [] }
}

/** Save the entries plus the markers of deleted ones; saving an entry again drops its marker. */
function write(entries: JournalEntry[], gone = tombstones()) {
  const live = new Set(entries.map((e) => e.id))
  persist(KEY, [...entries, ...gone.filter((t) => !live.has(t.id))])
  dispatchEvent(new CustomEvent(EVENT))
}

/** Add or replace (by id). */
export function saveEntry(e: JournalEntry) {
  const all = loadJournal()
  const i = all.findIndex((x) => x.id === e.id)
  i < 0 ? all.push(e) : (all[i] = e)
  write(all)
}

export function deleteEntry(id: string) {
  write(loadJournal().filter((e) => e.id !== id), [...tombstones().filter((t) => t.id !== id), { id, deleted: true, at: new Date().toISOString() }])
}

export function exportJournal(entries = loadJournal()) {
  return JSON.stringify({ kind: 'trip-journal', version: 1, exported: new Date().toISOString(), entries }, null, 1)
}

/** Merge an exported file into the journal. Entries you already have are kept as they are, so an
 *  old backup can never overwrite newer edits. Throws with a readable message on a bad file. */
export function importJournal(text: string) {
  if (text.length > MAX_IMPORT) throw new Error('File is too big to be a journal')
  let raw: unknown
  try { raw = JSON.parse(text) } catch { throw new Error('Not a JSON file') }
  const incoming = parseJournal(raw)
  const all = loadJournal()
  const have = new Set(all.map((e) => e.id))
  const added = incoming.filter((e) => !have.has(e.id))
  write([...all, ...added])
  return { added: added.length, skipped: incoming.length - added.length }
}

/** Live list of entries, newest first; updates when any component (or another tab) saves. */
export function useJournal() {
  const [entries, setEntries] = useState(loadJournal)
  useEffect(() => {
    const on = () => setEntries(loadJournal())
    addEventListener(EVENT, on)
    addEventListener(STATE_EVENT, on)
    addEventListener('storage', on)
    return () => { removeEventListener(EVENT, on); removeEventListener(STATE_EVENT, on); removeEventListener('storage', on) }
  }, [])
  return useMemo(() => [...entries].sort((a, b) => b.at.localeCompare(a.at)), [entries])
}
