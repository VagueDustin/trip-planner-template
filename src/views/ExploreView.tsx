import { useEffect, useMemo, useState } from 'preact/hooks'
import { useApp } from '../ctx'
import { CITY, DAYS, MAIN_CITY, HISTORY_LABEL, GROUP, displayName } from '../data/trip'
import type { City, DateEntry, Item } from '../data/types'
import { Icon } from '../components/Icon'
import { ItemCard, Tags } from '../components/ItemCard'
import { staysNow, useBases } from '../lib/base'
import { useBookings } from '../lib/bookings'
import { distanceM } from '../lib/geo'
import { isOpenNow } from '../lib/opennow'
import { baseScore } from '../lib/plan'
import { useRsvp } from '../lib/social'
import { CHIP_TAGS, TASTES, tagColor, tagLabel } from '../lib/tags'
import { clock12, currentDay, fmtDate, localParts } from '../lib/time'
import '../styles/wander.css'

type Sort = 'best' | 'near' | 'base' | 'name'
type Mode = 'ideas' | 'events'

export const CITIES = Object.keys(CITY) as City[]
export const asCity = (v: string | null | undefined): City | null => (v && Object.hasOwn(CITY, v) ? (v as City) : null)

/** Your own quick filter (tastes.json `quickFilter`, "Collabs and fandom" in the sample); also works as ?tag=fandom. */
export const FANDOM = 'fandom'
const QUICK = TASTES.quickFilter
export const FANDOM_LABEL = QUICK?.label ?? ''
// It matches its tags, plus words in the title or summary for ideas filed under other tags (a pop-up tagged as shopping).
const FANDOM_WORDS = QUICK?.words ? new RegExp(`\\b(${QUICK.words})\\b`, 'i') : null
export const isFandom = (i: Item) => !!QUICK && ((QUICK.tags ?? []).some((t) => i.tags.includes(t)) || !!FANDOM_WORDS?.test(`${i.title} ${i.summary}`))
export const hasTag = (i: Item, tag: string) => (tag === FANDOM ? isFandom(i) : i.tags.includes(tag))

// "Shinjuku (Golden Gai)" and "Hakone, Kanagawa" group under their first name; "A / B" counts for both.
const hoods = (i: Item) => (i.area ?? '').split('/')
  .map((a) => a.replace(/\(.*$/, '').split(',')[0].replace(/\s+day trip$/i, '').trim()).filter(Boolean)

/** "Nov 7" */
export const md = (date: string) =>
  new Date(date + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' })

const lastDay = (d: DateEntry) => (d.end_date && d.end_date > d.date ? d.end_date : d.date)
const span = (a: string, b: string) => (a === b ? md(a) : a.slice(0, 7) === b.slice(0, 7) ? `${md(a)} - ${Number(b.slice(8))}` : `${md(a)} - ${md(b)}`)

/** Dated things show from today, or from the day you get to that city if that's later. */
export function fromDate(city: City, today: string) {
  // The trip on screen may have no day there (Jordan's has no Seoul): then from today.
  const first = DAYS.find((d) => d.city === city)?.date
  return first && today < first ? first : today
}

/** An event (or dates-only place) whose dates are all before `from`. */
export const isOver = (i: Item, from: string) =>
  (i.kind === 'event' || !!i.only_dates) && i.dates.length > 0 && i.dates.every((d) => lastDay(d) < from)

/** The dates still ahead from `from`: "Nov 2", "Nov 6 - 12", "to Nov 11" (running), "Nov 3 +1" (more dates); "Ended" when none are. */
export function spanLabel(item: Item, from: string) {
  const ahead = item.dates.filter((d) => lastDay(d) >= from).sort((a, b) => a.date.localeCompare(b.date))
  if (!ahead.length) return 'Ended'
  const d = ahead[0]
  const one = d.date < from ? `to ${md(lastDay(d))}` : span(d.date, lastDay(d))
  return ahead.length > 1 ? `${one} +${ahead.length - 1}` : one
}

export interface AgendaRow { item: Item; date: string; end: string; start: string | null }
export interface Agenda { running: AgendaRow[]; days: [string, AgendaRow[]][] }

const hhmm = (t: string | null) => (t ? t.padStart(5, '0') : '') // the data has both "9:00" and "09:00"

/**
 * Dated ideas from `from` on as an agenda: runs of several days that cover `from` under Running now
 * (soonest to end first), every other date under its own day (all-day first, then by time).
 * Anything that ended before `from` is left out.
 */
export function agenda(items: Item[], from: string): Agenda {
  const running: AgendaRow[] = []
  const byDay = new Map<string, AgendaRow[]>()
  for (const item of items) for (const d of item.dates) {
    const row = { item, date: d.date, end: lastDay(d), start: d.start }
    if (row.end < from) continue
    if (row.end > row.date && row.date <= from) running.push(row)
    else byDay.set(row.date, [...(byDay.get(row.date) ?? []), row])
  }
  const title = (a: AgendaRow, b: AgendaRow) => a.item.title.localeCompare(b.item.title)
  return {
    running: running.sort((a, b) => a.end.localeCompare(b.end) || title(a, b)),
    days: [...byDay].sort(([a], [b]) => a.localeCompare(b))
      .map(([d, rows]) => [d, rows.sort((a, b) => hhmm(a.start).localeCompare(hhmm(b.start)) || title(a, b))]),
  }
}

const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000)

/** Your last full day in a city; none when the trip on screen has no day there. */
const lastIn = (city: City) => DAYS.findLast((d) => d.city === city)?.date
/** Ahead from `from` and not over by then. */
const ahead = (i: Item, from: string) => i.dates.some((d) => lastDay(d) >= from)

/**
 * "stay" when a run lasts the rest of your time in the city (the research cuts ranges off at the
 * stay, so a later end date isn't known), "soon" when it ends within 2 days of today, else its end date.
 */
export function endsLabel(end: string, today: string, city: City) {
  const last = lastIn(city)
  return last && end >= last ? 'stay' : daysBetween(today, end) <= 2 ? 'soon' : md(end)
}

const dayHead = (date: string, today: string) =>
  date === today ? `Today, ${md(date)}` : daysBetween(today, date) === 1 ? `Tomorrow, ${md(date)}` : fmtDate(date, 'long')

function AgendaView({ list, from, today }: { list: Item[]; from: string; today: string }) {
  const { openItem, user } = useApp()
  const rsvp = useRsvp()
  const [marks] = useBookings()
  const { running, days } = useMemo(() => agenda(list, from), [list, from])
  if (!running.length && !days.length) return <p class="empty">Nothing dated is left here. Switch to Ideas to see everything.</p>

  const row = (r: AgendaRow, run: boolean) => {
    const going = (rsvp[r.item.id] ?? []).map((n) => (n === user ? 'You' : n))
    const ends = run ? endsLabel(r.end, today, r.item.city) : ''
    const soon = ends === 'soon'
    const [top, main] = ends === 'stay' ? ['whole', 'Stay'] : run ? ['ends', soon ? 'Soon' : ends]
      : r.end > r.date ? ['to', md(r.end)] : ['', r.start ? clock12(r.start) : 'All day']
    return (
      <button class="card ag-row" style={{ '--c': tagColor(r.item.tags[0]) }} onClick={() => openItem(r.item.id)}>
        <span class={soon ? 'ag-when soon' : 'ag-when'}>{top && <small>{top}</small>}<span class="num">{main}</span></span>
        <span class="card-body">
          <span class="card-title">{r.item.title}</span>
          {r.item.area && <span class="card-sub">{r.item.area}</span>}
          <span class="card-meta">
            {marks[r.item.id]?.booked && <span class="badge done"><Icon name="check" size={12} />Booked</span>}
            {going.length > 0 && <span class="badge going"><Icon name="users" size={12} />{going.join(', ')}</span>}
            {r.item.custom && <span class="badge mine">Your plan</span>}
            <Tags tags={r.item.tags} max={2} />
          </span>
        </span>
      </button>
    )
  }

  const group = ([d, rows]: [string, AgendaRow[]]) => (
    <section class="ag-group" aria-label={dayHead(d, today)}>
      <h2 class="ag-day">{dayHead(d, today)}<small>{rows.length}</small></h2>
      {rows.map((r) => row(r, false))}
    </section>
  )
  // Phones read top down: the first day, what's running, then the days after. Laptops put the runs in their own column.
  return (
    <div class="agenda">
      {days[0]?.[0] === from && <div class="ag-first">{group(days[0])}</div>}
      {running.length > 0 && (
        <section class="ag-group ag-running" aria-label="Running now">
          <h2 class="ag-day">{from === today ? 'Running now' : `Running from ${md(from)}`}<small>{running.length}</small></h2>
          {running.map((r) => row(r, true))}
        </section>
      )}
      <div class="ag-later">{days.filter(([d]) => d !== from).map(group)}</div>
    </div>
  )
}

export function ExploreView({ params }: { params: URLSearchParams }) {
  const { items, starred, done, visitedOn, now, canEdit } = useApp()
  const live = currentDay(now)
  const [q, setQ] = useState('')
  const [city, setCity] = useState<City>(() => asCity(params.get('city')) ?? live?.city ?? MAIN_CITY)
  const [tag, setTag] = useState<string | null>(params.get('tag'))
  const [mode, setMode] = useState<Mode>(params.get('mode') === 'events' ? 'events' : 'ideas')
  const [only, setOnly] = useState<'all' | 'starred' | 'new'>('all')
  const [sort, setSort] = useState<Sort>('best')
  const [here, setHere] = useState<GeolocationCoordinates | null>(null)
  const [geoErr, setGeoErr] = useState('')
  const [openNow, setOpenNow] = useState(false)
  const [hood, setHood] = useState('')
  const [bases] = useBases()
  const base = staysNow(now, bases)[city]

  // A link into Explore while it's already open (a tag in an item sheet, say) still applies.
  const query = params.toString()
  useEffect(() => {
    const c = asCity(params.get('city'))
    if (c) { setCity(c); setHood('') }
    if (params.has('tag')) setTag(params.get('tag') || null)
    if (params.has('mode')) setMode(params.get('mode') === 'events' ? 'events' : 'ideas')
  }, [query])

  const today = live && live.city === city ? live.day.date : localParts(now, city).date
  const from = fromDate(city, today)

  const nearMe = () => {
    setSort('near')
    if (here) return
    navigator.geolocation?.getCurrentPosition((p) => { setHere(p.coords); setGeoErr('') },
      () => { setGeoErr('Location unavailable, sorted by best match instead.'); setSort('best') }, { enableHighAccuracy: false, timeout: 10000 })
  }

  const counts = useMemo(() => Object.fromEntries(CITIES.map((c) => [c, items.filter((i) => i.city === c).length])), [items])
  const tags = useMemo(() => CHIP_TAGS.filter((t) => items.some((i) => i.city === city && i.tags.includes(t))), [items, city])
  const hoodList = useMemo(() => {
    const n = new Map<string, number>()
    for (const i of items) if (i.city === city) for (const h of hoods(i)) n.set(h, (n.get(h) ?? 0) + 1)
    return [...n].sort((a, b) => a[0].localeCompare(b[0]))
  }, [items, city])

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase()
    return items.filter((i) => i.city === city && !i.ride && (!tag || hasTag(i, tag)) && (!hood || hoods(i).includes(hood)) &&
      (only === 'all' || (only === 'starred' ? starred.has(i.id) : !visitedOn.has(i.id))) &&
      (!needle || [i.title, i.title_local, i.area, i.summary, ...i.tags].join(' ').toLowerCase().includes(needle)))
  }, [items, city, tag, hood, only, q, starred, visitedOn])

  // Only Open now needs the clock, so the list isn't rebuilt on every 30 s tick otherwise.
  const clock = openNow ? now : null
  const list = useMemo(() => {
    if (mode !== 'ideas') return []
    const prefs = { starred, done }
    const at = sort === 'base' ? base : sort === 'near' && here ? { lat: here.latitude, lon: here.longitude } : undefined
    const dist = (i: Item) => (at && i.lat !== null && i.lon !== null ? distanceM(at.lat, at.lon, i.lat, i.lon) : Infinity)
    return filtered.filter((i) => !clock || isOpenNow(i, clock))
      .map((i) => ({ i, d: dist(i), s: baseScore(i, prefs), over: isOver(i, from) }))
      .sort((a, b) => Number(a.over) - Number(b.over) ||
        (sort === 'near' || sort === 'base' ? a.d - b.d : sort === 'name' ? a.i.title.localeCompare(b.i.title) : b.s - a.s))
  }, [filtered, mode, clock, sort, here, base, starred, done, from])
  const dated = useMemo(() => filtered.filter((i) => i.dates.length > 0), [filtered])
  const coming = useMemo(() => dated.filter((i) => ahead(i, from)), [dated, from])

  const km = (m: number) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`)
  const aside = (i: Item, d: number) => (d !== Infinity ? km(d) : i.dates.length && (i.kind === 'event' || i.only_dates) ? spanLabel(i, from) : undefined)
  const pickCity = (c: City) => { setCity(c); setHood('') }
  const tagChip = (t: string, label: preact.ComponentChildren, color?: string) => (
    <button class={tag === t ? 'chip on' : 'chip'} aria-pressed={tag === t} style={color ? { '--c': color } : undefined}
      onClick={() => setTag(tag === t ? null : t)}>{label}</button>
  )

  return (
    <div class="explore">
      <header class="page-head ex-head">
        <h1 class="page-title">Explore</h1>
        <div class="seg ex-mode" role="group" aria-label="Show">
          <button class={mode === 'ideas' ? 'on' : ''} aria-pressed={mode === 'ideas'} onClick={() => setMode('ideas')}><Icon name="compass" size={16} />Ideas</button>
          <button class={mode === 'events' ? 'on' : ''} aria-pressed={mode === 'events'} onClick={() => setMode('events')}><Icon name="calendar" size={16} />Events</button>
        </div>
      </header>

      <div class="ex-filters">
        <div class="ex-search">
          <input class="search" type="search" placeholder="Search places, events, areas…" value={q}
            onInput={(e) => setQ((e.target as HTMLInputElement).value)} aria-label="Search" />
        </div>
        <div class="seg" role="group" aria-label="City">
          {CITIES.map((c) => (
            <button class={city === c ? 'on' : ''} aria-pressed={city === c} onClick={() => pickCity(c)}>{CITY[c].name} <small>{counts[c]}</small></button>
          ))}
        </div>
        <nav class="ex-tiles" aria-label="Wander">
          <a class="ex-tile" href={live ? '#/nearby' : `#/nearby?city=${city}`}><Icon name="locate" size={22} /><strong>Near me now</strong><span>Open within a walk</span></a>
          <a class="ex-tile" href={live ? '#/nearby?surprise=1' : `#/nearby?surprise=1&city=${city}`}><Icon name="dice" size={22} /><strong>Surprise me</strong><span>One pick nearby</span></a>
        </nav>
        <div class="chips ex-chips" role="group" aria-label="Tags">
          {FANDOM_LABEL && tagChip(FANDOM, <><Icon name="sparkle" size={15} />{FANDOM_LABEL}</>)}
          <button class={tag === null ? 'chip on' : 'chip'} aria-pressed={tag === null} onClick={() => setTag(null)}>All</button>
          {tags.map((t) => tagChip(t, tagLabel(t), tagColor(t)))}
        </div>
        <div class="toolbar ex-tools">
          {mode === 'ideas' && <button class={openNow ? 'chip on' : 'chip'} aria-pressed={openNow} onClick={() => setOpenNow(!openNow)}><Icon name="clock" size={15} />Open now</button>}
          <select value={hood} onChange={(e) => setHood((e.target as HTMLSelectElement).value)} aria-label="Neighbourhood">
            <option value="">All areas</option>
            {hoodList.map(([h, n]) => <option value={h}>{h} ({n})</option>)}
          </select>
          <select value={only} onChange={(e) => setOnly((e.target as HTMLSelectElement).value as typeof only)} aria-label="Show only">
            <option value="all">Everything</option>
            <option value="new">Not been {HISTORY_LABEL ? `in ${HISTORY_LABEL}` : 'before'}</option>
            <option value="starred">Starred</option>
          </select>
          {mode === 'ideas' && (
            <select value={sort} onChange={(e) => { const v = (e.target as HTMLSelectElement).value as Sort; v === 'near' ? nearMe() : setSort(v) }} aria-label="Sort">
              <option value="best">Best match</option>
              <option value="near">Nearest to me</option>
              <option value="base">Nearest to your stay</option>
              <option value="name">A to Z</option>
            </select>
          )}
        </div>
      </div>

      <section class="ex-results" aria-label="Results">
        <p class="ex-count muted" role="status">
          {mode === 'ideas' ? `${list.length} ${list.length === 1 ? 'idea' : 'ideas'}` : `${coming.length} coming up`} in {CITY[city].name}
          {mode === 'ideas' && sort === 'base' && base && <>, from {base.name || base.label}</>}
        </p>
        {geoErr && <p class="muted">{geoErr}</p>}
        {mode === 'ideas' && sort === 'base' && !base && (
          <p class="muted">{canEdit
            ? <>No {CITY[city].name} stay set yet. <a href={`#/nearby?base=edit&city=${city}`}>Set it in Near me</a>.</>
            : `${displayName(GROUP)} hasn't added the ${CITY[city].name} stay yet.`}</p>
        )}
        {mode === 'ideas'
          ? <>
            <div class="cards">{list.map(({ i, d }) => <ItemCard item={i} aside={aside(i, d)} />)}</div>
            {list.length === 0 && <p class="empty">Nothing matches. Clear the search or pick another tag.</p>}
          </>
          : dated.length
            ? <AgendaView list={coming} from={from} today={today} />
            : <p class="empty">No dated events match. Clear the search or pick another tag.</p>}
      </section>
    </div>
  )
}
