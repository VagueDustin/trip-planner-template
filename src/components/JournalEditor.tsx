import { useState } from 'preact/hooks'
import { useApp } from '../ctx'
import type { Item } from '../data/types'
import { newId, saveEntry, useJournal, type JournalEntry } from '../lib/journal'
import { Icon } from './Icon'
import '../styles/memories.css'

/**
 * Note, rating and optional location for a moment of the trip.
 * With `item` (in a place's sheet) it shows once the item is marked done and edits that item's entry.
 * Without one it is a free-form moment with its own title; `entry` edits an existing one.
 */
export function JournalEditor({ item, entry, onClose }: { item?: Item; entry?: JournalEntry; onClose?: () => void }) {
  const { done } = useApp()
  const journal = useJournal()
  const existing = entry ?? (item ? journal.find((e) => e.itemId === item.id) : undefined)
  const [title, setTitle] = useState(existing?.title ?? '')
  const [note, setNote] = useState(existing?.note ?? '')
  const [rating, setRating] = useState(existing?.rating)
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const uid = useState(newId)[0]

  if (item && !done.has(item.id)) return null

  const save = (where?: { lat: number; lon: number }) => {
    const t = (item?.title ?? title).trim()
    if (!t) { setStatus('Give it a title first.'); return }
    const e: JournalEntry = {
      id: existing?.id ?? newId(), title: t, note: note.trim(), at: existing?.at ?? new Date().toISOString(),
      ...(item || existing?.itemId ? { itemId: item?.id ?? existing!.itemId } : {}),
      ...(rating ? { rating } : {}),
      ...(where ?? (existing?.lat !== undefined ? { lat: existing.lat, lon: existing.lon } : {})),
    }
    saveEntry(e)
    setStatus(where ? 'Saved with where you are.' : 'Saved.')
    onClose?.()
  }

  // Location is asked for only here, when you tap the button.
  const saveHere = () => {
    if (!navigator.geolocation) { setStatus("This browser can't share your location. Tap Save instead."); return }
    setBusy(true); setStatus('Finding you...')
    navigator.geolocation.getCurrentPosition(
      (p) => { setBusy(false); save({ lat: +p.coords.latitude.toFixed(5), lon: +p.coords.longitude.toFixed(5) }) },
      () => { setBusy(false); setStatus("Couldn't get your location. Tap Save to keep it without one.") },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
    )
  }

  return (
    <section class="jedit" aria-labelledby={uid}>
      <h3 id={uid} class="eyebrow">{item ? 'How was it?' : existing ? 'Edit moment' : 'Add a moment'}</h3>
      {!item && (
        <label class="field">Title
          <input class="input" value={title} maxLength={200} placeholder="Ramen near the hotel" onInput={(e) => setTitle(e.currentTarget.value)} />
        </label>
      )}
      <fieldset class="jstars">
        <legend class="field">Rating</legend>
        {[1, 2, 3, 4, 5].map((n) => (
          <label class={rating && n <= rating ? 'on' : ''}>
            <input type="radio" name={uid + 'r'} value={n} checked={rating === n} class="sr-only"
              onClick={() => setRating(rating === n ? undefined : n)} />
            <Icon name="star" size={28} /><span class="sr-only">{n} star{n > 1 ? 's' : ''}</span>
          </label>
        ))}
      </fieldset>
      <label class="field">Note
        <textarea class="input" rows={3} maxLength={5000} value={note} placeholder="What made it worth it, who you met, what to try next time"
          onInput={(e) => setNote(e.currentTarget.value)} />
      </label>
      {existing?.lat !== undefined && <p class="muted">Location saved with this moment.</p>}
      <div class="jbtns">
        <button class="btn primary" onClick={() => save()} disabled={busy}><Icon name="check" size={18} />Save</button>
        <button class="btn" onClick={saveHere} disabled={busy}><Icon name="locate" size={18} />Save where I am</button>
        {onClose && <button class="btn ghost" onClick={onClose}>Cancel</button>}
      </div>
      <p class="muted jstatus" role="status">{status}</p>
    </section>
  )
}
