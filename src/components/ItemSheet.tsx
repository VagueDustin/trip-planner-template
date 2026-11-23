import { useEffect, useRef, useState } from 'preact/hooks'
import { useApp } from '../ctx'
import { CITY, CITY_LANG, HISTORY_LABEL } from '../data/trip'
import type { Item } from '../data/types'
import { requestAsk } from '../lib/askbus'
import { useBookings } from '../lib/bookings'
import { useRates } from '../lib/currency'
import { readCustom, removeCustom, restoreCustom } from '../lib/custom'
import { availableOn, hoursOn } from '../lib/hours'
import { ownerName } from '../lib/lens'
import { openState } from '../lib/opennow'
import { getOverrides, pinItem } from '../lib/overrides'
import { CLOSED_THEN, SLOT_LABEL, TAXI_HOME, WEIGHTS } from '../lib/plan'
import { dismissSuggestion, removeFromGroup, setGoing, suggest, useRsvp, useSuggestions } from '../lib/social'
import { tagColor, tagLabel } from '../lib/tags'
import { addDays, currentDay, fmtDate, fmtMin, instant, localParts, to12h, toMin, weekday } from '../lib/time'
import { AddPlanForm } from './AddPlan'
import { ExternalLinks, isWeb, mainNav } from './ExternalLinks'
import { Icon } from './Icon'
import { Badges, OWNER, parsePrice, planLabel, shortPrice, Tags, timeRange, usdApprox } from './ItemCard'
import { JournalEditor } from './JournalEditor'
import { PlanPicker } from './PlanPicker'
import { toast } from './Toast'
import '../styles/sheet.css'

const CONF: Record<Item['confidence'], string> = {
  verified: 'Details confirmed for the trip dates on an official source.',
  likely: 'Based on past years or a secondary source. Check the official page before going.',
  unverified: 'Not confirmed. Treat as a lead and check before going.',
}
const BOOKING = { required: 'Required', recommended: 'Recommended', 'walk-in': 'Walk in' }
const CASH = 'M2 6h20v12H2zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM6 12h.01M18 12h.01' // a banknote, for any currency

function dateLine(d: Item['dates'][number]) {
  const day = d.end_date ? `${fmtDate(d.date)} to ${fmtDate(d.end_date)}` : fmtDate(d.date, 'long')
  const time = d.start ? ` · ${timeRange(d)}` : ''
  return day + time + (d.note ? ` · ${to12h(d.note)}` : '')
}

export type Tone = 'ok' | 'no' | 'maybe' | 'info'
export interface Status { tone: Tone; text: string }
type DateEntry = Item['dates'][number]

const DAY_END = 28 * 60 // a trip day runs until 04:00 the next morning, as in currentDay

/** An entry's times on a date in minutes (the end may pass 24:00): its own, else the item's hours, else all day. */
function session(item: Item, e: DateEntry, date: string): { s: number | null; end: number } {
  if (e.start) {
    const s = toMin(e.start), end = e.end ? toMin(e.end) : s + 240 // as openState guesses
    return { s, end: end <= s ? end + 1440 : end } // 22:00-02:00
  }
  const h = hoursOn(item.hours, weekday(date))
  if (h && h !== 'closed' && h.open != null && h.close != null) return { s: h.open, end: h.close }
  return { s: null, end: e.end ? toMin(e.end) : DAY_END }
}

/** The current or next session of a dated item: the first open date, from `from` on, whose times haven't ended. */
function nextSession(item: Item, now: Date, from: string) {
  for (const e of item.dates) {
    for (let date = e.date < from ? from : e.date; date <= (e.end_date ?? e.date); date = addDays(date, 1)) {
      if (!availableOn(item, date)) continue
      const { s, end } = session(item, e, date)
      const at = (min: number) => instant(date, '00:00', item.city).getTime() + min * 60000
      if (at(end) > now.getTime()) return { e, date, s, end, started: s !== null && at(s) <= now.getTime() }
    }
  }
  return null
}

/**
 * The status under the title. Dated things say when they're on next; places say whether they're
 * open, by the place's own clock, but only while you're in that city (from Honolulu, "open now in
 * Tokyo" just misleads).
 */
export function itemStatus(item: Item, now: Date, here: boolean): Status | null {
  if (item.advice) return null
  const { date: today, minutes } = localParts(now, item.city)
  if (item.kind === 'event' || item.only_dates) {
    const day = minutes < 240 ? addDays(today, -1) : today // 01:00 is still last night
    const next = nextSession(item, now, addDays(day, -1)) // a bar open until 05:00 is still on at 04:30
    if (!next) return { tone: 'no', text: 'Ended' }
    const { e, date } = next
    const last = e.end_date ?? e.date
    const time = timeRange(e) && ` ${timeRange(e)}`
    if (date <= day) {
      if (here && next.started) return { tone: 'ok', text: e.start && !e.end ? 'On now' : `On now, until ${fmtMin(next.end)}` }
      return { tone: 'ok', text: 'Today' + time + (last > day ? `, until ${fmtDate(last)}` : '') }
    }
    // A run that is on again later: today's hours are over, or it's closed today.
    if (here && e.date <= day) return { tone: 'no', text: `Closed now, opens ${next.s === null ? '' : `${fmtMin(next.s)} `}${date === addDays(day, 1) ? 'tomorrow' : fmtDate(date)}` }
    return { tone: 'info', text: (date < last ? `${fmtDate(date)} to ${fmtDate(last)}` : fmtDate(date)) + time }
  }
  if (!here) return null
  const state = openState(item, now)
  // Every range that day: split hours ("11:00-15:00, 18:00-22:00") have two.
  const ranges = (date: string) => {
    const h = hoursOn(item.hours, weekday(date))
    return h && h !== 'closed' ? h.ranges.filter((r) => r.open != null && r.close != null) : []
  }
  const hrs = ranges(today), prev = ranges(addDays(today, -1))
  if (state === 'yes') {
    if (hrs[0]?.open === 0 && hrs[0].close >= 1440) return { tone: 'ok', text: 'Open 24 hours' }
    // 02:00 in a bar open 18:00-05:00 runs on last night's hours.
    const until = hrs.find((r) => minutes >= r.open && minutes < r.close)?.close ?? prev.find((r) => minutes + 1440 < r.close)?.close ?? null
    return { tone: 'ok', text: until === null ? 'Open now' : `Open now, until ${fmtMin(until)}` }
  }
  if (state === 'maybe') return { tone: 'maybe', text: 'Likely open, hours unclear' }
  // openState's "no" without readable hours is only a guess ("Most open until late night" at noon).
  if (!hrs.length && !prev.length && availableOn(item, today)) return { tone: 'maybe', text: 'Hours unclear' }
  const next = hrs.find((r) => minutes < r.open) // between lunch and dinner, the dinner opening
  return { tone: 'no', text: next ? `Closed, opens ${fmtMin(next.open)}` : 'Closed now' }
}

/** "Kenji and you are in" */
export function whoIsIn(names: string[], me: string): string {
  if (!names.length) return ''
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
  const list = [...names.filter((n) => n !== me).map(cap), ...(names.includes(me) ? ['you'] : [])]
  const text = list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}` : list[0]
  return `${cap(text)} ${list.length === 1 && list[0] !== 'you' ? 'is' : 'are'} in`
}

export function ItemSheet({ item, onClose, onShowOnMap }: { item: Item; onClose: () => void; onShowOnMap: (id: string) => void }) {
  const { visitedOn, starred, done, toggleStar, toggleDone, canEdit, planEditable, user, now, plans } = useApp()
  const ref = useRef<HTMLDivElement>(null)
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState('') // which server call is running
  const [marks] = useBookings()
  const rates = useRates()
  const names = useRsvp()[item.id] ?? []
  const me = user || 'me' // the dev server has no sign-in; lib/social.ts stores 'me'
  const going = names.includes(me)
  const mine = useSuggestions().find((s) => s.itemId === item.id && s.by === me)
  const been = visitedOn.get(item.id)
  const booked = !!marks[item.id]?.booked
  const hasPos = item.lat !== null && item.lon !== null

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null // give focus back on close
    ref.current?.focus()
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    addEventListener('keydown', key)
    document.body.classList.add('locked')
    return () => { removeEventListener('keydown', key); document.body.classList.remove('locked'); opener?.focus?.() }
  }, [])

  // Leave the sheet's history entry before acting elsewhere, so Back doesn't land on a dead entry (as app.tsx's showOnMap).
  const thenClose = (go: () => void) => {
    if (history.state?.sheet) { addEventListener('popstate', go, { once: true }); onClose() } else { onClose(); go() }
  }
  const ask = () => thenClose(() => requestAsk(`Tell me about [[${item.id}]]: is it worth it today, how do I get there, anything to know?`))
  const del = () => {
    const pin = getOverrides().pin?.[item.id]
    onClose()
    const gone = removeCustom(item.id)
    if (gone) toast(`Deleted "${gone.title}"`, { label: 'Undo', run: () => { restoreCustom(gone); if (pin) pinItem(gone.id, pin.date, pin.slot) } })
  }
  // I'm in and Suggest need the server; a failure shows its reason in a toast.
  const send = (key: string, call: Promise<unknown>, done?: string) => {
    setBusy(key)
    call.then(() => done && toast(done)).catch((e) => toast((e as Error).message)).finally(() => setBusy(''))
  }
  // Your own plans (the owner's: the group's) change on your plan; a friend's addition to the group plan can be taken back.
  const editable = !!item.custom && planEditable && readCustom().some((i) => i.id === item.id)
  const takeBack = !canEdit && !!item.custom && item.by === me
  const toggleGoing = () => send('going', setGoing(item.id, user, !going))
  const toggleSuggest = () => send('suggest', mine ? dismissSuggestion(mine.id) : suggest(item.title, user, item.id),
    mine ? 'Suggestion withdrawn' : `Suggested to ${OWNER}`)

  const here = currentDay(now)?.city === item.city
  const status = itemStatus(item, now, here)
  const price = parsePrice(item.price)
  const usd = usdApprox(price, rates)
  const short = shortPrice(item.price)
  // The next day the planner (or your pin) has it, so friends can see when it's happening.
  const tripToday = currentDay(now)?.day.date ?? ''
  const planned = item.custom ? undefined : [...plans.values()].map((p) => ({ date: p.day.date, e: p.entries.find((x) => x.item?.id === item.id) }))
    .find((p) => p.e && p.date >= tripToday)
  // Why the planner put it there: the interests it matches, then that day's own reasons (event today, starred, rain).
  const fits = item.tags.filter((t) => (WEIGHTS[t] ?? 0) >= 2).map(tagLabel)
  // Reasons only: who pinned it and the warnings (closed then, taxi home) show on the timeline card.
  const reasons = planned?.e!.why.filter((w) => w !== 'Pinned by you' && !w.startsWith('Added by ') && w !== CLOSED_THEN && w !== TAXI_HOME) ?? []
  const why = planned && [...(fits.length ? [`Matches what you're into: ${fits.join(', ')}`] : []), ...reasons]
  const nav = mainNav(item)
  const book = isWeb(item.booking_url) && !booked ? item.booking_url : null
  const sources = (item.sources ?? []).filter(isWeb)
  const local = item.title_local && item.title_local !== item.title ? item.title_local : null

  return (
    <div class="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div class="sheet flush item-sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title" tabIndex={-1} ref={ref}
        style={{ '--c': tagColor(item.tags[0]) }}>
        <header class="is-band">
          <div class="sheet-grip" aria-hidden="true" />
          <div class="is-top">
            <div class="is-titles">
              <p class="eyebrow is-kicker">{item.custom ? planLabel(item, user || ownerName()) : item.advice ? 'Good to know' : tagLabel(item.tags[0] ?? '')} · {CITY[item.city].name}</p>
              <h2 id="sheet-title">{item.title}</h2>
              {local && <p class="is-local" lang={CITY_LANG[item.city]}>{local}</p>}
              {item.area && <p class="is-area"><Icon name="pin" size={14} />{item.area}</p>}
            </div>
            <button class="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" /></button>
          </div>
          {(status || short || planned) && (
            <ul class="is-facts" aria-label="At a glance">
              {status && <li class={`is-status st-${status.tone}`}>{status.text}</li>}
              {short && <li><Icon path={CASH} size={15} />{short}{usd && price?.text === short && <span class="is-usd">{usd}</span>}</li>}
              {planned && <li><Icon name="calendar" size={15} />Planned {planned.date === tripToday ? 'today' : fmtDate(planned.date)} {fmtMin(planned.e!.start)}</li>}
            </ul>
          )}
        </header>

        <div class="sheet-pad">
          <div class="is-tags"><Tags tags={item.tags} max={6} /><Badges item={item} /></div>
          <p class="summary">{to12h(item.summary)}</p>
          {item.do && <div class="is-do"><h3 class="eyebrow">What you'll do</h3><p>{to12h(item.do)}</p></div>}
          {why && why.length > 0 && (
            <div class="is-why">
              <h3 class="eyebrow">Why it's on {planned!.date === tripToday ? "today's" : `${fmtDate(planned!.date)}'s`} plan{planned!.e!.slot ? ` (${SLOT_LABEL[planned!.e!.slot].toLowerCase()})` : ''}</h3>
              <ul>{why.map((w) => <li>{w}</li>)}</ul>
            </div>
          )}
          {names.length > 0 && <p class="is-who"><Icon name="users" size={16} />{whoIsIn(names, me)}</p>}

          {(nav || book) && (
            <div class="is-main">
              {nav && <a class="btn primary" href={nav.href} target="_blank" rel="noopener"><Icon name="route" size={18} />{nav.label}</a>}
              {book && <a class="btn" href={book} target="_blank" rel="noopener"><Icon name="ticket" size={18} />Book</a>}
            </div>
          )}
          {editable && (
            <div class="is-main">
              <button class="btn" onClick={() => setEditing(true)}><Icon name="edit" size={18} />Edit</button>
              <button class="btn danger" onClick={del}><Icon name="trash" size={18} />Delete</button>
            </div>
          )}
          {takeBack && (
            <div class="is-main">
              <button class="btn danger" disabled={busy === 'take'} onClick={() => send('take', removeFromGroup(item.id).then(onClose), 'Taken back from the group plan')}>
                <Icon name="undo" size={18} />Take back
              </button>
            </div>
          )}
          <div class="is-asks">
            <button class="btn is-ask" onClick={ask}><Icon name="sparkle" size={18} />Ask about this</button>
            {!canEdit && !item.custom && !item.advice && (
              <button class={mine ? 'btn is-ask on' : 'btn is-ask'} onClick={toggleSuggest} aria-pressed={!!mine} disabled={busy === 'suggest'}>
                <Icon name={mine ? 'check' : 'send'} size={18} /><span>{mine ? 'Suggested' : 'Suggest'}<span class="is-to"> to {OWNER}</span></span>
              </button>
            )}
          </div>
          <ExternalLinks item={item} booked={booked} />

          <dl class="facts">
            {item.dates.length > 0 && <><dt>When</dt><dd>{item.dates.map((d) => <div>{dateLine(d)}</div>)}</dd></>}
            {item.hours && <><dt>Hours</dt><dd>{to12h(item.hours)}</dd></>}
            {item.price && <><dt>Price</dt><dd>{to12h(item.price)}{usd && <div class="is-usd">{price!.text} is {usd.replace('≈ ', 'about ')}</div>}</dd></>}
            {item.duration_min && !item.custom && <><dt>Time</dt><dd>About {item.duration_min >= 90 ? `${Math.round(item.duration_min / 30) / 2} h` : `${item.duration_min} min`}</dd></>}
            {item.booking && <><dt>Booking</dt><dd>{BOOKING[item.booking]}{booked && <span class="is-booked"><Icon name="check" size={14} />Booked</span>}</dd></>}
            {item.best_time && item.best_time !== 'any' && <><dt>Best</dt><dd class="cap">{item.best_time}</dd></>}
            {been && <><dt>{HISTORY_LABEL || 'Before'}</dt><dd>You took photos here on {been.map((d) => fmtDate(d)).join(', ')}</dd></>}
          </dl>

          {item.tips && <div class="tips"><h3 class="eyebrow">Tips</h3><p>{to12h(item.tips)}</p></div>}
          {(planEditable || !canEdit) && <PlanPicker key={item.id} item={item} />}

          {!item.custom && <p class={`conf conf-${item.confidence}`}>{CONF[item.confidence]}{item.checked ? ` Checked ${item.checked}.` : ''}</p>}
          {sources.length > 0 && (
            <details class="sources"><summary>Sources ({sources.length})</summary>
              <ul>{sources.map((s) => <li><a href={s} target="_blank" rel="noopener">{s.replace(/^https?:\/\/(www\.)?/, '').slice(0, 60)}</a></li>)}</ul>
            </details>
          )}
          {canEdit && <JournalEditor item={item} />}
        </div>

        <div class="sheet-bar is-foot">
          {!item.advice && (
            <button class={going ? 'btn on' : 'btn'} onClick={toggleGoing} aria-pressed={going} disabled={busy === 'going'}>
              <Icon name="users" size={20} />I'm in
            </button>
          )}
          {canEdit && <>
            <button class={starred.has(item.id) ? 'btn on' : 'btn'} onClick={() => toggleStar(item.id)} aria-pressed={starred.has(item.id)}>
              <Icon name="star" size={20} />{starred.has(item.id) ? 'Starred' : 'Star'}
            </button>
            <button class={done.has(item.id) ? 'btn on' : 'btn'} onClick={() => toggleDone(item.id)} aria-pressed={done.has(item.id)}>
              <Icon name="check" size={20} />Done
            </button>
          </>}
          <button class="btn" onClick={() => onShowOnMap(item.id)} disabled={!hasPos}><Icon name="map" size={20} />On map</button>
        </div>
      </div>
      {editing && <AddPlanForm edit={item} onClose={() => setEditing(false)} />}
    </div>
  )
}
