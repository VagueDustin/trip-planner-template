import { useState } from 'preact/hooks'
import { useApp } from '../ctx'
import { PICKS } from '../data/picks'
import { TRIP, type Trip, type TripDay } from '../data/trip'
import type { Item } from '../data/types'
import { availableOn } from '../lib/hours'
import { ownerName, tripOf } from '../lib/lens'
import { getOverrides, groupOverrides, pinItem, skipItem, undoable, unpinItem, useOverrides } from '../lib/overrides'
import { SLOT_LABEL, slotsOn, type Overrides, type Slot } from '../lib/plan'
import { addToGroup, removeFromGroup } from '../lib/social'
import { begun, currentDay, fmtDate } from '../lib/time'
import { dayLabel, onTrip } from './AddPlan'
import { Icon } from './Icon'
import { nameOf } from './ItemCard'
import { toast } from './Toast'
import '../styles/sheet.css'

/** Run a plan edit and offer to take it back. */
function withUndo(text: string, change: () => void) {
  toast(text, { label: 'Undo', run: undoable(change) })
}

const fail = (e: unknown) => toast((e as Error).message)

type Pin = NonNullable<Overrides['pin']>[string]

/**
 * The pin to show and the day to start on, from this plan's days only: a friend's own plan holds
 * the group's pins on days they aren't on the trip (Honolulu for Sam), and those aren't theirs.
 */
export function startOn(days: TripDay[], pin: Pin | undefined, picked: string | undefined, today: string) {
  const on = (date?: string) => days.some((d) => d.date === date)
  const shown = on(pin?.date) ? pin : undefined
  // The day you picked, or a good one on this plan's days (they change with Your plan / Group plan).
  return { pin: shown, date: on(picked) ? picked : shown?.date ?? (days.find((d) => d.date >= today) ?? days[0])?.date }
}

/**
 * "Plan for...": put an idea on a day and slot you choose; the planner fits the rest around it. On
 * your own plan it changes yours; friends can also add it to the group plan (additions only).
 */
export function PlanPicker({ item }: { item: Item }) {
  const { now, canEdit, planEditable, user, plans } = useApp()
  const ov = useOverrides() // re-renders on every plan change
  // Only days in its city when it's open (or, for an event, on).
  const daysOn = (trip: Trip) => onTrip(trip, () => trip.days.filter((d) => d.city === item.city && availableOn(item, d.date) && slotsOn(d.date).length))
  const own = daysOn(TRIP)
  // Friends choose Your plan or Group plan, unless their own trip has no day for it (Honolulu for Sam).
  const choose = !canEdit && planEditable && own.length > 0
  const [to, setTo] = useState<'mine' | 'group'>(choose ? 'mine' : 'group')
  const [busy, setBusy] = useState(false)
  const group = !canEdit && (to === 'group' || !choose) // the owner's own plan is the group's
  const trip = group ? tripOf(ownerName()) : TRIP
  const days = group ? daysOn(trip) : own
  const edits = group ? groupOverrides() : ov
  // A pin skipped once its time had come stays for the planner (the day keeps its shape), but it's off the plan.
  const raw = edits.passed?.[edits.pin?.[item.id]?.date ?? '']?.includes(item.id) ? undefined : edits.pin?.[item.id]
  const today = currentDay(now)?.day.date ?? ''
  const [picked, setDate] = useState(raw?.date)
  const [slot, setSlot] = useState<Slot>(raw?.slot ?? (item.tags[0] === 'food' ? (item.tags.includes('breakfast') ? 'breakfast' : item.tags.includes('snack') ? 'snack'
    : item.best_time === 'evening' || item.best_time === 'night' ? 'dinner' : 'lunch')
    : item.best_time && item.best_time !== 'any' ? item.best_time : 'afternoon'))
  const { pin, date } = startOn(days, raw, picked, today)
  // Your own plans move with Edit instead.
  // Stops locked to their day (data/picks.ts: the Oahu road trip, the Atami day) can't be planned elsewhere.
  if (item.advice || item.custom || item.flight || item.stay || item.ride || PICKS.some((p) => p.id === item.id) || !date) return null
  // Only slots that exist that day: nothing after leaving for the airport or before landing.
  const slots = onTrip(trip, () => slotsOn(date))
  const chosen = slots.includes(slot) ? slot : slots[0]

  // A friend "removing" a group pin from their own plan skips it there.
  const stop = pin && plans.get(pin.date)?.entries.find((e) => e.key === item.id)
  const remove = () => withUndo('Removed from the plan', () => (canEdit || getOverrides().pin?.[item.id] ? unpinItem(item.id)
    : skipItem(pin!.date, item.id, !!stop && begun(pin!.date, stop.start, now))))
  const add = () => {
    setBusy(true)
    addToGroup({ itemId: item.id, date, slot: chosen })
      .then((id) => toast(`Added to the group plan for ${dayLabel(date)}`, { label: 'Undo', run: () => removeFromGroup(id).catch(fail) }))
      .catch(fail).finally(() => setBusy(false))
  }
  const takeBack = () => { setBusy(true); removeFromGroup(item.id).then(() => toast('Taken back')).catch(fail).finally(() => setBusy(false)) }
  const when = pin && `${fmtDate(pin.date, 'long')}, ${SLOT_LABEL[pin.slot]?.toLowerCase() ?? pin.slot}`

  return (
    <section class="plan-pick" aria-labelledby={`pp-${item.id}`}>
      <h3 class="eyebrow" id={`pp-${item.id}`}>{!canEdit && !choose ? 'Add to the group plan' : 'Plan for'}</h3>
      {choose && (
        <div class="seg" role="group" aria-label="Which plan">
          {([['mine', 'Your plan'], ['group', 'Group plan']] as const).map(([k, label]) => (
            <button class={to === k ? 'on' : ''} aria-pressed={to === k} onClick={() => setTo(k)}>{label}</button>
          ))}
        </div>
      )}
      {pin && group ? (
        <p class="pp-now">
          <Icon name="users" size={16} />
          <span>In the group plan for {when}{pin.by && pin.by !== user ? `, added by ${nameOf(pin.by)}` : ''}.</span>
          {pin.by === user && <button class="btn sm ghost" onClick={takeBack} disabled={busy}>Take back</button>}
        </p>
      ) : pin && (
        <p class="pp-now">
          <Icon name="calendar" size={16} />
          <span>Planned for {when}.</span>
          <button class="btn sm ghost" onClick={remove}>Remove</button>
        </p>
      )}
      {!(pin && group) && (
        <div class="pp-row">
          <select class="input" value={date} onChange={(e) => setDate(e.currentTarget.value)} aria-label="Day">
            {days.map((d) => <option value={d.date}>{fmtDate(d.date)}</option>)}
          </select>
          <select class="input" value={chosen} onChange={(e) => setSlot(e.currentTarget.value as Slot)} aria-label="Time of day">
            {slots.map((s) => <option value={s}>{SLOT_LABEL[s]}</option>)}
          </select>
          {group ? (
            <button class="btn" onClick={add} disabled={busy || !chosen}>Add to the group plan</button>
          ) : (
            <button class="btn" disabled={!chosen || (pin?.date === date && pin.slot === chosen)}
              onClick={() => withUndo(`Planned for ${dayLabel(date)}, ${SLOT_LABEL[chosen].toLowerCase()}`, () => pinItem(item.id, date, chosen))}>
              {pin ? 'Move' : 'Plan it'}
            </button>
          )}
        </div>
      )}
    </section>
  )
}
