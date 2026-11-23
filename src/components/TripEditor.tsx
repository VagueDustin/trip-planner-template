// Kit > Your trip: someone's flights and stays (their own; the owner anyone's), saved with saveTrip().
// Flight times are typed as each airport's local time and saved as ISO with that airport's offset on
// that date, so daylight saving at US airports comes out right.
import { useMemo, useState } from 'preact/hooks'
import { useApp } from '../ctx'
import { AIRPORT_CITY, AIRPORT_TZ, CITY, checkTrip, displayName, GROUP, TRAVELERS, tripFor, type Flight, type Stay, type TripDay, isPlaceholder, AIRPORT_NAME, MAIN_CITY, countryList, localLang, PLACES } from '../data/trip'
import { ownerName, team, tripOf } from '../lib/lens'
import { saveTrip, useTrips } from '../lib/social'
import { isLocal } from '../lib/sync'
import { fmtDate } from '../lib/time'
import { cityRuns, dateRange } from '../views/DaysView'
import { parseMapsLink } from './AddPlan'
import { Icon } from './Icon'
import { toast } from './Toast'
import '../styles/kit.css'

export { AIRPORT_NAME }

/** "YYYY-MM-DDTHH:MM" on the wall clock in a time zone at an instant (what a datetime-local input shows). */
function wallAt(t: number, tz: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit' }).formatToParts(t).map((x) => [x.type, x.value]))
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`
}

/** An ISO time shown as local "YYYY-MM-DDTHH:MM" in a time zone. */
export const localAt = (iso: string, tz: string) => wallAt(Date.parse(iso), tz)

/** A local "YYYY-MM-DDTHH:MM" in a time zone as ISO with that zone's offset then ("2027-10-31T07:00:00-08:00"). */
export function isoAt(local: string, tz: string): string {
  const wall = Date.parse(local + 'Z')
  const offset = (t: number) => (Date.parse(wallAt(t, tz) + 'Z') - t) / 60000
  // The offset at the guess, then at the answer: two passes land on the right side of a daylight saving change.
  let t = wall - offset(wall) * 60000
  t = wall - offset(t) * 60000
  const off = offset(t), abs = Math.abs(off)
  return `${local}:00${off < 0 ? '-' : '+'}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`
}

/** A flight as typed: times local to its airports. */
export type FlightDraft = Omit<Flight, 'confirmation'>
type StayDraft = Partial<Stay>

/** A flight for the form. A placeholder (code TBD, like Sam's) keeps its airports and times but not its made-up code, airline and note. */
export const toDraft = ({ confirmation: _, ...f }: Flight): FlightDraft => ({
  ...f, ...(f.code === 'TBD' ? { code: '', airline: '', note: undefined } : {}),
  depart: AIRPORT_TZ[f.from] ? localAt(f.depart, AIRPORT_TZ[f.from]) : '', arrive: AIRPORT_TZ[f.to] ? localAt(f.arrive, AIRPORT_TZ[f.to]) : '',
})
/** A typed flight with ISO times, or the times left empty when its airport or time is missing (checkTrip says which). */
export const fromDraft = (f: FlightDraft): Flight => ({
  ...f, depart: f.depart && AIRPORT_TZ[f.from] ? isoAt(f.depart, AIRPORT_TZ[f.from]) : '', arrive: f.arrive && AIRPORT_TZ[f.to] ? isoAt(f.arrive, AIRPORT_TZ[f.to]) : '',
})
const complete = (f: FlightDraft) => !!(AIRPORT_TZ[f.from] && AIRPORT_TZ[f.to] && f.depart && f.arrive)
const goesHome = (flights: Flight[]) => flights.some((f) => AIRPORT_CITY[f.from] && !AIRPORT_CITY[f.to])

/** "Tokyo Oct 30 to Nov 8, Kyoto Nov 9 to Nov 10, Seoul Nov 14 to Nov 20": the cities a trip's days are in. */
export const daysSummary = (days: TripDay[]) => cityRuns(days).map((r) => `${CITY[r[0].city].name} ${dateRange(r)}`).join(', ')

/** The person this device speaks for: the owner (also in `npm run dev`) or the signed-in friend. */
export const meOf = (canEdit: boolean, user: string) => (canEdit ? ownerName() : user)

/** The nudge for a trip that isn't complete yet ("Add your flights..."), with a link to Kit > Your trip. */
export function TripTbd({ name, link }: { name: string; link?: boolean }) {
  const { canEdit, user } = useApp()
  const tbd = tripOf(name).tbd
  if (!tbd) return null
  const yours = name === meOf(canEdit, user)
  return (
    <div class="trip-tbd" role="note">
      <Icon name="info" size={18} />
      <p>{yours ? tbd : `${displayName(name)} hasn't added their flights yet.`}</p>
      {link && (yours || canEdit) && <a class="btn sm primary" href="#/kit?section=trip">{yours ? 'Add your trip' : 'Add them'}</a>}
    </div>
  )
}

/** Your flights and stays; the owner can pick anyone's. */
export function TripEditor({ user }: { user?: string }) {
  const { canEdit, user: signedIn, lens } = useApp()
  const me = meOf(canEdit, signedIn)
  const owner = ownerName()
  // `npm run dev` has no team list, so the owner's preview offers everyone on the trip.
  const friends = new Set([...team().map((p) => p.name), ...(isLocal ? Object.keys(TRAVELERS) : [])])
  friends.delete(owner); friends.delete(GROUP)
  const people = canEdit ? [owner, ...[...friends].sort()] : [me]
  // Looking at a friend's plan, the owner edits that friend's trip first.
  const [who, setWho] = useState(user ?? (canEdit && !lens.mine && !lens.group ? lens.name : me))
  const entered = useTrips()[who]
  return (
    <div class="trip-ed">
      {people.length > 1 && (
        <div class="seg" role="group" aria-label="Whose trip">
          {people.map((n) => <button class={n === who ? 'on' : ''} aria-pressed={n === who} onClick={() => setWho(n)}>{n === me ? 'You' : displayName(n)}</button>)}
        </div>
      )}
      <TripTbd name={who} />
      {/* A new copy of the form when the saved trip changes (saved here or elsewhere) */}
      <TripForm key={`${who}|${JSON.stringify(entered ?? null)}`} who={who} yours={who === me} entered={entered} />
    </div>
  )
}

function TripForm({ who, yours, entered }: { who: string; yours: boolean; entered?: { flights?: Flight[]; stays?: Stay[] } }) {
  const owner = who === ownerName()
  // The owner's flights are written into the app; friends start from what's known (Sam's placeholder) or nothing.
  const [flights, setFlights] = useState<FlightDraft[]>(() => (owner ? [] : entered?.flights ?? TRAVELERS[who]?.flights ?? []).map(toDraft))
  const [stays, setStays] = useState<StayDraft[]>(() => entered?.stays ?? [])
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const done = useMemo(() => flights.filter(complete).map(fromDraft), [flights])
  const trip = tripFor(owner ? GROUP : who, { flights: done })
  const derived = !owner && done.length > 0 && trip.flights !== tripFor(who).flights // not the fallback: days came from these flights
  const name = yours ? 'Your' : `${displayName(who)}'s`

  const setFlight = (i: number, patch: Partial<FlightDraft>) => setFlights((l) => l.map((f, j) => (j === i ? { ...f, ...patch } : f)))
  const setStay = (i: number, patch: StayDraft) => setStays((l) => l.map((s, j) => (j === i ? { ...s, ...patch } : s)))
  const addFlight = () => setFlights((l) => [...l, { id: `f${Date.now().toString(36)}${l.length}`, code: '', airline: '', from: l.at(-1)?.to ?? '', to: '', depart: '', arrive: '' }])
  const addStay = () => setStays((l) => [...l, { city: trip.days[0]?.city ?? MAIN_CITY, label: 'Hotel' }])

  const save = async (e: Event) => {
    e.preventDefault()
    // A stand-in left blank (Sam's flights before he has the details) stays a stand-in: it isn't saved.
    const standIn = (f: FlightDraft) => !f.code.trim() && !!TRAVELERS[who]?.flights.some((k) => isPlaceholder(k) && k.id === f.id)
    const unnamed = owner ? -1 : flights.findIndex((f) => !f.code.trim() && !standIn(f))
    if (unnamed >= 0) return setMsg(`Flight ${unnamed + 1} needs its flight number.`)
    const r = checkTrip({ flights: owner ? [] : flights.filter((f) => !standIn(f)).map(fromDraft), stays })
    if ('error' in r) return setMsg(r.error)
    setBusy(true); setMsg('')
    const before = entered ?? null
    try {
      await saveTrip(r.trip, who)
      toast(`${name} trip is saved`, { label: 'Undo', run: () => { saveTrip(before, who).catch((x) => toast((x as Error).message)) } })
    } catch (x) { setMsg((x as Error).message) } finally { setBusy(false) }
  }
  const clear = () => {
    const before = entered!
    setBusy(true)
    saveTrip(null, who).then(() => toast(`${name} trip is cleared`, { label: 'Undo', run: () => { saveTrip(before, who).catch((x) => toast((x as Error).message)) } }))
      .catch((x) => setMsg((x as Error).message)).finally(() => setBusy(false))
  }

  return (
    <form class="trip-form" onSubmit={save} aria-label={`${name} trip`}>
      <h3 class="eyebrow">Flights</h3>
      {owner ? <p class="muted">{yours ? 'Your' : 'These'} flights are written into the app: {tripFor(GROUP).flights.map((f) => f.code).join(', ')}.</p> : (
        <>
          {flights.length > 0 && <div class="trip-cards">{flights.map((f, i) => <FlightCard f={f} n={i + 1} onChange={(p) => setFlight(i, p)} onRemove={() => setFlights((l) => l.filter((_, j) => j !== i))} />)}</div>}
          <button type="button" class="btn" onClick={addFlight}><Icon name="plus" size={18} />Add a flight</button>
        </>
      )}

      <h3 class="eyebrow">Stays</h3>
      {!stays.length && <p class="muted">Add your hotel so plans start and end there, with its address for a taxi.</p>}
      {stays.length > 0 && <div class="trip-cards">{stays.map((s, i) => <StayCard s={s} n={i + 1} onChange={(p) => setStay(i, p)} onRemove={() => setStays((l) => l.filter((_, j) => j !== i))} />)}</div>}
      <button type="button" class="btn" onClick={addStay}><Icon name="bed" size={18} />Add a stay</button>

      <div class="trip-days" aria-live="polite">
        <span class="eyebrow">{owner || derived ? `${name} days` : 'For now'}</span>
        <p><b class="num">{trip.days.length}</b> {trip.days.length === 1 ? 'day' : 'days'}: {daysSummary(trip.days)}</p>
        {!owner && done.length > 0 && !derived && <p class="muted">None of these flights land in {countryList()} yet.</p>}
        {/* Without a flight home the days run to the last day known for them (data/trip.ts tripFor). */}
        {derived && !TRAVELERS[who]?.end && !goesHome(done) &&
          <p class="muted">Add the flight home too: until then the days end on {fmtDate(trip.days.at(-1)!.date)}.</p>}
      </div>

      {msg && <p class="trip-msg" role="alert">{msg}</p>}
      <div class="actions">
        <button class="btn primary" type="submit" disabled={busy}><Icon name="check" size={18} />Save trip</button>
        {entered && <button class="btn ghost danger" type="button" disabled={busy} onClick={clear}><Icon name="trash" size={18} />Clear</button>}
      </div>
    </form>
  )
}

const AIRPORTS = Object.keys(AIRPORT_TZ)

function FlightCard({ f, n, onChange, onRemove }: { f: FlightDraft; n: number; onChange: (p: Partial<FlightDraft>) => void; onRemove: () => void }) {
  const text = (k: 'code' | 'airline') => ({ value: f[k], onInput: (e: Event) => onChange({ [k]: (e.currentTarget as HTMLInputElement).value }) })
  const airport = (k: 'from' | 'to') => (
    <select class="input" value={f[k]} aria-label={k === 'from' ? 'From' : 'To'} onChange={(e) => onChange({ [k]: e.currentTarget.value })}>
      <option value="">Pick one</option>
      {AIRPORTS.map((a) => <option value={a}>{a} · {AIRPORT_NAME[a]}</option>)}
    </select>
  )
  const when = (k: 'depart' | 'arrive') => ({ value: f[k], onInput: (e: Event) => onChange({ [k]: (e.currentTarget as HTMLInputElement).value }) })
  const iso = complete(f) ? fromDraft(f) : null
  const min = iso ? (Date.parse(iso.arrive) - Date.parse(iso.depart)) / 60000 : 0
  return (
    <div class="trip-card" role="group" aria-label={`Flight ${n}`}>
      <div class="trip-card-head">
        <span class="eyebrow">Flight {n}</span>
        <button type="button" class="icon-btn" aria-label={`Remove flight ${n}`} onClick={onRemove}><Icon name="trash" size={18} /></button>
      </div>
      <div class="trip-row">
        <label class="field">Flight number<input class="input" maxLength={12} autoComplete="off" autoCapitalize="characters" placeholder="XX202" {...text('code')} /></label>
        <label class="field">Airline<input class="input" maxLength={60} autoComplete="off" placeholder="ANA" {...text('airline')} /></label>
      </div>
      <div class="trip-row">
        <label class="field">From{airport('from')}</label>
        <label class="field">To{airport('to')}</label>
      </div>
      <div class="trip-row when">
        <label class="field">Leaves{f.from && `, ${AIRPORT_NAME[f.from]} time`}<input class="input" type="datetime-local" {...when('depart')} /></label>
        <label class="field">Lands{f.to && `, ${AIRPORT_NAME[f.to]} time`}<input class="input" type="datetime-local" {...when('arrive')} /></label>
      </div>
      {iso && <p class={min > 0 && min <= 1440 ? 'muted' : 'trip-msg'}>{min > 0 && min <= 1440 ? `${Math.floor(min / 60)}h ${min % 60}m in the air` : 'Lands before it leaves, or takes over a day: check the dates.'}</p>}
    </div>
  )
}

const NO_PIN = "That link has no location in it (short links don't). In Google Maps, press and hold the spot and copy the numbers it shows, or pick a place near it."

function StayCard({ s, n, onChange, onRemove }: { s: StayDraft; n: number; onChange: (p: StayDraft) => void; onRemove: () => void }) {
  const { items } = useApp()
  const city = s.city ?? MAIN_CITY
  const [where, setWhere] = useState(Number.isFinite(s.lat) ? 'Location saved' : '')
  const [hint, setHint] = useState('')
  const places = useMemo(() => items.filter((i) => i.city === city && i.lat !== null && i.lon !== null && !i.advice)
    .sort((a, b) => a.title.localeCompare(b.title)), [items, city])
  const local = localLang(city)
  const field = (k: 'name' | 'name_local' | 'address_local' | 'check_in' | 'check_out') =>
    ({ value: s[k] ?? '', onInput: (e: Event) => onChange({ [k]: (e.currentTarget as HTMLInputElement).value }) })
  const at = (lat: number, lon: number, label: string) => { onChange({ lat, lon }); setWhere(label); setHint('') }

  // A pasted link with a pin sets the spot at once; typed text waits until you leave the field, so
  // "35.6812, 1" isn't taken halfway through typing. One without a pin says why then.
  const onLink = (e: Event) => {
    if (e.type === 'input' && (e as InputEvent).inputType !== 'insertFromPaste') return
    const input = e.currentTarget as HTMLInputElement, t = input.value.trim()
    const pos = t ? parseMapsLink(t) : null
    if (pos) { at(pos.lat, pos.lon, 'From the link'); input.value = '' } else if (t && e.type !== 'input') setHint(NO_PIN)
  }
  const fromHere = () => {
    if (!navigator.geolocation) return setHint('No location here. Paste a link or pick a place near it instead.')
    setHint('Finding you…')
    navigator.geolocation.getCurrentPosition((p) => at(p.coords.latitude, p.coords.longitude, 'Where you are now'),
      () => setHint('Location unavailable. Paste a link or pick a place near it instead.'), { enableHighAccuracy: true, timeout: 15000 })
  }
  const nearPlace = (e: Event) => {
    const sel = e.currentTarget as HTMLSelectElement
    const it = places.find((i) => i.id === sel.value)
    if (it) at(it.lat!, it.lon!, `Near ${it.title}`)
    sel.value = ''
  }

  return (
    <div class="trip-card" role="group" aria-label={`Stay ${n}`}>
      <div class="trip-card-head">
        <span class="eyebrow">Stay {n}</span>
        <button type="button" class="icon-btn" aria-label={`Remove stay ${n}`} onClick={onRemove}><Icon name="trash" size={18} /></button>
      </div>
      <div class="seg" role="group" aria-label="Where">
        {PLACES.map((c) => <button type="button" class={c.city === city ? 'on' : ''} aria-pressed={c.city === city} onClick={() => onChange({ city: c.city })}>{c.label}</button>)}
      </div>
      <label class="field">Name<input class="input" maxLength={80} autoComplete="off" placeholder="Hotel name" {...field('name')} /></label>
      {local && <label class="field">Name in {local.name}<input class="input" lang={local.lang} maxLength={80} autoComplete="off" {...field('name_local')} /></label>}
      <label class="field">{local ? `Address in ${local.name}, for a taxi` : 'Address'}
        <textarea class="input" rows={2} lang={local?.lang} maxLength={200} {...field('address_local')} />
      </label>
      <div class="trip-row">
        <label class="field">Check-in<input class="input" type="date" {...field('check_in')} /></label>
        <label class="field">Check-out<input class="input" type="date" {...field('check_out')} /></label>
      </div>
      <div class="field">
        <span>Where it is: <strong class="trip-where">{where || 'not set'}</strong></span>
        <input class="input" autoComplete="off" placeholder="Paste a Google Maps link" aria-label={`Google Maps link for stay ${n}`} onInput={onLink} onBlur={onLink} />
        <div class="trip-pos">
          <button type="button" class="btn sm" onClick={fromHere}><Icon name="locate" size={16} />Use my location</button>
          <select class="input" aria-label="Set it near a place" onChange={nearPlace}>
            <option value="">Near a place…</option>
            {places.map((i) => <option value={i.id}>{i.title}{i.area ? ` (${i.area})` : ''}</option>)}
          </select>
        </div>
        {hint && <p class="muted" role="status">{hint}</p>}
      </div>
    </div>
  )
}
