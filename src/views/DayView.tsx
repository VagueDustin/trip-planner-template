import { useEffect, useRef, useState } from 'preact/hooks'
import { useApp } from '../ctx'
import { AIRPORT_CITY, AIRPORT_TZ, CITY, CITY_LANG, COUNTRY, DAYS, FLIGHTS, dayIndex, displayName, isPlaceholder, stayLastNight, stayOn, TO_AIRPORT_MIN, TRIP, type Car, type Flight, type Stay, HOME_TZ, HOME_NAME } from '../data/trip'
import type { City, Item } from '../data/types'
import { ActivityList } from '../components/ActivityList'
import { AddPlanButton, inputOf } from '../components/AddPlan'
import { DayMap } from '../components/DayMap'
import { DayStrip } from '../components/DayStrip'
import { Badges, ItemCard, OWNER, Tags } from '../components/ItemCard'
import { Icon } from '../components/Icon'
import { LensBar, LensLine } from '../components/LensBar'
import { TaxiCard } from '../components/ShowCard'
import { SuggestionsPanel } from '../components/Suggestions'
import { SwapSheet } from '../components/SwapSheet'
import { toast } from '../components/Toast'
import { WxChip } from '../components/WxChip'
import { requestAsk } from '../lib/askbus'
import { useBases, type Base } from '../lib/base'
import { useBookings } from '../lib/bookings'
import { removeCustom, restoreCustom } from '../lib/custom'
import { directionsUrl, distanceM, mapsUrl, naverUrl } from '../lib/geo'
import { coversDate } from '../lib/hours'
import { layerOf, ownerName, tripOf } from '../lib/lens'
import { editedOn, getOverrides, groupOverrides, pinItem, resetDay, setPace, skipItem, undoable, useMyOverrides, useOverrides } from '../lib/overrides'
import { CLOSED_THEN, dayTravel, paceOn, SLOT_LABEL, TAXI_HOME, travelMin, type Entry, type Leg, type Overrides, type Pace, type Slot, endOf } from '../lib/plan'
import { addToGroup, removeFromGroup, useRsvp, useSuggestions } from '../lib/social'
import { CHIP_TAGS, tagColor, tagLabel } from '../lib/tags'
import { CHECK_IN, checkInOpens, checkInWhen } from '../data/checkin'
import { PICKS } from '../data/picks'
import { fmtFare } from '../lib/fares'
import { begun, clockAt, currentDay, fmtDate, fmtMin, localParts, to12h } from '../lib/time'
import { kitHas } from './KitView'
import '../styles/today.css'

const PACES: [Pace, string][] = [['chill', 'Chill'], ['normal', 'Normal'], ['packed', 'Packed']]
// Lucide "footprints", for walking legs.
const WALK_ICON = 'M4 16v-2.38C4 11.5 2.97 10.5 3 8c.03-2.72 1.49-6 4.5-6C9.37 2 10 3.8 10 5.5c0 3.11-2 5.66-2 8.68V16a2 2 0 1 1-4 0ZM20 20v-2.38c0-2.12 1.03-3.12 1-5.62-.03-2.72-1.49-6-4.5-6C14.63 6 14 7.8 14 9.5c0 3.11 2 5.66 2 8.68V20a2 2 0 1 0 4 0ZM16 17h4M4 13h4'

// Rough guesses, so trains and the car to the nearest 5 minutes; walks as they are.
const fmtLegMin = (min: number) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`)
const round5 = (min: number) => Math.max(5, Math.round(min / 5) * 5)

/** "Walk 6 min", "Train ~25 min · ≈ ¥210 · 6.2 km", "Drive ~20 min", "Taxi ~25 min" (after the last trains). */
export function legText(l: Leg) {
  if (l.mode === 'walk') return `Walk ${Math.max(1, l.min)} min`
  const how = `${l.mode === 'car' ? 'Drive' : l.mode === 'taxi' ? 'Taxi' : 'Train'} ~${fmtLegMin(round5(l.min))}`
  return [how, l.fare && `≈ ${fmtFare(l.fare)}`, l.km !== undefined && `${l.km.toFixed(1)} km`].filter(Boolean).join(' · ')
}

/** The line between two stops: how you get to the one below. Nothing for a stop in the same spot. */
function LegRow({ l, state }: { l: Leg; state: string }) {
  if (l.km !== undefined && l.km < 0.08) return null
  return (
    <li class={`tl-leg ${state} leg-${l.mode}`}>
      <span />
      <span class="tl-mark" aria-hidden="true" />
      <span class="leg-line">{l.mode === 'walk' ? <Icon path={WALK_ICON} size={14} /> : l.mode === 'taxi' ? <Icon path={TAXI_ICON} size={14} /> : <Icon name={l.mode === 'car' ? 'route' : 'train'} size={14} />}{legText(l)}</span>
    </li>
  )
}
// Lucide "car" outline, for the Taxi home chip and tool.
const TAXI_ICON = 'M19 17h2v-4l-2.5-5.5A2 2 0 0 0 16.7 6H7.3a2 2 0 0 0-1.8 1.5L3 13v4h2M7 17a2 2 0 1 0 4 0 2 2 0 0 0-4 0ZM15 17a2 2 0 1 0 4 0 2 2 0 0 0-4 0ZM3 13h18'

export const until = (mins: number) => {
  if (mins < 1) return 'now'
  const t = Math.round(mins), h = Math.floor(t / 60), m = t % 60 // round first, or 119.6 reads "1h 60m"
  return h ? `in ${h}h${m ? ` ${m}m` : ''}` : `in ${m}m`
}

// Two panes need about 350 px of timeline beside a 300 px map: any laptop, or a big one with the assistant docked.
const ROOMY = '(min-width: 1360px)'
function useMedia(q: string) {
  const [on, setOn] = useState(() => matchMedia(q).matches)
  useEffect(() => {
    const mq = matchMedia(q), up = () => setOn(mq.matches)
    mq.addEventListener('change', up)
    return () => mq.removeEventListener('change', up)
  }, [q])
  return on
}

/** A free lounge before a flight (data/lounges.ts): on the timeline, but not a stop you route between in town. */
export const isLounge = (e: Entry) => !!e.item?.flight

/**
 * On a live day: what's on now, the next stop, and the stop before the next one (where you set off
 * from). A lounge is never where you set off from: it can be at the airport you flew out of (SEA, Narita).
 */
export function nowNext(entries: Entry[], nowMin: number) {
  const items = entries.filter((e) => e.kind === 'item' && !e.why.includes(CLOSED_THEN))
  const next = items.find((e) => e.start > nowMin)
  return {
    now: items.find((e) => e.start <= nowMin && e.end > nowMin),
    next,
    prev: next ? items.filter((e) => e.start < next.start && !isLounge(e)).pop() : undefined,
  }
}

type Spot = Pick<Item, 'lat' | 'lon'>

/** When to set off for `to`: its start minus the trip from `from` (the stop before, or where you're staying). */
export const leaveBy = (to: Entry, from?: Spot) => to.start - travelMin(from as Item | undefined, to.item)

/** One-tap directions: Naver in Seoul (Google has no walking directions in Korea), else Google transit, else a search. */
export function directionsFor(it: Item) {
  if (CITY[it.city].maps === 'naver') return { href: naverUrl(it), label: 'Naver directions' }
  if (it.lat !== null && it.lon !== null) return { href: directionsUrl(it.lat, it.lon, it.city), label: 'Directions' }
  return { href: mapsUrl(it, CITY[it.city].name), label: 'Google Maps' }
}

// The same lead time that ends the day's free window (data/trip.ts).
export const leaveForAirport = (f: Flight) => Date.parse(f.depart) - (TO_AIRPORT_MIN[f.from] ?? 180) * 60000

const departsOn = (f: Flight, date: string) => {
  const city = AIRPORT_CITY[f.from]
  return !!city && localParts(new Date(f.depart), city).date === date
}
// A placeholder's times are made up (Sam's flight to Haneda): no banner, airport row or city change for it.
const realFlights = () => FLIGHTS.filter((f) => !isPlaceholder(f))

/** Flights for a day's banner: leaving from the day's airport and not gone yet, plus (on today) one in the air. */
export function dayFlights(date: string, nowMs: number, today: boolean) {
  return realFlights().filter((f) => {
    const dep = Date.parse(f.depart)
    return (departsOn(f, date) && nowMs < dep) || (today && nowMs >= dep && nowMs < Date.parse(f.arrive))
  })
}

/** Where you are on a trip day: the day's city, or the other country a flight that day is leaving from or has gone to. */
export function cityNow(date: string, dayCity: City, nowMs: number): City {
  const today = realFlights().filter((f) => departsOn(f, date))
  const ahead = today.find((f) => nowMs < Date.parse(f.depart))
  const there = ahead ? AIRPORT_CITY[ahead.from] : today.length ? AIRPORT_CITY[today.at(-1)!.to] : undefined
  return there && COUNTRY[there] !== COUNTRY[dayCity] ? there : dayCity
}

/** "Leave for the airport" rows for the timeline, in the departure city's minutes. */
export function airportRows(date: string): Entry[] {
  return realFlights().filter((f) => departsOn(f, date)).flatMap((f) => {
    const at = localParts(new Date(leaveForAirport(f)), AIRPORT_CITY[f.from])
    return at.date === date ? [{ key: 'leave-' + f.id, kind: 'note' as const, start: at.minutes, end: at.minutes, label: 'Leave for the airport', why: [] }] : []
  })
}

/** "Check in for XX202" rows on the day online check-in opens, in the departure city's minutes. */
export function checkInRows(date: string): Entry[] {
  return realFlights().flatMap((f) => {
    const opens = checkInOpens(f), city = AIRPORT_CITY[f.from]
    const at = opens !== null && city && localParts(new Date(opens), city)
    return at && at.date === date ? [{ key: 'checkin-' + f.id, kind: 'note' as const, start: at.minutes, end: at.minutes,
      label: `Check in for ${f.code}: ${CHECK_IN[f.id].where}`, url: CHECK_IN[f.id].url, why: [] }] : []
  })
}

const LAST_TRAIN_WARN = 70 // minutes ahead: from 22:30 for Tokyo's 23:40

/** Countdown to the last trains from 70 minutes before, on nights that have a last-train marker; null otherwise. */
export function lastTrainNote(entries: Entry[], nowMin: number): string | null {
  const lt = entries.find((e) => e.key === 'last-train')
  if (!lt || nowMin < lt.start - LAST_TRAIN_WARN || nowMin >= lt.start + 50) return null
  return nowMin < lt.start ? `Last trains ${until(lt.start - nowMin)}` : 'Last trains leaving now'
}

/** Where a wet day's indoor backups are measured from: the next stop or the one on now, else the day's first; never a lounge, which can be at the airport you flew out of. */
export const nearStop = (picks: Entry[], next?: Entry, now?: Entry) => [next, now, ...picks].find((e) => e && !isLounge(e))

/** Up to three indoor ideas for a wet day, nearest to `near` first when it has a position. */
export function rainBackups(more: Item[], near?: Spot, n = 3): { item: Item; m: number | null }[] {
  const at = (it: Item) => (near?.lat == null || near.lon == null || it.lat === null || it.lon === null ? null : distanceM(near.lat, near.lon, it.lat, it.lon))
  return more.filter((it) => it.tags.includes('rainy-day')).map((item) => ({ item, m: at(item) }))
    .sort((a, b) => (a.m ?? Infinity) - (b.m ?? Infinity)).slice(0, n)
}

const fmtDist = (m: number) => (m < 950 ? `${Math.round(m / 50) * 50} m` : `${(m / 1000).toFixed(1)} km`)
const hhmm = (ms: number, airport: string) => clockAt(ms, AIRPORT_TZ[airport])
const homeClock = (now: Date) =>
  `${now.toLocaleDateString('en-US', { timeZone: HOME_TZ, weekday: 'short' })} ${clockAt(now, HOME_TZ)}`

type Pin = NonNullable<Overrides['pin']>[string]
/**
 * What a pinned stop's card says about who put it there: "Pinned by you", "Alex pinned this" or
 * "Added by Jordan". `own` is the pin from the own edits of the person whose plan is on screen
 * (`lens`), `group` the group plan's (the owner's pins have no `by`, friends' additions do).
 */
export function pinNote(own: Pin | undefined, group: Pin | undefined, who: { lens: string; me: string; owner: string }): string {
  const added = !own && !!group?.by
  const name = own ? who.lens : group?.by ?? who.owner
  if (name === who.me) return added ? 'Added by you' : 'Pinned by you'
  const n = name === who.owner ? OWNER : displayName(name)
  return added ? `Added by ${n}` : `${n} pinned this`
}

const fail = (e: unknown) => toast((e as Error).message)

/** Make the change and offer Undo in a toast. */
function withUndo(text: string, change: () => void) {
  toast(text, { label: 'Undo', run: undoable(change) })
}

interface PinActs { note: string; takeBack: boolean; share?: Slot } // share: the slot to add it to the group plan in

function Row({ e, n, state, date, going, pin, onSwap }: { e: Entry; n?: number; state: 'past' | 'now' | 'later'; date: string; going: string[]; pin?: PinActs; onSwap?: () => void }) {
  const { openItem, planEditable, now } = useApp()
  const [marks] = useBookings()
  const time = (
    <span class="tl-time"><span class="num">{e.fixed || e.kind !== 'item' ? '' : '~'}{e.clock?.start ?? fmtMin(e.start)}</span>
      {e.slot && <small>{SLOT_LABEL[e.slot]}</small>}</span>
  )
  if (e.kind !== 'item') {
    const icon = e.kind === 'flight' || e.key.startsWith('leave-') ? 'plane' : e.kind === 'sun' ? (e.key === 'sunset' ? 'moon' : e.key.startsWith('golden') ? 'camera' : 'sun')
      : e.key === 'home-leave' ? 'route' : e.key === 'home-back' ? 'bed' : e.key.startsWith('checkin-') ? 'ticket' : 'train'
    const chip = e.kind === 'note' ? (e.key.startsWith('home-') ? 'tchip' : 'tchip warn') : 'tl-plain'
    const body = <>{e.kind === 'note' && <Icon name={icon} size={15} />}{e.label}{e.leg?.fare && ` · ≈ ${fmtFare(e.leg.fare)}`}</>
    return (
      <li class={`tl-row tl-${e.kind} ${state}`}>
        {time}
        <span class="tl-mark" aria-hidden="true">{e.kind !== 'note' && <Icon name={icon} size={13} />}</span>
        {e.url ? <a class={chip} href={e.url} target="_blank" rel="noopener">{body}<Icon name="external" size={13} /></a> : <span class={chip}>{body}</span>}
      </li>
    )
  }
  const it = e.item!
  // The planner says "Pinned by you" for every pin; the card says whose it is.
  const why = [...(pin ? [pin.note] : []), ...e.why.filter((w) => w !== 'Pinned by you' && !w.startsWith('Added by '))]
  const take = () => removeFromGroup(it.id).then(() => toast(`Took back ${it.title}`)).catch(fail)
  // A plan of your own moves to the group plan (a copy would show twice on yours); an idea is added there.
  const share = () => addToGroup(it.custom ? { plan: inputOf(it, pin!.share) } : { itemId: it.id, date, slot: pin!.share! })
    .then((id) => {
      const was = getOverrides().pin?.[it.id]
      const gone = it.custom ? removeCustom(it.id) : undefined
      const undo = () => removeFromGroup(id).then(() => { if (gone) { restoreCustom(gone); if (was) pinItem(gone.id, was.date, was.slot) } }).catch(fail)
      toast(`Added ${it.title} to the group plan`, { label: 'Undo', run: undo })
    }).catch(fail)
  const sub = [it.area, it.price && to12h(it.price), e.fixed && e.end > e.start ? `until ${e.clock?.end ?? fmtMin(e.end)}` : null].filter(Boolean).join(' · ')
  // Your booking note from Kit (the owner's only: viewers get `booked` without it), what you show at the door.
  const booking = marks[it.id]?.booked ? marks[it.id]?.note : undefined
  return (
    <>
    {e.leg && <LegRow l={e.leg} state={state === 'later' ? 'later' : 'past'} />}
    <li class={`tl-row ${state}`} style={{ '--c': tagColor(it.tags[0]) }}>
      {time}
      <span class="tl-mark tl-num num" aria-hidden="true">{n ?? <Icon name="plane" size={14} />}</span>
      <div class="tl-card">
        <button class="tl-open" onClick={() => openItem(it.id)}>
          <span class="card-title">{it.title}{state === 'now' && <span class="live-pill">Now</span>}</span>
          {sub && <span class="card-sub">{sub}</span>}
          {it.do && <span class="card-do">{to12h(it.do)}</span>}
          {booking && <span class="card-booked"><Icon name="ticket" size={14} />{booking}</span>}
          <span class="card-meta">
            <Tags tags={it.tags} /><Badges item={it} />
            {going.length > 0 && <span class="badge going" title="Who's in"><Icon name="users" size={12} />In: {going.join(', ')}</span>}
          </span>
        </button>
        {(why.length > 0 || planEditable || pin?.takeBack) && (
          <div class={pin?.takeBack || pin?.share ? 'tl-foot long' : 'tl-foot'}>
            <span class="tl-why">{why.map((w) => (w === TAXI_HOME ? <span class="tchip warn"><Icon path={TAXI_ICON} size={14} />{w}</span> : w === CLOSED_THEN ? <span class="tchip warn"><Icon name="alert" size={14} />{w}</span> : <span>{w}</span>))}</span>
            {pin?.takeBack && (
              <button class="tl-act" onClick={take} aria-label={`Take back ${it.title} from the group plan`}><Icon name="undo" size={15} />Take back</button>
            )}
            {pin?.share && (
              <button class="tl-act" onClick={share} aria-label={`Suggest ${it.title} to the group: add it to the group plan`}><Icon name="send" size={15} />Suggest to the group</button>
            )}
            {onSwap && (
              <button class="tl-act" onClick={onSwap} aria-label={`Swap ${it.title} for something else around then`}>
                <Icon name="refresh" size={15} />Swap
              </button>
            )}
            {planEditable && (
              <button class="tl-act" onClick={() => withUndo(`Skipped ${it.title}`, () => skipItem(date, it.id, begun(date, e.start, now)))} aria-label={`Skip ${it.title} today`}>
                <Icon name="x" size={15} />Skip
              </button>
            )}
          </div>
        )}
      </div>
    </li>
    </>
  )
}

/** The day you check in somewhere: the address for a taxi, the phone and, for those it's shared with, the confirmation. */
function StayBanner({ s }: { s: Stay }) {
  return (
    <section class="flightbar" aria-label={`Check in at ${s.name ?? s.label}`}>
      <span class="fb-icon"><Icon name="bed" size={22} /></span>
      <div class="fb-body">
        <div class="eyebrow">Check in today · {s.label}</div>
        <strong>{s.name ?? s.label}</strong>
        <div class="fb-facts">
          {s.address_local && <span lang={CITY_LANG[s.city]}>{s.address_local}</span>}
          {s.phone && <span>{s.phone}</span>}
          {s.confirmation && <span>Confirmation {s.confirmation}</span>}
        </div>
      </div>
    </section>
  )
}

/** The day you pick up or return a rental car: when, where, the phone and, for the owner, the confirmation. */
function CarBanner({ c, date }: { c: Car; date: string }) {
  const picking = localParts(new Date(c.pickup), c.city).date === date
  const at = clockAt(picking ? c.pickup : c.dropoff, AIRPORT_TZ[c.airport])
  return (
    <section class="flightbar" aria-label={`${picking ? 'Pick up' : 'Return'} the ${c.company} car`}>
      <span class="fb-icon"><Icon name="route" size={22} /></span>
      <div class="fb-body">
        <div class="eyebrow">{picking ? `Pick up from ${at}` : `Return by ${at}`} · {c.company}</div>
        <strong>{c.car}</strong>
        <div class="fb-facts">
          <span>{c.place}, {c.address}</span>
          {c.phone && <span>{c.phone}</span>}
          {c.confirmation && <span>Confirmation {c.confirmation}</span>}
        </div>
      </div>
    </section>
  )
}

/** When and where to check in for a flight, linking to the airline; nothing for a flight we know nothing about. */
export function CheckInLine({ f }: { f: Flight }) {
  const c = CHECK_IN[f.id], when = checkInWhen(f)
  return c && when ? (
    <a class="checkin-line" href={c.url} target="_blank" rel="noopener"><Icon name="ticket" size={14} />{when}: {c.where}<Icon name="external" size={12} /></a>
  ) : null
}

function FlightBanner({ f, nowMs, live }: { f: Flight; nowMs: number; live: boolean }) {
  const dep = Date.parse(f.depart), arr = Date.parse(f.arrive), leave = leaveForAirport(f)
  const flying = nowMs >= dep
  const mins = (ms: number) => (ms - nowMs) / 60000
  const status = flying ? `In the air, lands ${until(mins(arr))}`
    : !live ? `Leave for the airport by ${hhmm(leave, f.from)}`
    : nowMs < leave ? `Leave for the airport by ${hhmm(leave, f.from)}, ${until(mins(leave))}`
    : `Leave now: departs ${until(mins(dep))}`
  const late = live && !flying && nowMs >= leave - 30 * 60000
  return (
    <section class={late ? 'flightbar late' : 'flightbar'} aria-label={`Flight ${f.code}`}>
      <span class="fb-icon"><Icon name="plane" size={22} /></span>
      <div class="fb-body">
        <div class="eyebrow">{flying ? 'In flight' : 'Flight today'} · {f.code}</div>
        <strong class="num">{f.from} {hhmm(dep, f.from)} → {f.to} {hhmm(arr, f.to)}</strong>
        <div class="fb-status">{status}</div>
        <div class="fb-facts">{[f.airline, f.note, f.confirmation && `Confirmation ${f.confirmation}`].filter(Boolean).map((t) => <span>{t}</span>)}</div>
        <CheckInLine f={f} />
      </div>
    </section>
  )
}

/** `base`: where the day's first stop is measured from (the stay you woke up in). */
function Hero({ entries, nowMin, base }: { entries: Entry[]; nowMin: number; base?: Base }) {
  const { openItem, planEditable } = useApp()
  const { now, next, prev } = nowNext(entries, nowMin)
  const target = next ?? now
  const train = lastTrainNote(entries, nowMin)
  const say = (s: string) => (planEditable ? s : `Planned ${s.toLowerCase()}`)
  // Getting to a lounge is the airport trip, which the flight banner times.
  const leave = next && !isLounge(next) ? leaveBy(next, prev?.item ? endOf(prev.item) : base) : undefined
  const dir = target && directionsFor(target.item!)
  return (
    <section class="nextup cut" aria-label="Now and next">
      {train && <div class="tchip warn"><Icon name="train" size={15} />{train}</div>}
      {now && next && (
        <button class="nextup-now" onClick={() => openItem(now.item!.id)}>
          <span class="eyebrow">{say('Now')}</span><span class="nn-title">{now.label}</span><span class="nn-until num">until {fmtMin(now.end)}</span>
        </button>
      )}
      {target && dir ? (
        <>
          <div class="nextup-top">
            <span class="eyebrow">{target === next ? say('Next') : say('Now')}</span>
            <span class="nextup-count num">{target === next ? until(target.start - nowMin) : `until ${fmtMin(target.end)}`}</span>
          </div>
          <h2 class="nextup-title">{target.label}</h2>
          <p class="nextup-sub">
            <span class="num">{target.fixed ? '' : '~'}{fmtMin(target.start)}</span>
            {target.item!.area && <span>{target.item!.area}</span>}
            {leave !== undefined && (leave <= nowMin ? <span class="leave late">Leave now</span> : <span class="leave">Leave by <b class="num">{fmtMin(leave)}</b></span>)}
          </p>
          <div class="nextup-actions">
            <a class="btn primary" href={dir.href} target="_blank" rel="noopener"><Icon name="route" size={18} />{dir.label}</a>
            <button class="btn" onClick={() => openItem(target.item!.id)}><Icon name="info" size={18} />Details</button>
          </div>
        </>
      ) : (
        <>
          <div class="nextup-top"><span class="eyebrow">Rest of the day</span></div>
          <h2 class="nextup-title">Nothing else planned</h2>
          <p class="nextup-sub">See what's open around you, or let the trip pick something.</p>
          <div class="nextup-actions">
            <a class="btn primary" href="#/nearby"><Icon name="locate" size={18} />Near me now</a>
            <a class="btn" href="#/nearby?surprise=1"><Icon name="dice" size={18} />Surprise me</a>
          </div>
        </>
      )}
    </section>
  )
}

const TOOLS = [
  { href: '#/nearby', icon: 'locate', label: 'Near me' },
  { href: '#/nearby?surprise=1', icon: 'dice', label: 'Surprise' },
  { href: '#/kit?section=phrases', icon: 'translate', label: 'Phrases' },
  { href: '#/kit?section=money', icon: 'yen', label: 'Convert' },
  { href: '#/kit?section=emergency', icon: 'shield', label: 'Emergency', cls: 'sos' },
  { href: '#/explore?mode=events', icon: 'ticket', label: 'Events' },
]

function Tools({ city, base, ask }: { city: City; base?: Base; ask: string }) {
  const [taxi, setTaxi] = useState(false)
  const taxiOk = !!(base?.address_local || base?.name_local) // TaxiCard needs a local name or address
  return (
    <>
      {/* The box is a size container so the row can go to 8 across when its column is wide; TaxiCard stays
          outside it, because a container would also trap the card's position: fixed. */}
      <div class="tools-box">
        <nav class="tools" aria-label="Quick tools">
          {TOOLS.filter((t) => { const s = t.href.match(/section=(phrases|emergency)/)?.[1]; return !s || kitHas(city, s) }).map((t) => <a class={`tool ${t.cls ?? ''}`} href={t.href}><Icon name={t.icon} size={22} /><span>{t.label}</span></a>)}
          {taxiOk
            ? <button class="tool" onClick={() => setTaxi(true)}><Icon path={TAXI_ICON} size={22} /><span>Taxi home</span></button>
            : <a class="tool" href="#/nearby?base=edit" aria-label="Taxi home: add your stay's address first"><Icon path={TAXI_ICON} size={22} /><span>Taxi home</span></a>}
          <button class="tool ask" onClick={() => requestAsk(ask)}><Icon name="sparkle" size={22} /><span>Ask</span></button>
        </nav>
      </div>
      {taxi && <TaxiCard city={city} base={base} onClose={() => setTaxi(false)} />}
    </>
  )
}

export function DayView({ date, live = false }: { date: string; live?: boolean }) {
  const { plans, now, canEdit, planEditable, lens, user, wide, docked, weather } = useApp()
  const roomy = useMedia(ROOMY)
  const two = wide && (!docked || roomy)
  const ov = useOverrides()
  const myOv = useMyOverrides()
  const rsvp = useRsvp()
  const suggestions = useSuggestions()
  const [bases] = useBases()
  const [tag, setTag] = useState<string | null>(null)
  const [showAll, setShowAll] = useState(false)
  const [allEvents, setAllEvents] = useState(false)
  const [menu, setMenu] = useState(false)
  const [swapping, setSwapping] = useState<string | null>(null) // the key of the stop being swapped
  const nowRef = useRef<HTMLLIElement>(null)

  const cur = currentDay(now)
  const isToday = cur?.day.date === date
  const nowMin = isToday ? cur!.minutes : null

  // Jump to the now line on a day page; the live home stays at the top (hero first).
  useEffect(() => { if (!live && isToday) nowRef.current?.scrollIntoView({ block: 'center' }) }, [date])

  const plan = plans.get(date)
  const lensBar = <LensBar date={date} live={live} />
  if (!plan) return <>{lensBar}<div class="empty">That date isn't part of {lens.mine ? 'the' : 'this'} trip. <a href="#/days">See all days</a></div></>

  const { day, entries: planned, more, sun } = plan
  const idx = dayIndex(date)
  const city = CITY[day.city].name
  // Where this person sleeps that night: a stay from Your trip, else the city's saved base.
  const base = stayOn(TRIP.stays, date, day.city) ?? bases[day.city]
  const entries = [...planned, ...airportRows(date), ...checkInRows(date)].sort((a, b) => a.start - b.start)
  const picks = entries.filter((e) => e.kind === 'item')
  // Numbered like the Map tab's stops; lounges are left off the route and show a plane instead.
  const stops = picks.filter((e) => !isLounge(e)).map((e, i) => ({ n: i + 1, item: e.item! }))
  const num = new Map(stops.map((s) => [s.item.id, s.n]))

  const stateOf = (e: Entry): 'past' | 'now' | 'later' => {
    if (nowMin === null) return 'later'
    if (e.kind === 'sun' || e.kind === 'note') return e.start < nowMin ? 'past' : 'later'
    if (e.end <= nowMin) return 'past'
    return e.start <= nowMin ? 'now' : 'later'
  }
  const markerAt = nowMin === null ? -1 : entries.findIndex((e) => e.start > nowMin)

  const wx = weather.get(date)
  const wet = !!wx && wx.pop >= 60
  const { now: onNow, next } = nowMin === null ? { now: undefined, next: undefined } : nowNext(entries, nowMin)
  const nearItem = nearStop(picks, next, onNow)?.item
  const backups = wet ? rainBackups(more, nearItem?.lat != null ? nearItem : base) : []
  const flights = dayFlights(date, now.getTime(), isToday)
  const here = isToday ? cityNow(date, day.city, now.getTime()) : day.city
  const late = nowMin !== null && lastTrainNote(entries, nowMin) !== null
  const ask = !isToday ? `Help me plan ${fmtDate(date, 'long')} in ${city}. What would you change?`
    : late ? 'When is my last train back to where I am staying, and what is still open near me?'
    : wet ? 'It looks rainy. What indoor places near me are worth it in the next 3 hours?'
    : 'What should I do in the next 3 hours near me?'

  const events = more.filter((m) => coversDate(m, date))
  const ideas = more.filter((m) => !coversDate(m, date) && (!tag || m.tags.includes(tag)))
  const prev = DAYS[idx - 1], nextDay = DAYS[idx + 1]
  const pace = paceOn(ov, date)
  const paceLabel = (PACES.find(([p]) => p === pace) ?? PACES[1])[1] // the server doesn't check pace values
  const edited = editedOn(myOv, date)

  // Who put each pinned stop there, and what you can do about it (Take back, Suggest to the group).
  const me = user || ownerName(), owner = ownerName()
  const lensOv = lens.group ? undefined : lens.mine ? myOv : layerOf(lens.name)['plan-overrides']
  const groupOv = groupOverrides()
  const groupCity = tripOf(owner).days.find((d) => d.date === date)?.city
  // Swap: any stop on a plan you can change, except what's written in code (hotel, lounge, Alex's
  // chosen Oahu stops) and a friend's addition to the group plan (they take it back themselves).
  const swappable = (e: Entry) => planEditable && !!e.item && !e.item.stay && !e.item.flight && !e.by && !PICKS.some((p) => p.id === e.key && p.date === date)
  const swapEntry = swapping ? picks.find((e) => e.key === swapping) : undefined
  const travel = dayTravel(entries)
  const pinOf = (e: Entry): PinActs | undefined => {
    if (!e.pinned || !e.item) return undefined
    const own = lensOv?.pin?.[e.item.id], group = groupOv.pin?.[e.item.id]
    return {
      note: pinNote(own, group, { lens: lens.name, me, owner }),
      takeBack: !own && !!group?.by && (group.by === me || canEdit),
      share: !canEdit && lens.mine && own && !group && groupCity === e.item.city ? own.slot : undefined,
    }
  }

  return (
    <div class={wide ? 'day day-wide' : 'day'}>
      {lensBar}
      <header class="day-head">
        <div class="day-title">
          <div class="eyebrow"><span class="city-dot" style={{ '--city': `var(--city-${day.city})` }} />Day {idx + 1} of {DAYS.length} · {city}
            {isToday && <span class="live-dot" role="img" aria-label="today" />}</div>
          <h1>{fmtDate(date, 'long')}</h1>
        </div>
        {live && nowMin !== null ? (
          <div class="day-clock">
            <span class="num">{fmtMin(nowMin).slice(0, -3)}<small> {fmtMin(nowMin).slice(-2)}</small></span>
            <small>{CITY[here].name} time</small>
          </div>
        ) : (
          <div class="day-nav">
            <a class={prev ? 'icon-btn' : 'icon-btn hidden'} href={prev ? `#/day/${prev.date}` : undefined} aria-label="Previous day"><Icon name="left" /></a>
            <a class={nextDay ? 'icon-btn' : 'icon-btn hidden'} href={nextDay ? `#/day/${nextDay.date}` : undefined} aria-label="Next day"><Icon name="right" /></a>
          </div>
        )}
        <div class="day-meta">
          <WxChip date={date} long />
          <span title="Sunrise / sunset"><Icon name="sun" size={15} /><span class="num">{fmtMin(sun.sunrise)} / {fmtMin(sun.sunset)}</span></span>
          {live && <span><Icon name="globe" size={15} />{HOME_NAME} <b class="num">{homeClock(now)}</b></span>}
          {day.note && <span>{to12h(day.note)}</span>}
        </div>
      </header>

      <DayStrip date={date} />
      {flights.map((f) => <FlightBanner f={f} nowMs={now.getTime()} live={isToday} />)}
      {(TRIP.cars ?? []).filter((c) => [c.pickup, c.dropoff].some((t) => localParts(new Date(t), c.city).date === date)).map((c) => <CarBanner c={c} date={date} />)}
      {TRIP.stays.filter((s) => s.check_in === date && COUNTRY[s.city] === COUNTRY[day.city]).map((s) => <StayBanner s={s} />)}

      <div class={two ? 'day-cols two' : 'day-cols'}>
        <div class="day-main">
          {/* On a flight day with nothing left to do, the flight banner is the hero. The day's stops are in
              the day's city, so the trip there starts from that city's base even before the flight. */}
          {nowMin !== null && (onNow || next || !flights.length) && <Hero entries={entries} nowMin={nowMin} base={stayLastNight(TRIP.stays, date, day.city) ?? base} />}
          {isToday && <Tools city={here} base={stayOn(TRIP.stays, date, here) ?? bases[here]} ask={ask} />}

          {backups.length > 0 && (
            <section class="rainbox" aria-label="Rain backups">
              <div class="rb-head"><Icon name="rain" size={18} /><strong>Rain likely ({wx!.pop}%)</strong>
                <span>Indoor backups{nearItem?.area ? ` near ${nearItem.area}` : ''}</span></div>
              <div class="hscroll">{backups.map(({ item, m }) => <ItemCard item={item} aside={m !== null ? fmtDist(m) : undefined} />)}</div>
            </section>
          )}

          <div class="plan-head">
            <h2 class="section">{isToday ? "Today's plan" : 'Plan'} <small>{picks.length} {picks.length === 1 ? 'stop' : 'stops'}</small>
              {travel.min > 0 && <small class="plan-travel" title="Getting around, door to door, and train fares on an IC card (estimates)">
                <Icon name="train" size={14} />{fmtLegMin(round5(travel.min))}{travel.fare && ` · ≈ ${fmtFare(travel.fare)}${travel.partial ? '+' : ''}`}</small>}</h2>
            <div class="plan-tools">
              {!isToday && <button class="btn sm" onClick={() => requestAsk(ask)}><Icon name="sparkle" size={16} />Ask</button>}
              <AddPlanButton date={date} class="btn sm" label="Add plan" />
              {planEditable && (
                <button class={menu ? 'btn sm on' : 'btn sm'} aria-expanded={menu} aria-controls="day-menu" onClick={() => setMenu(!menu)}
                  aria-label={`Day options, ${paceLabel} pace${edited ? ', edited' : ''}`}>
                  <Icon name="settings" size={16} />{paceLabel}{edited && <span class="edited-dot" aria-hidden="true" />}
                </button>
              )}
            </div>
          </div>
          <LensLine date={date} today={isToday} />
          {planEditable && menu && (
            <div class="day-menu panel" id="day-menu">
              <div class="seg" role="group" aria-label="Pace">
                {PACES.map(([p, label]) => <button class={pace === p ? 'on' : ''} aria-pressed={pace === p} onClick={() => setPace(date, p)}>{label}</button>)}
              </div>
              <p class="muted">Chill keeps the three best picks. Packed fills every open slot.</p>
              {canEdit && edited && <button class="btn sm" onClick={() => withUndo('Back to the suggested plan', () => resetDay(date))}><Icon name="undo" size={16} />Undo my changes</button>}
            </div>
          )}

          <ol class="timeline">
            {entries.map((e, i) => (
              <>
                {i === markerAt && <li class="tl-now" ref={nowRef}><span class="num">{fmtMin(nowMin!)}</span></li>}
                <Row e={e} n={num.get(e.key)} state={stateOf(e)} date={date} going={e.item ? rsvp[e.item.id] ?? [] : []} pin={pinOf(e)}
                  onSwap={swappable(e) ? () => setSwapping(e.key) : undefined} />
              </>
            ))}
            {markerAt === -1 && nowMin !== null && <li class="tl-now" ref={nowRef}><span class="num">{fmtMin(nowMin)}</span></li>}
          </ol>
          {swapEntry && <SwapSheet plan={plan} entry={swapEntry} onClose={() => setSwapping(null)} />}
          {!picks.length && <p class="empty">Nothing planned yet. Pick something from the ideas{planEditable ? ' or add your own plan' : ''}.</p>}

          {(!canEdit || suggestions.length > 0) && <SuggestionsPanel compact date={date} />}
          <ActivityList date={date} compact />
        </div>

        <div class="day-side">
          {two && <DayMap city={day.city} stops={stops} base={base}
            from={entries.some((e) => e.key === 'home-leave') ? stayLastNight(TRIP.stays, date, day.city) ?? base : undefined}
            to={entries.some((e) => e.key === 'home-back') ? base : undefined} />}

          {events.length > 0 && (
            <section>
              <h2 class="section">Also happening{isToday ? ' today' : ''} <small>{events.length}</small></h2>
              <div class="hscroll">{(allEvents ? events : events.slice(0, 8)).map((it) => <ItemCard item={it} />)}</div>
              {!allEvents && events.length > 8 && <button class="btn wide" onClick={() => setAllEvents(true)}>Show all {events.length}</button>}
            </section>
          )}

          <section>
            <h2 class="section">More ideas{isToday ? ' for today' : ''}</h2>
            <div class="chips" role="group" aria-label="Filter ideas">
              <button class={tag === null ? 'chip on' : 'chip'} aria-pressed={tag === null} onClick={() => setTag(null)}>All</button>
              {CHIP_TAGS.filter((t) => more.some((m) => m.tags.includes(t))).map((t) => (
                <button class={tag === t ? 'chip on' : 'chip'} aria-pressed={tag === t} style={{ '--c': tagColor(t) }} onClick={() => setTag(tag === t ? null : t)}>{tagLabel(t)}</button>
              ))}
            </div>
            <div class="cards">{(showAll ? ideas : ideas.slice(0, 12)).map((it) => <ItemCard item={it} />)}</div>
            {!showAll && ideas.length > 12 && <button class="btn wide" onClick={() => setShowAll(true)}>Show all {ideas.length}</button>}
            {ideas.length === 0 && <p class="empty">No other ideas match. Try another filter.</p>}
          </section>
        </div>
      </div>
    </div>
  )
}
