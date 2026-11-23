// "Add plan": your own plan on a day (title, time, place, note, tags), saved with lib/custom.ts, or
// for friends a plan added to the group plan (lib/social.ts addToGroup). A bottom sheet on phones and a
// right-hand panel on laptops (the shared .sheet styles).
import { createPortal } from 'preact/compat'
import { useEffect, useRef, useState } from 'preact/hooks'
import { useApp } from '../ctx'
import { CITY, DAYS, setTrip, TRIP, type Trip } from '../data/trip'
import type { Item } from '../data/types'
import { addCustom, removeCustom, restoreCustom, slotFor, updateCustom, type CustomInput } from '../lib/custom'
import { ownerName, tripOf } from '../lib/lens'
import { getOverrides, undoable } from '../lib/overrides'
import { SLOT_LABEL, slotsOn, type Slot } from '../lib/plan'
import { addToGroup, removeFromGroup } from '../lib/social'
import { CHIP_TAGS, tagColor, tagLabel } from '../lib/tags'
import { currentDay, fmtDate, fmtMin, hhmm, toMin } from '../lib/time'
import { Icon } from './Icon'
import { toast } from './Toast'
import '../styles/sheet.css'
import '../styles/plan.css'

type Pos = { lat: number; lon: number }
const NUM = '(-?\\d{1,3}(?:\\.\\d+)?)'
// The place's own pin (!3d..!4d..) beats a search or route target, which beats the view centre (@lat,lon).
const LINK_FORMS = [
  new RegExp(`!3d${NUM}!4d${NUM}`),
  new RegExp(`[?&](?:q|query|ll|destination|daddr)=(?:loc:)?${NUM},\\s*${NUM}`),
  new RegExp(`@${NUM},${NUM}`),
  new RegExp(`^\\s*${NUM},\\s*${NUM}\\s*$`), // coordinates copied from a dropped pin
]

/** Coordinates in a pasted Google Maps link (or a bare "lat, lon"); null when there are none, as in short links. */
export function parseMapsLink(text: string): Pos | null {
  let s = text
  try { s = decodeURIComponent(text) } catch { /* a stray % : read it as typed */ }
  for (const re of LINK_FORMS) {
    const m = s.match(re)
    if (!m) continue
    const lat = Number(m[1]), lon = Number(m[2])
    return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon } : null
  }
  return null
}

const plus24 = (t: string) => `${Number(t.slice(0, 2)) + 24}:${t.slice(3)}`

/** A time just after midnight belongs to the evening before when that day's free time runs past 24:00 ("01:30" is "25:30"). */
export function lateTime(t: string, date: string): string {
  const day = DAYS.find((d) => d.date === date)
  if (!t || !day || t >= '04:00' || toMin(day.free[1]) <= 1440) return t
  return plus24(t)
}

/**
 * The times to save. Small hours roll to the evening before (lateTime); an end before the start
 * runs past midnight on any day (21:00 to 00:30 ends at 24:30); and with no end, a late start
 * stops at the end of the day's free time, since the planner drops a plan that runs past it.
 */
export function planTimes(date: string, start: string, end: string): { start: string; end: string } {
  const s = lateTime(start, date)
  if (!s) return { start: '', end: '' }
  let e = lateTime(end, date)
  if (e && e < '04:00' && toMin(e) <= toMin(s)) e = plus24(e)
  const to = DAYS.find((d) => d.date === date)?.free[1]
  if (!e && to && toMin(s) < toMin(to) && toMin(s) + 120 > toMin(to)) e = to
  return { start: s, end: e }
}

/** Does a plan at these times fall outside the day's free window, where the planner drops it? */
export function outsideFree(date: string, start: string, end: string): boolean {
  const day = DAYS.find((d) => d.date === date)
  if (!day || !start) return false
  const [from, to] = day.free.map(toMin)
  const s = toMin(start)
  return s < from - 30 || (end ? toMin(end) : s + 120) > to
}

/** Run `f` on someone else's trip: slotsOn, planTimes and the rest read the days on screen (DAYS). */
export function onTrip<T>(trip: Trip, f: () => T): T {
  const was = TRIP
  setTrip(trip)
  try { return f() } finally { setTrip(was) }
}

/** "Thu Nov 4" */
export const dayLabel = (date: string) => fmtDate(date).replace(',', '')

const DEFAULT_NOTE = 'Added to the plan.' // buildCustom's summary when there is no note

/** A plan of your own as the form would send it, to put it in the group plan; `slot` for one without a start time. */
export function inputOf(it: Item, slot?: Slot): CustomInput {
  const { date, start, end } = it.dates[0]
  return { title: it.title, date, start, end, slot: start ? undefined : slot, city: it.city, area: it.area, lat: it.lat, lon: it.lon,
    url: it.url, note: it.summary === DEFAULT_NOTE ? null : it.summary, tags: it.tags }
}

const asInput = (t?: string | null) => (t ? hhmm(toMin(t)) : '') // <input type=time> only takes 00:00-23:59
type Field = 'title' | 'date' | 'time' | 'form'
const fieldOf = (msg: string): Field => (/title/i.test(msg) ? 'title' : /trip day/i.test(msg) ? 'date' : /time/i.test(msg) ? 'time' : 'form')

interface FormProps {
  date?: string // the day to start on
  edit?: Item // a custom plan to change
  prefill?: Partial<CustomInput> // e.g. from a friend's suggestion
  onClose: () => void
  onSaved?: (item: Item) => void
}

/** The Add plan (or Edit plan) dialog. Saves with addCustom / updateCustom and toasts an Undo. */
export function AddPlanForm({ date, edit, prefill = {}, onClose, onSaved }: FormProps) {
  const { items, now, canEdit, planEditable } = useApp()
  const first = edit?.dates[0]
  // Friends add to their own plan or the group plan; the owner's own plan is the group plan.
  const [to, setTo] = useState<'mine' | 'group'>(planEditable ? 'mine' : 'group')
  const [busy, setBusy] = useState(false)
  const [title, setTitle] = useState(edit?.title ?? prefill.title ?? '')
  const [day, setDay] = useState(first?.date ?? prefill.date ?? date ?? currentDay(now)?.day.date ?? DAYS[0].date)
  const [start, setStart] = useState(asInput(first?.start ?? prefill.start))
  const [end, setEnd] = useState(asInput(first?.end ?? prefill.end))
  const [slot, setSlot] = useState<Slot>((edit && getOverrides().pin?.[edit.id]?.slot) || prefill.slot || slotFor(start))
  const [area, setArea] = useState(edit?.area ?? prefill.area ?? '')
  const [query, setQuery] = useState('')
  const lat = edit?.lat ?? prefill.lat, lon = edit?.lon ?? prefill.lon
  const [pos, setPos] = useState<Pos | null>(lat != null && lon != null ? { lat, lon } : null)
  const [posFrom, setPosFrom] = useState(pos ? 'Location saved' : '')
  const [url, setUrl] = useState(edit?.url ?? prefill.url ?? '')
  const [note, setNote] = useState(edit ? (edit.summary === DEFAULT_NOTE ? '' : edit.summary) : prefill.note ?? '')
  const [tags, setTags] = useState<string[]>(edit?.tags ?? prefill.tags ?? [])
  const [err, setErr] = useState<{ field: Field; msg: string } | null>(null)
  const titleRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null // give focus back on close
    titleRef.current?.focus()
    // Capture phase, so Escape closes this form and not the item sheet underneath it.
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
    addEventListener('keydown', key, true)
    const wasLocked = document.body.classList.contains('locked')
    document.body.classList.add('locked')
    return () => { removeEventListener('keydown', key, true); if (!wasLocked) document.body.classList.remove('locked'); opener?.focus?.() }
  }, [])

  const toGroup = !canEdit && !edit && to === 'group'
  // The owner's plans go in the group plan even while looking at a friend's (Plan it on a suggestion).
  const trip = toGroup || canEdit ? tripOf(ownerName()) : TRIP
  // The day chosen, or the first of the group's when it isn't one of them.
  const d = trip.days.find((x) => x.date === day) ?? trip.days[0]
  const on = d.date, city = d.city
  const slots = onTrip(trip, () => slotsOn(on))
  const chosen = slots.includes(slot) ? slot : slots[0] // a day after landing has no morning
  const q = query.trim().toLowerCase()
  const hits = q.length < 2 ? [] : items.filter((i) => i.city === city && !i.advice && !i.custom &&
    `${i.title} ${i.title_local ?? ''} ${i.area ?? ''}`.toLowerCase().includes(q)).slice(0, 5)
  const late = onTrip(trip, () => planTimes(on, start, end))

  const onPlace = (v: string) => {
    const t = v.trim()
    const link = parseMapsLink(t)
    if (link || /^https?:\/\//i.test(t)) {
      // A link sets the location (and stays on the plan as its link); the field is free for an area again.
      setPos(link); setPosFrom(link ? 'Location from the link' : ''); setUrl(t); setArea(''); setQuery('')
      return
    }
    setArea(v); setQuery(v)
  }
  const pick = (i: Item) => {
    setArea(i.area ?? i.title); setQuery('')
    if (i.lat !== null && i.lon !== null) { setPos({ lat: i.lat, lon: i.lon }); setPosFrom(`Location of ${i.title}`) }
    if (!title.trim()) setTitle(i.title)
  }
  const toggleTag = (t: string) => setTags(tags.includes(t) ? tags.filter((x) => x !== t) : [...tags, t])

  const save = (e: Event) => {
    e.preventDefault()
    if (!start && !chosen) {
      setErr({ field: 'time', msg: 'Add a start time: that day has no free slot.' })
      return
    }
    const input: CustomInput = {
      title, date: on, start: late.start || null, end: late.end || null, slot: start ? undefined : chosen,
      area: area.trim() || null, lat: pos?.lat ?? null, lon: pos?.lon ?? null, url: url || null, note, tags,
    }
    if (toGroup) {
      // The server checks it too; its message shows inline like the form's own.
      setBusy(true)
      addToGroup({ plan: input }).then((id) => {
        toast(`Added to the group plan for ${dayLabel(on)}`, { label: 'Undo', run: () => removeFromGroup(id).catch((x) => toast((x as Error).message)) })
        onClose()
      }).catch((x) => { const msg = (x as Error).message; setErr({ field: fieldOf(msg), msg }) }).finally(() => setBusy(false))
      return
    }
    try {
      if (edit) {
        let item!: Item
        // Undo puts back the plan and only the pin and skip this changed, so a skipped plan stays skipped.
        const undoPin = undoable(() => { item = onTrip(trip, () => updateCustom(edit.id, input)) }) // checked against the days it goes on
        toast('Plan updated', { label: 'Undo', run: () => { restoreCustom(edit); undoPin() } })
        onSaved?.(item)
      } else {
        const item = onTrip(trip, () => addCustom(input))
        toast(`Added to ${dayLabel(on)}`, { label: 'Undo', run: () => removeCustom(item.id) })
        onSaved?.(item)
      }
      onClose()
    } catch (x) {
      const msg = (x as Error).message
      setErr({ field: fieldOf(msg), msg })
      document.getElementById(`plan-${fieldOf(msg)}`)?.focus()
    }
  }

  const errFor = (f: Field) => err?.field === f && <p class="plan-err" id={`plan-${f}-err`} role="alert">{err.msg}</p>
  const invalid = (f: Field) => (err?.field === f ? { 'aria-invalid': true, 'aria-describedby': `plan-${f}-err` } : {})
  const free = d.free
  const outside = onTrip(trip, () => outsideFree(on, late.start, late.end))

  return createPortal(
    <div class="sheet-backdrop plan-backdrop">
      <div class="sheet flush plan-sheet" role="dialog" aria-modal="true" aria-labelledby="plan-heading">
        <form onSubmit={save} onInput={() => setErr(null)} noValidate>
          <div class="sheet-pad">
            <div class="sheet-grip" aria-hidden="true" />
            <header class="plan-head">
              <h2 id="plan-heading">{edit ? 'Edit plan' : 'Add plan'}</h2>
              <button type="button" class="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" /></button>
            </header>

            {!canEdit && !edit && planEditable && (
              <div class="field">Add to
                <div class="seg" role="group" aria-label="Add to">
                  {([['mine', 'Your plan'], ['group', 'Group plan']] as const).map(([k, label]) => (
                    <button type="button" class={to === k ? 'on' : ''} aria-pressed={to === k} onClick={() => setTo(k)}>{label}</button>
                  ))}
                </div>
              </div>
            )}
            {toGroup && <p class="plan-hint info"><Icon name="users" size={16} />Goes in the group plan for everyone. You can take it back.</p>}

            <label class="field">Title
              <input ref={titleRef} id="plan-title" class="input" value={title} maxLength={120} autoComplete="off"
                placeholder="Dinner with Kenji" onInput={(e) => setTitle(e.currentTarget.value)} {...invalid('title')} />
            </label>
            {errFor('title')}

            <label class="field">Day
              <select id="plan-date" class="input" value={on} onChange={(e) => setDay(e.currentTarget.value)} {...invalid('date')}>
                {trip.days.map((d) => <option value={d.date}>{dayLabel(d.date)} · {CITY[d.city].name}</option>)}
              </select>
            </label>
            {errFor('date')}

            <div class="plan-two">
              <label class="field"><span>Start <span class="plan-opt">optional</span></span>
                <input id="plan-time" type="time" class="input" value={start} onChange={(e) => setStart(e.currentTarget.value)} {...invalid('time')} />
              </label>
              <label class="field"><span>End <span class="plan-opt">optional</span></span>
                <input type="time" class="input" value={end} disabled={!start} onChange={(e) => setEnd(e.currentTarget.value)} />
              </label>
            </div>
            {!start && slots.length > 0 && (
              <div class="field">Time of day
                <div class="seg" role="group" aria-label="Time of day">
                  {slots.map((s) => <button type="button" class={s === chosen ? 'on' : ''} aria-pressed={s === chosen} onClick={() => setSlot(s)}>{SLOT_LABEL[s]}</button>)}
                </div>
              </div>
            )}
            {errFor('time')}
            {outside ? (
              <p class="plan-hint"><Icon name="alert" size={16} />Outside your free time that day ({fmtMin(toMin(free[0]))} to {fmtMin(toMin(free[1]))}), so it won't fit on the timeline.</p>
            ) : start && !end && late.end && (
              <p class="plan-hint info"><Icon name="info" size={16} />No end time, so it ends at {fmtMin(toMin(late.end))}, when your free time that day ends.</p>
            )}

            <label class="field"><span>Place <span class="plan-opt">optional</span></span>
              <input class="input" value={area} autoComplete="off" placeholder="Search ideas, paste a Google Maps link, or type an area"
                onInput={(e) => onPlace(e.currentTarget.value)} />
            </label>
            {hits.length > 0 && (
              <ul class="plan-hits" aria-label="Matching ideas">
                {hits.map((i) => (
                  <li><button type="button" onClick={() => pick(i)} style={{ '--c': tagColor(i.tags[0]) }}>
                    <strong>{i.title}</strong><small>{[i.area, CITY[i.city].name].filter(Boolean).join(', ')}</small>
                  </button></li>
                ))}
              </ul>
            )}
            {(pos || url) && (
              <div class="plan-pos">
                <Icon name={pos ? 'pin' : 'link'} size={16} />
                <span>{pos ? posFrom : area.trim() ? 'Link saved.' : 'Link saved. It has no coordinates, so add an area too.'}</span>
                <button type="button" class="btn ghost sm" onClick={() => { setPos(null); setUrl('') }} aria-label="Remove location and link">
                  <Icon name="x" size={16} />
                </button>
              </div>
            )}

            <label class="field"><span>Note <span class="plan-opt">optional</span></span>
              <textarea class="input" rows={2} maxLength={1000} value={note} placeholder="Booked under my name, meet at the east exit"
                onInput={(e) => setNote(e.currentTarget.value)} />
            </label>

            <fieldset class="plan-tags">
              <legend>Tags <span class="plan-opt">up to 4</span></legend>
              <div class="chips">
                {CHIP_TAGS.map((t) => (
                  <button type="button" class={tags.includes(t) ? 'chip on' : 'chip'} style={{ '--c': tagColor(t) }} aria-pressed={tags.includes(t)}
                    disabled={!tags.includes(t) && tags.length >= 4} onClick={() => toggleTag(t)}>{tagLabel(t)}</button>
                ))}
              </div>
            </fieldset>
            {errFor('form')}
          </div>

          <div class="sheet-bar plan-foot">
            <button type="button" class="btn" onClick={onClose}>Cancel</button>
            <button type="submit" class="btn primary" disabled={busy}><Icon name={edit ? 'check' : 'plus'} size={18} />{edit ? 'Save' : 'Add plan'}</button>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  )
}

/**
 * Button that opens the Add plan form, preset to `date` when given. For your own plan, and for
 * friends also the group plan; nothing for the owner looking at someone else's plan.
 */
export function AddPlanButton({ date, class: cls = 'btn', label = 'Add plan' }: { date?: string; class?: string; label?: string }) {
  const { canEdit, planEditable } = useApp()
  const [open, setOpen] = useState(false)
  if (canEdit && !planEditable) return null
  return (
    <>
      <button type="button" class={cls} onClick={() => setOpen(true)} aria-label={label ? undefined : 'Add plan'}>
        <Icon name="plus" size={18} />{label}
      </button>
      {open && <AddPlanForm date={date} onClose={() => setOpen(false)} />}
    </>
  )
}
