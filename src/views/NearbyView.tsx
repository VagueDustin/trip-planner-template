import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { useApp } from '../ctx'
import { CITY, localLang, MAIN_CITY, COUNTRY } from '../data/trip'
import type { City, Item } from '../data/types'
import { Icon } from '../components/Icon'
import { ItemCard, Tags } from '../components/ItemCard'
import { TaxiCard } from '../components/ShowCard'
import { toast } from '../components/Toast'
import { staysNow, useBases, type Base } from '../lib/base'
import { directionsUrl, mapsUrl, naverUrl } from '../lib/geo'
import { WALK_M_PER_MIN, openNearby, pickSurprise, type Spot } from '../lib/opennow'
import { CHIP_TAGS, tagColor, tagLabel } from '../lib/tags'
import { currentDay, fmtMin, localParts, to12h } from '../lib/time'
import { parseRoute } from '../store'
import { asCity, CITIES, md } from './ExploreView'
import '../styles/wander.css'

type Fix = { lat: number; lon: number }
type Place = Pick<Item, 'title' | 'title_local' | 'area' | 'lat' | 'lon'>

// Straight-line distance, so it's only ever "about".
const walkLabel = (min: number, short = false) =>
  min < 90 ? `about ${Math.max(1, Math.round(min))} min${short ? '' : ' walk'}` : `about ${Math.round((min * WALK_M_PER_MIN) / 100) / 10} km`

/**
 * The one navigation link for a place: Naver Map in Seoul (Google has no walking directions in
 * Korea), otherwise Google. Transit, or walking for a short walk (`walk` in minutes from where you are).
 */
export function directionsFor(p: Place, city: City, walk: number | null = null): { href: string; label: string } {
  const short = walk !== null && walk < 20
  if (CITY[city].maps === 'naver') {
    const url = naverUrl(p)
    return { href: short ? url : url.replace(/\/walk$/, '/transit'), label: 'Naver Map' }
  }
  if (p.lat === null || p.lon === null) return { href: mapsUrl(p, CITY[city].name), label: 'Google Maps' }
  const url = directionsUrl(p.lat, p.lon, city)
  return { href: short ? url.replace(/travelmode=\w+/, 'travelmode=walking') : url, label: 'Directions' }
}

/** A stay as a place for the map links. */
export const stayPlace = (b: Base): Place => ({ title: b.name || b.label, title_local: b.name_local, area: null, lat: b.lat, lon: b.lon })

/** Follows your position while the page is open; keeps the last good fix if a later read fails. */
function useLocation(enabled: boolean) {
  const [here, setHere] = useState<Fix | null>(null)
  const [err, setErr] = useState('')
  useEffect(() => {
    if (!enabled) return
    if (!navigator.geolocation) { setErr('This browser can\'t share your location.'); return }
    const id = navigator.geolocation.watchPosition(
      (p) => { setHere({ lat: p.coords.latitude, lon: p.coords.longitude }); setErr('') },
      (e) => setErr(e.code === 1 ? 'Location is turned off for this site.' : 'Can\'t find your location right now.'), // 1 = denied
      { enableHighAccuracy: false, maximumAge: 60000, timeout: 20000 })
    return () => navigator.geolocation.clearWatch(id)
  }, [enabled])
  return { here, err }
}

export type StayDraft = Partial<Base>
const CAPS = { name: 80, name_local: 80, address_local: 160, phone: 24 } as const

/** Check the stay form and turn it into a Base; throws an Error with a readable message when it can't. */
export function buildStay(d: StayDraft): Base {
  if (!Number.isFinite(d.lat) || !Number.isFinite(d.lon)) throw new Error('Set where it is first: use your location or pick a place near it.')
  const base: Base = { lat: d.lat!, lon: d.lon!, label: d.label?.trim().slice(0, 80) || 'Your stay' }
  for (const k of Object.keys(CAPS) as (keyof typeof CAPS)[]) {
    const v = d[k]?.trim().replace(/\s+/g, ' ')
    if (v) base[k] = v.slice(0, CAPS[k])
  }
  if (base.phone && !/^\+?[\d\s()-]+$/.test(base.phone)) throw new Error('A phone number has only digits, spaces, +, brackets and -.')
  for (const k of ['check_in', 'check_out'] as const) {
    const v = d[k]?.trim()
    if (!v) continue
    if (!/^\d{4}-\d\d-\d\d$/.test(v)) throw new Error('Dates look like 2027-10-31.')
    base[k] = v
  }
  if (base.check_in && base.check_out && base.check_out <= base.check_in) throw new Error('Check-out has to be after check-in.')
  return base
}

function StayEditor({ city, base, setBase, onDone }: { city: City; base?: Base; setBase: (c: City, b: Base | null) => void; onDone: () => void }) {
  const { items } = useApp()
  const [d, setD] = useState<StayDraft>(() => ({ ...base }))
  const [msg, setMsg] = useState('')
  const places = useMemo(() => items.filter((i) => i.city === city && i.lat !== null && i.lon !== null && !i.advice && !i.ride)
    .sort((a, b) => a.title.localeCompare(b.title)), [items, city])
  const local = localLang(city)
  const field = (k: keyof typeof CAPS | 'check_in' | 'check_out') => ({
    value: d[k] ?? '', onInput: (e: Event) => setD((prev) => ({ ...prev, [k]: (e.currentTarget as HTMLInputElement).value })),
  })

  const fromHere = () => {
    if (!navigator.geolocation) return setMsg('No location here. Pick a place near it instead.')
    setMsg('Finding you…')
    navigator.geolocation.getCurrentPosition(
      (p) => { setD((prev) => ({ ...prev, lat: p.coords.latitude, lon: p.coords.longitude, label: 'Your pinned spot' })); setMsg('') },
      () => setMsg('Location unavailable. Pick a place near it instead.'), { enableHighAccuracy: true, timeout: 15000 })
  }
  const nearPlace = (e: Event) => {
    const sel = e.currentTarget as HTMLSelectElement
    const it = places.find((i) => i.id === sel.value)
    if (it) setD((prev) => ({ ...prev, lat: it.lat!, lon: it.lon!, label: `Near ${it.title}` }))
    sel.value = ''
  }
  const save = (e: Event) => {
    e.preventDefault()
    try { setBase(city, buildStay(d)); toast(`${CITY[city].name} stay saved`); onDone() } catch (err) { setMsg((err as Error).message) }
  }
  const remove = () => {
    const prev = base!
    setBase(city, null)
    onDone()
    toast(`${CITY[city].name} stay removed`, { label: 'Undo', run: () => setBase(city, prev) })
  }

  return (
    <form class="stay-form" onSubmit={save} aria-label={`Edit your ${CITY[city].name} stay`}>
      <div class="field">
        <span>Where it is</span>
        <strong class="stay-where">{Number.isFinite(d.lat) ? d.label : 'Not set'}</strong>
        <div class="stay-pos">
          <button type="button" class="btn sm" onClick={fromHere}><Icon name="locate" size={16} />Use my location</button>
          <select class="input" aria-label="Set it near a place" onChange={nearPlace}>
            <option value="">Near a place…</option>
            {places.map((i) => <option value={i.id}>{i.title}{i.area ? ` (${i.area})` : ''}</option>)}
          </select>
        </div>
      </div>
      <label class="field">Name<input class="input" maxLength={CAPS.name} autoComplete="off" placeholder="Hotel name" {...field('name')} /></label>
      {local && <label class="field">Name in {local.name}<input class="input" lang={local.lang} maxLength={CAPS.name_local} autoComplete="off" {...field('name_local')} /></label>}
      <label class="field">{local ? `Address in ${local.name}, for a taxi` : 'Address'}
        <textarea class="input" rows={2} lang={local?.lang} maxLength={CAPS.address_local} {...field('address_local')} />
      </label>
      <label class="field">Phone<input class="input" type="tel" maxLength={CAPS.phone} autoComplete="off" {...field('phone')} /></label>
      <div class="stay-dates">
        <label class="field">Check-in<input class="input" type="date" {...field('check_in')} /></label>
        <label class="field">Check-out<input class="input" type="date" {...field('check_out')} /></label>
      </div>
      {msg && <p class="stay-msg" role="alert">{msg}</p>}
      <div class="actions">
        <button class="btn primary" type="submit"><Icon name="check" size={18} />Save stay</button>
        <button class="btn ghost" type="button" onClick={onDone}>Cancel</button>
        {base && <button class="btn danger" type="button" onClick={remove}><Icon name="trash" size={18} />Remove</button>}
      </div>
    </form>
  )
}

/** What friends see: the stay's local name and address, check-in dates, call and taxi card. */
function StayInfo({ city, base }: { city: City; base: Base }) {
  const [taxi, setTaxi] = useState(false)
  const lang = localLang(city)?.lang
  const dates = [base.check_in && `Check-in ${md(base.check_in)}`, base.check_out && `check-out ${md(base.check_out)}`].filter(Boolean).join(', ')
  return (
    <div class="stay-info">
      {base.name_local && <p class="stay-local" lang={lang}>{base.name_local}</p>}
      {base.address_local && <p class="stay-local" lang={lang}>{base.address_local}</p>}
      {dates && <p class="muted">{dates}</p>}
      {!base.name && !base.address_local && <p class="muted">Only the spot is saved so far ({base.label}).</p>}
      <div class="actions">
        {(base.address_local || base.name_local) && <button class="btn" onClick={() => setTaxi(true)}><Icon name="translate" size={18} />Show to a taxi</button>}
        {base.phone && <a class="btn" href={`tel:${base.phone.replace(/[^\d+]/g, '')}`}><Icon name="phone" size={18} />Call</a>}
      </div>
      {taxi && <TaxiCard city={city} base={base} onClose={() => setTaxi(false)} />}
    </div>
  )
}

/** The stay as a compact bar: directions home in one tap, and its details or editor below. */
function Stay({ city, base, saved, setBase, open, setOpen }:
  { city: City; base?: Base; saved?: Base; setBase: (c: City, b: Base | null) => void; open: boolean; setOpen: (o: boolean) => void }) {
  const { canEdit } = useApp()
  const booked = base !== saved // from Your trip, so it's changed there; the one saved here is for nights without a booking
  const ref = useRef<HTMLElement>(null)
  useEffect(() => { if (open) ref.current?.scrollIntoView({ block: 'nearest' }) }, [open])
  const go = base && directionsFor(stayPlace(base), city)
  return (
    <section class={open ? 'stay open' : 'stay'} ref={ref} aria-label={`Your ${CITY[city].name} stay`}>
      <div class="stay-bar">
        <button class="stay-toggle" aria-expanded={open} aria-controls={open ? 'stay-body' : undefined} disabled={!base && !canEdit} onClick={() => setOpen(!open)}>
          <span class="stay-icon"><Icon name="bed" size={18} /></span>
          <span class="stay-text">
            <span class="eyebrow">{CITY[city].name} stay</span>
            <strong>{base ? base.name || base.label : canEdit ? 'Set where you stay' : 'Not set yet'}</strong>
          </span>
          {(base || canEdit) && <span class="stay-more">{canEdit ? (base ? 'Edit' : 'Set') : 'Details'}<Icon name={open ? 'up' : 'down'} size={16} /></span>}
        </button>
        {go && <a class="icon-btn stay-go" href={go.href} target="_blank" rel="noopener" aria-label={`${go.label} to your stay`} title={`${go.label} to your stay`}><Icon name="route" /></a>}
      </div>
      {open && (canEdit || base) && (
        <div id="stay-body" class="stay-body">
          {booked && base && <StayInfo city={city} base={base} />}
          {canEdit && booked && <p class="muted">The stay saved here is used on nights your trip has no booking:</p>}
          {canEdit ? <StayEditor key={city} city={city} base={saved} setBase={setBase} onDone={() => setOpen(false)} /> : !booked && base && <StayInfo city={city} base={base} />}
        </div>
      )}
    </section>
  )
}

function SurpriseCard({ spot, fromStay, onAnother }: { spot: Spot; fromStay: boolean; onAnother: () => void }) {
  const { openItem } = useApp()
  const { item, walk } = spot
  // The navigation app routes from the phone, so a short walk from the stay isn't one from here.
  const go = directionsFor(item, item.city, fromStay ? null : walk)
  return (
    <section class="surprise cut" style={{ '--c': tagColor(item.tags[0]) }} aria-live="polite" aria-label="Surprise pick">
      <div class="eyebrow"><Icon name="dice" size={14} />Surprise pick{walk !== null ? ` · ${walkLabel(walk)}` : ''}{spot.open === 'maybe' ? ' · hours not listed' : ''}</div>
      <h2>{item.title}</h2>
      {item.title_local && item.title_local !== item.title && <div class="surprise-local">{item.title_local}</div>}
      <div class="muted">{to12h([item.area, item.price, item.hours].filter(Boolean).join(' · '))}</div>
      <div class="card-meta"><Tags tags={item.tags} max={5} /></div>
      <p>{to12h(item.summary)}</p>
      <a class="btn primary go" href={go.href} target="_blank" rel="noopener"><Icon name="route" size={20} />{go.label}</a>
      <div class="surprise-more">
        <button class="btn" onClick={onAnother}><Icon name="refresh" size={18} />Another</button>
        <button class="btn" onClick={() => openItem(item.id)}><Icon name="info" size={18} />Details</button>
      </div>
    </section>
  )
}

/** Near me now. `params` defaults to the current hash: ?surprise=1 picks one on open, ?base=edit opens the stay, ?city= picks the city. */
export function NearbyView({ params = parseRoute(location.hash).params }: { params?: URLSearchParams }) {
  const { items, now, starred, done, wide } = useApp()
  const trip = currentDay(now)
  const [chosen, setChosen] = useState<City | null>(() => asCity(params.get('city')))
  const city = chosen ?? trip?.city ?? MAIN_CITY
  const [bases, setBase] = useBases()
  const base = staysNow(now, bases)[city]
  // At the hotel on a laptop, distances from the stay are what you want (and it skips the location prompt).
  const [fromStay, setFromStay] = useState(wide)
  const useStay = fromStay && !!base
  const { here, err } = useLocation(!useStay)
  const from = useStay ? base : here ?? base
  const [tag, setTag] = useState<string | null>(null)
  const [pick, setPick] = useState<string | null>(null)
  const [editing, setEditing] = useState(params.get('base') === 'edit')
  const prefs = { starred, done }

  // A link into Near me while it's already open (Taxi home on a docked laptop, say) still applies.
  const query = params.toString()
  useEffect(() => {
    const c = asCity(params.get('city'))
    if (c) { setChosen(c); setPick(null) }
    setEditing(params.get('base') === 'edit')
  }, [query])

  const all = useMemo(() => openNearby(items, city, now, from, prefs), [items, city, now, from, starred, done])
  const spots = tag ? all.filter((s) => s.item.tags.includes(tag)) : all
  const shown = pick ? all.find((s) => s.item.id === pick) : undefined
  const surprise = () => setPick(pickSurprise(spots, prefs, Math.random, pick ?? undefined)?.item.id ?? pick)
  const known = spots.filter((s) => s.open === 'yes'), maybe = spots.filter((s) => s.open === 'maybe')
  const card = (s: Spot) => <ItemCard item={s.item} aside={s.walk !== null ? walkLabel(s.walk, true) : undefined} />

  // ?surprise=1: wait for a position (or a stay, an error or 6 s) so the pick is actually nearby.
  const wantSurprise = params.get('surprise') === '1'
  const [waited, setWaited] = useState(false)
  useEffect(() => { if (!wantSurprise) return; const t = setTimeout(() => setWaited(true), 6000); return () => clearTimeout(t) }, [wantSurprise])
  const settled = !!(here || err || useStay || waited)
  useEffect(() => { if (wantSurprise && settled && !pick) surprise() }, [wantSurprise, settled])

  const stayName = base ? base.name || base.label : ''
  const order = useStay ? `Nearest your stay (${stayName}) first.`
    : here ? 'Nearest you first.'
    : base ? `Nearest your stay (${stayName}) until we find you.`
    : err ? `${err} Best matches first.` : 'Finding you…'

  return (
    <div class="nearby">
      <div class="nb-side">
        <header class="nb-head">
          <div class="eyebrow">{CITY[city].name} · <span class="num">{fmtMin(localParts(now, city).minutes)}</span></div>
          <h1 class="page-title">Near me now</h1>
        </header>
        {(!trip || chosen || CITIES.filter((c) => COUNTRY[c] === COUNTRY[trip.city]).length > 1) && (
          <div class="seg" role="group" aria-label="City">
            {CITIES.map((c) => (
              <button class={city === c ? 'on' : ''} aria-pressed={city === c} onClick={() => { setChosen(c === trip?.city ? null : c); setPick(null); setEditing(false) }}>{CITY[c].name}</button>
            ))}
          </div>
        )}
        <Stay city={city} base={base} saved={bases[city]} setBase={setBase} open={editing} setOpen={setEditing} />
        <p class="muted nb-note">Open now and for at least the next hour. {order}</p>
        {base && (
          <div class="seg nb-from" role="group" aria-label="Distances from">
            <button class={useStay ? '' : 'on'} aria-pressed={!useStay} onClick={() => setFromStay(false)}><Icon name="locate" size={16} />Me</button>
            <button class={useStay ? 'on' : ''} aria-pressed={useStay} onClick={() => setFromStay(true)}><Icon name="bed" size={16} />My stay</button>
          </div>
        )}
        <button class="btn primary surprise-btn" onClick={surprise} disabled={spots.length === 0}>
          <Icon name="dice" size={22} />{shown ? 'Surprise me again' : wantSurprise && !settled ? 'Finding you…' : 'Surprise me'}
        </button>
        {shown
          ? <SurpriseCard spot={shown} fromStay={useStay} onAnother={surprise} />
          : <p class="surprise-hint">One idea that's open, close by and your kind of thing. Tap again for another.</p>}
      </div>

      <div class="nb-list">
        <div class="chips" role="group" aria-label="Tags">
          <button class={tag === null ? 'chip on' : 'chip'} aria-pressed={tag === null} onClick={() => setTag(null)}>All</button>
          {CHIP_TAGS.filter((t) => all.some((s) => s.item.tags.includes(t))).map((t) => (
            <button class={tag === t ? 'chip on' : 'chip'} aria-pressed={tag === t} style={{ '--c': tagColor(t) }} onClick={() => setTag(tag === t ? null : t)}>{tagLabel(t)}</button>
          ))}
        </div>

        <h2 class="section">Open now <small>{known.length}</small></h2>
        <div class="cards">{known.map(card)}</div>
        {maybe.length > 0 && <>
          <h2 class="section">Probably open <small>no hours listed, {maybe.length}</small></h2>
          <div class="cards">{maybe.map(card)}</div>
        </>}
        {spots.length === 0 && <p class="empty">Nothing listed is open for the next hour{tag ? ' with that tag' : ''}. Try another tag or check back later.</p>}
      </div>
    </div>
  )
}
