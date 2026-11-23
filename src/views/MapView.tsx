import { AttributionControl, GeoJSONSource, GeolocateControl, Map as MLMap, Marker, NavigationControl, Popup, type MapGeoJSONFeature, type MapMouseEvent, type StyleSpecification } from 'maplibre-gl'
import type { FeatureCollection, Point } from 'geojson'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import { setWorkerUrl } from 'maplibre-gl'

// MapLibre 6 finds its worker relative to its own module, which bundling breaks; point at the emitted file.
setWorkerUrl(workerUrl)
import 'maplibre-gl/dist/maplibre-gl.css'
import { render } from 'preact'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { useApp } from '../ctx'
import { CITY, MAIN_CITY, HISTORY_LABEL, TRIP_YEAR } from '../data/trip'
import type { City, Item } from '../data/types'
import { POINTS, VISITED } from '../data/history'
import { addLegLayers, LegKey, setLegs } from '../components/DayLegs'
import { Icon } from '../components/Icon'
import { Lightbox, type Photo } from '../components/Lightbox'
import { toast } from '../components/Toast'
import { staysNow, useBases, type Bases } from '../lib/base'
import { distanceM } from '../lib/geo'
import { useJournal, type JournalEntry } from '../lib/journal'
import { openState } from '../lib/opennow'
import type { DayPlan } from '../lib/plan'
import { useDayLegs, type Pt } from '../lib/roads'
import { CHIP_TAGS, tagColor, tagLabel } from '../lib/tags'
import { useTheme } from '../lib/theme'
import { clock12, currentDay, fmtDate, fmtMin, localParts } from '../lib/time'
import { bounds, buildTrails, trailDays } from '../lib/trails'
import { fmtAt, placeLabel, placePhotos, REGIONS } from './BeenView'
import { CITIES, FANDOM, FANDOM_LABEL, hasTag, spanLabel } from './ExploreView'
import { directionsFor, stayPlace } from './NearbyView'
import '../styles/map.css'

// OpenFreeMap: free vector tiles, no API key. The service worker caches tiles you've viewed.
const STYLE = (dark: boolean) => `https://tiles.openfreemap.org/styles/${dark ? 'dark' : 'liberty'}`
const TILEJSON = 'https://tiles.openfreemap.org/planet'
// Offline with no saved style: a plain background so pins, trails and the day's route still show.
// Labels need the font files, which are there if an earlier visit cached them.
const blank = (dark: boolean): StyleSpecification => ({
  version: 8, glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf', sources: {},
  layers: [{ id: 'bg', type: 'background', paint: { 'background-color': dark ? '#16181c' : '#e9e7e0' } }],
})
const HISTORY = '#d4a72c'
const JOURNAL = '#ff5fa2'
const MINE = '#ffd60a' // your own plans: signal yellow with a dark ring, unlike any tag colour
const TRAILS = buildTrails(POINTS)
const DAYS_2022 = trailDays(POINTS)
const EMPTY: FC = { type: 'FeatureCollection', features: [] }

type FC = FeatureCollection
type Box = [[number, number], [number, number]]
type Peek = { id: string; stop?: number } | { stay: City }
export interface Stop { item: Item; start: number }

/** Pins for the ideas matching a tag (your own plans always show): colour, star and whether it's yours. */
export function itemsFC(items: Item[], tag: string | null, starred: Set<string>): FC {
  return {
    type: 'FeatureCollection',
    features: items.filter((i) => i.lat !== null && i.lon !== null && !i.ride && (i.custom || !tag || hasTag(i, tag))).map((i) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [i.lon!, i.lat!] },
      properties: { id: i.id, title: i.title, color: tagColor(i.tags[0]), star: starred.has(i.id) ? 1 : 0, mine: i.custom ? 1 : 0 },
    })),
  }
}

/** Ideas inside the box (and tag), nearest the centre first, at most `max`. */
export function inView(items: Item[], [[w, s], [e, n]]: Box, [lon, lat]: [number, number], tag: string | null, max = 80): Item[] {
  return items
    .filter((i) => i.lat !== null && i.lon !== null && i.lon >= w && i.lon <= e && i.lat >= s && i.lat <= n && (i.custom || !tag || hasTag(i, tag)))
    .map((i) => ({ i, d: distanceM(lat, lon, i.lat!, i.lon!) }))
    .sort((a, b) => a.d - b.d).slice(0, max).map((x) => x.i)
}

/** The trip city the map is looking at (centre within 120 km), for the city switcher. */
export const nearestCity = (lon: number, lat: number): City | null =>
  CITIES.map((c) => [c, distanceM(lat, lon, CITY[c].lat, CITY[c].lon)] as const).filter(([, m]) => m < 120000).sort((a, b) => a[1] - b[1])[0]?.[0] ?? null

/** A day's planned ideas that have a place, in time order: the numbered stops of the Today layer. Airport lounges aren't stops in town. */
export const dayStops = (plan?: DayPlan): Stop[] =>
  (plan?.entries ?? []).filter((e) => e.kind === 'item' && e.item && !e.item.flight && e.item.lat !== null && e.item.lon !== null)
    .sort((a, b) => a.start - b.start).map((e) => ({ item: e.item!, start: e.start }))

let warmed = false
/** Once per visit when online: fetch both styles, their sprites and the TileJSON so the service worker has them offline. */
function warm() {
  if (warmed || !navigator.onLine) return
  warmed = true
  const get = (u: string) => fetch(u).catch(() => null)
  get(TILEJSON)
  for (const dark of [true, false]) {
    get(STYLE(dark)).then((r) => r?.json()).then((s) => {
      const sprites: string[] = typeof s?.sprite === 'string' ? [s.sprite] : Array.isArray(s?.sprite) ? s.sprite.map((x: { url: string }) => x.url) : []
      for (const sp of sprites) for (const ext of ['.json', '.png', '@2x.json', '@2x.png']) get(sp + ext)
    }).catch(() => {})
  }
}

/** Our sources and layers, added again after every style load (a theme switch replaces the style). */
function install(m: MLMap, dark: boolean) {
  m.addSource('hist-trail', { type: 'geojson', data: TRAILS })
  m.addSource('hist-points', { type: 'geojson', data: {
    type: 'FeatureCollection', features: POINTS.map((p) => ({ type: 'Feature', properties: { day: p.t.slice(0, 10) }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } })),
  } })
  m.addSource('hist-places', { type: 'geojson', data: {
    type: 'FeatureCollection', features: VISITED.map((p, i) => ({ type: 'Feature', properties: { idx: i, day: p.day }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } })),
  } })
  for (const id of ['items', 'journal']) m.addSource(id, { type: 'geojson', data: EMPTY })

  const none = 'none' as const
  const zoomed = (a: number, b: number) => ['interpolate', ['linear'], ['zoom'], 10, a, 16, b] as never
  m.addLayer({ id: 'hist-trail', type: 'line', source: 'hist-trail', layout: { visibility: none, 'line-join': 'round', 'line-cap': 'round' },
    paint: { 'line-color': ['get', 'color'], 'line-width': zoomed(2, 4), 'line-opacity': 0.85 } })
  m.addLayer({ id: 'hist-points', type: 'circle', source: 'hist-points', layout: { visibility: none },
    paint: { 'circle-radius': zoomed(1.5, 4), 'circle-color': HISTORY, 'circle-opacity': 0.55 } })
  m.addLayer({ id: 'hist-places', type: 'circle', source: 'hist-places', layout: { visibility: none },
    paint: { 'circle-radius': zoomed(3, 9), 'circle-color': 'transparent', 'circle-stroke-color': HISTORY, 'circle-stroke-width': 2 } })
  addLegLayers(m) // the Today layer's legs, between the 2022 trail and the pins
  m.addLayer({ id: 'items', type: 'circle', source: 'items', filter: ['!=', ['get', 'mine'], 1],
    paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, ['+', 4, ['*', 2, ['get', 'star']]], 15, ['+', 9, ['*', 3, ['get', 'star']]]],
      'circle-color': ['get', 'color'], 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 } })
  m.addLayer({ id: 'mine', type: 'circle', source: 'items', filter: ['==', ['get', 'mine'], 1],
    paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 7, 15, 12], 'circle-color': MINE, 'circle-stroke-color': '#121212', 'circle-stroke-width': 3 } })
  m.addLayer({ id: 'mine-dot', type: 'circle', source: 'items', filter: ['==', ['get', 'mine'], 1],
    paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 2, 15, 3.5], 'circle-color': '#121212' } })
  m.addLayer({ id: 'item-labels', type: 'symbol', source: 'items', minzoom: 13,
    layout: { 'text-field': ['get', 'title'], 'text-size': 12, 'text-offset': [0, 1.2], 'text-anchor': 'top', 'text-optional': true, 'text-font': ['Noto Sans Regular'] },
    paint: { 'text-color': dark ? '#eef0f2' : '#121316', 'text-halo-color': dark ? '#0b0c0e' : '#ffffff', 'text-halo-width': 1.5 } })
  m.addLayer({ id: 'journal', type: 'circle', source: 'journal', layout: { visibility: none },
    paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 5, 15, 10], 'circle-color': JOURNAL, 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 } })
}

/** The map once our layers are on its style; between a style swap and its load they are not. */
const withLayers = (m: MLMap | null) => (m?.getLayer('items') ? m : null)

/** A popup element with text set safely (labels and notes are never parsed as HTML). */
const node = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') =>
  Object.assign(document.createElement(tag), { className: cls, textContent: text })

const journalFC = (entries: JournalEntry[]): FC => ({
  type: 'FeatureCollection',
  features: entries.filter((e) => e.lat !== undefined && e.lon !== undefined).map((e) => ({
    type: 'Feature', properties: { id: e.id }, geometry: { type: 'Point', coordinates: [e.lon!, e.lat!] },
  })),
})

/** The small card a tapped pin opens: what it is, whether it's open, Directions and Details. */
function PeekCard({ peek, stops, bases, onClose }: { peek: Peek; stops: Stop[]; bases: Bases; onClose: () => void }) {
  const { byId, openItem, now } = useApp()
  let eyebrow: string, title: string, sub: string, go: { href: string; label: string }, color: string
  let details: preact.ComponentChildren
  if ('stay' in peek) {
    const b = bases[peek.stay]
    if (!b) return null
    eyebrow = `Your ${CITY[peek.stay].name} stay`
    title = b.name || b.label
    sub = b.address_local || b.name_local || ''
    go = directionsFor(stayPlace(b), peek.stay)
    color = 'var(--live)'
    details = <a class="btn" href={`#/nearby?base=edit&city=${peek.stay}`}><Icon name="bed" size={18} />Stay</a>
  } else {
    const item = byId.get(peek.id)
    if (!item) return null
    const stop = peek.stop ? stops[peek.stop - 1] : undefined
    const dated = item.dates.length > 0 && (item.kind === 'event' || item.only_dates)
    const open = { yes: 'Open now', no: 'Closed now', maybe: '' }[openState(item, now)]
    eyebrow = [stop ? `Stop ${peek.stop} · ${fmtMin(stop.start)}` : item.custom ? 'Your plan' : tagLabel(item.tags[0] ?? ''),
      dated ? spanLabel(item, localParts(now, item.city).date) : open].filter(Boolean).join(' · ')
    title = item.title
    sub = [item.area, item.price].filter(Boolean).join(' · ')
    go = directionsFor(item, item.city)
    color = item.custom ? MINE : tagColor(item.tags[0])
    details = <button class="btn" onClick={() => openItem(item.id)}><Icon name="info" size={18} />Details</button>
  }
  return (
    <section class="peek" style={{ '--c': color }} aria-label={title} aria-live="polite">
      <div class="peek-head">
        <div class="peek-text">
          {eyebrow && <div class="eyebrow">{eyebrow}</div>}
          <h2>{title}</h2>
          {sub && <div class="peek-sub">{sub}</div>}
        </div>
        <button class="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" /></button>
      </div>
      <div class="peek-actions">
        <a class="btn primary" href={go.href} target="_blank" rel="noopener"><Icon name="route" size={18} />{go.label}</a>
        {details}
      </div>
    </section>
  )
}

export default function MapView({ params }: { params: URLSearchParams }) {
  const { items, byId, plans, starred, openItem, now, wide } = useApp()
  const [, theme] = useTheme()
  const dark = theme === 'dark'
  const darkRef = useRef(dark)
  darkRef.current = dark
  const wideRef = useRef(wide)
  wideRef.current = wide
  const byIdRef = useRef(byId) // map handlers outlive renders; custom plans added meanwhile must still resolve
  byIdRef.current = byId
  const el = useRef<HTMLDivElement>(null)
  const map = useRef<MLMap | null>(null)
  // Bumps after every style load, so the effects below re-apply data and visibility to the fresh layers.
  const [gen, setGen] = useState(0)
  const ready = gen > 0
  const styleOk = useRef(false) // the requested style has loaded
  const onBlank = useRef(false)
  const [offline, setOffline] = useState(false)
  const [history, setHistory] = useState(params.get('history') === '1')
  const [day, setDay] = useState(params.get('day') ?? '')
  // ?region= from the Been tab: show only that region's 2022 days (unless one day is picked).
  const region = REGIONS.find((r) => r.key === params.get('region'))
  const regionDays = region ? [...new Set(VISITED.filter(region.match).map((p) => p.day))] : null
  const histFilter = (d: string) => (d ? ['==', ['get', 'day'], d] : regionDays ? ['in', ['get', 'day'], ['literal', regionDays]] : null)
  const journal = useJournal()
  const journalRef = useRef(journal)
  journalRef.current = journal
  const located = journal.filter((e) => e.lat !== undefined).length
  const [showJournal, setShowJournal] = useState(true)
  const [lightbox, setLightbox] = useState<{ photos: Photo[]; start: number } | null>(null)
  const [tag, setTag] = useState<string | null>(params.get('tag'))
  const [saved] = useBases()
  // The pins redraw when `bases` changes, so keep the same object until a stay actually changes.
  const fresh = staysNow(now, saved), staysKey = JSON.stringify(fresh)
  const bases = useMemo(() => fresh, [staysKey])
  const live = currentDay(now)
  const today = live?.day.date
  const stops = useMemo(() => dayStops(today ? plans.get(today) : undefined), [plans, today])
  const home = live && bases[live.day.city]
  const homePt: Pt[] = home ? [[home.lon, home.lat]] : [] // the day starts and ends where you sleep
  // Only the legs the timeline has: no Leave row on a landing day, no Back row when the day ends elsewhere.
  const has = (key: string) => !!(today && plans.get(today)?.entries.some((e) => e.key === key))
  const legs = useDayLegs(live?.city, [...(has('home-leave') ? homePt : []), ...stops.map((s): Pt => [s.item.lon!, s.item.lat!]), ...(has('home-back') ? homePt : [])])
  const [todayWanted, setTodayOn] = useState(params.get('layer') === 'today')
  const todayOn = todayWanted && stops.length > 0 // a day with nothing placed (a flight day) has no layer to show
  const [peek, setPeek] = useState<Peek | null>(null)
  const [view, setView] = useState<{ box: Box; center: [number, number] } | null>(null)
  const [near, setNear] = useState<City | null>(null)

  const pad = () => (wideRef.current ? { top: 150, bottom: 60, left: 60, right: 80 } : { top: 130, bottom: 170, left: 40, right: 70 })
  const fitToday = (m: MLMap, animate = true) => {
    const b = bounds([...stops.map((s) => ({ lat: s.item.lat!, lon: s.item.lon! })), ...(home ? [home] : [])])
    if (b) m.fitBounds(b, { padding: pad(), maxZoom: 15, animate })
  }
  // No style (offline and never cached, or a network that never answers): fall back to the blank one.
  const styleTimer = useRef(0)
  const fallback = (m: MLMap) => { if (!styleOk.current && !onBlank.current) showStyle(m, true) }
  const showStyle = (m: MLMap, useBlank: boolean) => {
    onBlank.current = useBlank
    styleOk.current = false
    setOffline(useBlank)
    clearTimeout(styleTimer.current)
    if (!useBlank) styleTimer.current = window.setTimeout(() => fallback(m), 12000)
    m.setStyle(useBlank ? blank(darkRef.current) : STYLE(darkRef.current), { diff: false })
  }

  useEffect(() => {
    const city: City = live?.city ?? MAIN_CITY
    const focus = params.get('focus') && items.find((i) => i.id === params.get('focus'))
    const lat = Number(params.get('lat')), lon = Number(params.get('lon'))
    const center: [number, number] = focus && focus.lon !== null ? [focus.lon, focus.lat!]
      : lat && lon ? [lon, lat] : [CITY[city].lon, CITY[city].lat]

    const regionBox = region && !focus && !lat ? bounds(VISITED.filter(region.match)) : null
    const m = new MLMap({
      container: el.current!, style: STYLE(dark), center, zoom: focus || lat ? 15 : 11.5,
      ...(regionBox && { bounds: regionBox, fitBoundsOptions: { padding: { top: 150, bottom: 60, left: 40, right: 70 }, maxZoom: 13 } }),
      attributionControl: false, maxPitch: 60,
    })
    map.current = m
    m.addControl(new NavigationControl({ showZoom: wide, showCompass: true }), 'top-right')
    m.addControl(new GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: true, showAccuracyCircle: true }), 'top-right')
    m.addControl(new AttributionControl({ compact: true }), wide ? 'bottom-right' : 'bottom-left')

    m.on('error', () => fallback(m))
    styleTimer.current = window.setTimeout(() => fallback(m), 12000)
    const retry = () => onBlank.current && showStyle(m, false)
    addEventListener('online', retry)

    const moved = () => {
      const c = m.getCenter()
      setNear(nearestCity(c.lng, c.lat))
      if (wideRef.current) setView({ box: m.getBounds().toArray() as Box, center: [c.lng, c.lat] })
    }
    let first = true
    m.on('style.load', () => {
      styleOk.current = true
      install(m, darkRef.current)
      setGen((g) => g + 1)
      if (!onBlank.current) warm()
      if (first && todayOn && !focus && !lat) fitToday(m, false)
      first = false
      moved()
    })
    m.on('moveend', moved)

    // Tap targets bigger than the dots: the nearest pin within 16 px.
    m.on('click', (e: MapMouseEvent) => {
      if ((e.originalEvent.target as HTMLElement).closest?.('.maplibregl-marker') || !withLayers(m)) return
      const { x, y } = e.point, r = 16
      let best: MapGeoJSONFeature | undefined, bestD = Infinity
      for (const f of m.queryRenderedFeatures([[x - r, y - r], [x + r, y + r]], { layers: ['mine', 'items', 'journal', 'hist-places'] })) {
        const p = m.project((f.geometry as Point).coordinates as [number, number])
        const d = (p.x - x) ** 2 + (p.y - y) ** 2
        if (d < bestD) { bestD = d; best = f }
      }
      if (!best) return setPeek(null)
      const layer = best.layer.id
      if (layer === 'items' || layer === 'mine') return setPeek({ id: best.properties.id })
      setPeek(null)
      const at = (best.geometry as Point).coordinates as [number, number]
      const popup = (box: HTMLElement) => new Popup({ closeButton: false, offset: 8, maxWidth: '260px' }).setLngLat(at).setDOMContent(box).addTo(m)
      if (layer === 'hist-places') {
        const p = VISITED[best.properties.idx as number]
        if (!p) return
        const box = node('div', 'mem-pop')
        box.append(node('strong', '', placeLabel(p)), node('div', 'muted', `${fmtDate(p.day)}, ${p.day.slice(0, 4)} ${clock12(p.start.slice(11, 16))} · ${p.count} photo${p.count > 1 ? 's' : ''}`))
        const photos = placePhotos(p)
        if (photos.length) {
          const strip = node('div', 'thumbs')
          photos.forEach((ph, i) => {
            const b = node('button')
            b.type = 'button'
            b.setAttribute('aria-label', `Photo ${i + 1} of ${photos.length}`)
            b.onclick = () => setLightbox({ photos, start: i })
            b.append(Object.assign(new Image(64, 64), { src: ph.src, alt: '', decoding: 'async' }))
            strip.append(b)
          })
          box.append(strip)
        }
        popup(box)
      } else {
        const j = journalRef.current.find((x) => x.id === best.properties.id)
        if (!j) return
        const box = node('div', 'mem-pop')
        box.append(node('strong', '', j.title), node('div', 'muted', fmtAt(j.at) + (j.rating ? ` · ${'★'.repeat(j.rating)}` : '')))
        if (j.note) box.append(node('p', 'jnote', j.note.length > 160 ? j.note.slice(0, 157) + '...' : j.note))
        if (j.itemId && byIdRef.current.has(j.itemId)) {
          const b = node('button', 'btn', 'Details')
          b.onclick = () => openItem(j.itemId!)
          box.append(b)
        }
        popup(box)
      }
    })
    for (const l of ['items', 'mine', 'hist-places', 'journal']) {
      m.on('mouseenter', l, () => (m.getCanvas().style.cursor = 'pointer'))
      m.on('mouseleave', l, () => (m.getCanvas().style.cursor = ''))
    }

    if (focus) {
      // Consume ?focus= so Back or a re-render doesn't reopen it; the pin's peek card shows instead of the sheet.
      const rest = new URLSearchParams(params)
      rest.delete('focus')
      window.history.replaceState(null, '', '#/map' + (rest.size ? '?' + rest : ''))
      setPeek({ id: focus.id })
    }
    const onFocus = (e: Event) => {
      const it = byIdRef.current.get((e as CustomEvent<string>).detail)
      if (!it || it.lon === null) return
      m.flyTo({ center: [it.lon, it.lat!], zoom: Math.max(m.getZoom(), 15) })
      setPeek({ id: it.id })
    }
    addEventListener('trip:focus', onFocus)
    return () => {
      clearTimeout(styleTimer.current)
      removeEventListener('online', retry)
      removeEventListener('trip:focus', onFocus)
      m.remove()
      map.current = null
    }
  }, [])

  // The style follows the app theme (Kit > Display or the phone), not just the media query.
  const shownDark = useRef(dark)
  useEffect(() => {
    if (!map.current || shownDark.current === dark) return
    shownDark.current = dark
    showStyle(map.current, onBlank.current)
  }, [dark])

  const fc = useMemo(() => itemsFC(items, tag, starred), [items, tag, starred])
  useEffect(() => { (withLayers(map.current)?.getSource('items') as GeoJSONSource | undefined)?.setData(fc) }, [fc, gen])

  useEffect(() => {
    const m = withLayers(map.current)
    if (!m) return
    for (const l of ['hist-trail', 'hist-points', 'hist-places']) {
      m.setLayoutProperty(l, 'visibility', history ? 'visible' : 'none')
      m.setFilter(l, histFilter(day) as never)
    }
  }, [history, day, gen])

  useEffect(() => {
    const m = withLayers(map.current)
    if (!m) return
    m.setLayoutProperty('journal', 'visibility', showJournal ? 'visible' : 'none')
    ;(m.getSource('journal') as GeoJSONSource).setData(journalFC(journal))
  }, [journal, showJournal, gen])

  useEffect(() => {
    const m = withLayers(map.current)
    if (!m) return
    setLegs(m, todayOn ? legs : [], darkRef.current)
    // Your day's stops stand out; the other ideas stay visible but quiet.
    m.setPaintProperty('items', 'circle-opacity', todayOn ? 0.4 : 1)
    m.setPaintProperty('items', 'circle-stroke-opacity', todayOn ? 0.4 : 1)
  }, [todayOn, legs, gen])

  // Numbered stops and your stays as real buttons (they don't depend on the style, so they survive theme swaps).
  useEffect(() => {
    const m = map.current
    if (!m || !ready) return
    const made: Marker[] = []
    const add = (lon: number, lat: number, cls: string, label: string, content: preact.ComponentChild, onClick: () => void) => {
      const b = document.createElement('button')
      b.type = 'button'
      b.className = cls
      b.setAttribute('aria-label', label)
      b.title = label
      render(content, b)
      b.addEventListener('click', (e) => { e.stopPropagation(); onClick() })
      made.push(new Marker({ element: b }).setLngLat([lon, lat]).addTo(m))
    }
    for (const c of CITIES) {
      const b = bases[c]
      if (b) add(b.lon, b.lat, 'pin-stay', `Your ${CITY[c].name} stay: ${b.name || b.label}`, <Icon name="bed" size={16} />, () => setPeek({ stay: c }))
    }
    if (todayOn) stops.forEach((s, i) => add(s.item.lon!, s.item.lat!, 'pin-stop', `Stop ${i + 1}: ${s.item.title}`, <span class="num">{i + 1}</span>, () => setPeek({ id: s.item.id, stop: i + 1 })))
    return () => made.forEach((mk) => mk.remove())
  }, [todayOn, stops, bases, ready])

  useEffect(() => {
    if (!peek) return
    const key = (e: KeyboardEvent) => e.key === 'Escape' && !document.querySelector('.sheet-backdrop') && setPeek(null)
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [peek])

  const list = useMemo(() => (wide && view ? inView(items, view.box, view.center, tag) : []), [wide, view, items, tag])

  const pickDay = (d: string) => {
    setDay(d)
    const b = bounds(d ? POINTS.filter((p) => p.t.startsWith(d)) : [])
    if (b) map.current?.fitBounds(b, { padding: pad(), maxZoom: 15 })
  }
  const fly = (c: City) => map.current?.flyTo({ center: [CITY[c].lon, CITY[c].lat], zoom: 11.5 })
  const flyTo = (it: Item, stop?: number) => {
    if (it.lon !== null) map.current?.flyTo({ center: [it.lon, it.lat!], zoom: Math.max(map.current.getZoom(), 15) })
    setPeek({ id: it.id, stop })
  }
  const toggleToday = () => {
    setTodayOn(!todayOn)
    if (!todayOn && map.current) fitToday(map.current)
  }

  const [saving, setSaving] = useState('')
  const saveArea = async () => {
    const m = map.current
    const template = (m?.getSource('openmaptiles') as { tiles?: string[] } | undefined)?.tiles?.[0]
    if (!m || !template) return toast(offline ? 'Connect to the internet to save this area.' : 'The map is still loading. Try again in a moment.')
    const urls = tileUrls(template, m.getBounds().toArray() as Box, Math.floor(m.getZoom()))
    let done = 0, failed = 0
    setSaving(`0 / ${urls.length}`)
    const queue = [...urls]
    // The service worker caches every tile fetched here, so this area works offline later.
    await Promise.all(Array.from({ length: 6 }, async () => {
      for (let u = queue.shift(); u; u = queue.shift()) {
        try { (await fetch(u)).ok || failed++ } catch { failed++ }
        if (++done % 25 === 0) setSaving(`${done} / ${urls.length}`)
      }
    }))
    setSaving('')
    toast(failed ? `Saved ${done - failed} map tiles, ${failed} failed (offline?)` : `Saved ${done} map tiles for offline use`)
  }

  const peekedId = peek && 'id' in peek ? peek.id : null
  const save = (
    <button class="btn map-save" onClick={saveArea} disabled={!!saving} title="Download this area for offline use">
      <Icon path="M12 3v12M7 10l5 5 5-5M5 21h14" size={18} />{saving ? `Saving ${saving}` : 'Save area'}
    </button>
  )
  const tagChips = (
    <div class="chips map-tags" role="group" aria-label="Tags">
      <button class={tag === null ? 'chip on' : 'chip'} aria-pressed={tag === null} onClick={() => setTag(null)}>All</button>
      {FANDOM_LABEL && <button class={tag === FANDOM ? 'chip on' : 'chip'} aria-pressed={tag === FANDOM} onClick={() => setTag(tag === FANDOM ? null : FANDOM)}><Icon name="sparkle" size={15} />{FANDOM_LABEL}</button>}
      {CHIP_TAGS.map((t) => (
        <button class={tag === t ? 'chip on' : 'chip'} aria-pressed={tag === t} style={{ '--c': tagColor(t) }} onClick={() => setTag(tag === t ? null : t)}>{tagLabel(t)}</button>
      ))}
    </div>
  )
  const layers = (
    <div class="map-layers" role="group" aria-label="Layers">
      {stops.length > 0 && <button class={todayOn ? 'chip on' : 'chip'} aria-pressed={todayOn} onClick={toggleToday}><Icon name="today" size={16} />Today</button>}
      <button class={history ? 'chip on l-2022' : 'chip'} aria-pressed={history} onClick={() => setHistory(!history)}><Icon name="layers" size={16} />{HISTORY_LABEL || 'Before'}</button>
      {located > 0 && <button class={showJournal ? 'chip on l-2026' : 'chip'} aria-pressed={showJournal} onClick={() => setShowJournal(!showJournal)}><Icon name="pin" size={16} />{TRIP_YEAR}</button>}
      {history && (
        <select class="map-day" aria-label="Earlier trip day" value={day} onChange={(e) => pickDay(e.currentTarget.value)}>
          <option value="">All days</option>
          {DAYS_2022.map((d) => <option value={d}>{fmtDate(d)}, {d.slice(0, 4)}</option>)}
        </select>
      )}
    </div>
  )
  const row = (it: Item, stop?: Stop, n?: number) => (
    <li>
      <button class={peekedId === it.id ? 'map-row on' : 'map-row'} style={{ '--c': it.custom ? MINE : tagColor(it.tags[0]) }} onClick={() => flyTo(it, n)}>
        {n ? <span class="map-num num">{n}</span> : <span class="map-dot" aria-hidden="true" />}
        <span class="map-row-text">
          <span class="map-row-title">{it.title}</span>
          <span class="map-row-sub">{[stop && fmtMin(stop.start), it.custom ? 'Your plan' : it.area].filter(Boolean).join(' · ')}</span>
        </span>
      </button>
    </li>
  )

  return (
    <div class={wide ? 'mapwrap wide' : 'mapwrap'}>
      <h1 class="sr-only">Map</h1>
      {wide && (
        <aside class="map-panel" aria-label="Ideas on the map">
          {todayOn && stops.length > 0 && <>
            <h2 class="section">Today's stops <small>{stops.length}</small></h2>
            <ol class="map-list">{stops.map((s, i) => row(s.item, s, i + 1))}</ol>
          </>}
          <h2 class="section">In view <small>{list.length >= 80 ? '80 nearest' : list.length}</small></h2>
          {list.length ? <ul class="map-list">{list.map((it) => row(it))}</ul> : <p class="muted map-none">No ideas here{tag ? ' with that tag' : ''}. Zoom out or pick a city.</p>}
        </aside>
      )}
      <div ref={el} class="map" role="region" aria-label="Map of ideas and places you've been" />
      <div class="map-top">
        <div class="map-row1">
          <div class="seg map-cities" role="group" aria-label="Go to city">
            {CITIES.map((c) => <button class={near === c ? 'on' : ''} aria-current={near === c ? 'location' : undefined} onClick={() => fly(c)}>{CITY[c].name}</button>)}
          </div>
          {wide && layers}
          {wide && save}
        </div>
        {!wide && layers}
        {wide && tagChips}
        {offline && (
          <div class="map-note" role="status">
            <Icon name="offline" size={16} />Offline map: pins only
            <button class="btn sm" onClick={() => map.current && showStyle(map.current, false)}>Retry</button>
          </div>
        )}
      </div>
      <div class="map-bottom">
        {todayOn && !peek && <LegKey legs={legs} dark={dark} />}
        {peek && <PeekCard peek={peek} stops={stops} bases={bases} onClose={() => setPeek(null)} />}
        {!wide && !peek && save}
        {!wide && tagChips}
      </div>
      {lightbox && <Lightbox photos={lightbox.photos} start={lightbox.start} onClose={() => setLightbox(null)} />}
    </div>
  )
}

const MAX_TILES = 2500
const MAX_ZOOM = 14 // OpenFreeMap's deepest vector tiles; the map overzooms past this

/** Tile URLs covering the bounds from zoom `z0` down to street level, capped at MAX_TILES. */
export function tileUrls(template: string, [[w, s], [e, n]]: [[number, number], [number, number]], z0: number) {
  const x = (lon: number, z: number) => Math.floor(((lon + 180) / 360) * 2 ** z)
  const y = (lat: number, z: number) => {
    const r = (Math.max(-85, Math.min(85, lat)) * Math.PI) / 180
    return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z)
  }
  const out: string[] = []
  for (let z = Math.max(0, Math.min(z0, MAX_ZOOM)); z <= MAX_ZOOM; z++) {
    const layer: string[] = []
    for (let tx = x(w, z); tx <= x(e, z); tx++)
      for (let ty = y(n, z); ty <= y(s, z); ty++)
        layer.push(template.replace('{z}', String(z)).replace('{x}', String(tx)).replace('{y}', String(ty)))
    if (out.length + layer.length > MAX_TILES) break
    out.push(...layer)
  }
  return out
}
