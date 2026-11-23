import type { Map as MLMap, Marker, StyleSpecification } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import { useEffect, useRef, useState } from 'preact/hooks'
import { useApp } from '../ctx'
import { CITY } from '../data/trip'
import type { City, Item } from '../data/types'
import type { Base } from '../lib/base'
import { useDayLegs, type Leg, type Pt } from '../lib/roads'
import { tagColor } from '../lib/tags'
import { useTheme } from '../lib/theme'
import { addLegLayers, LegKey, setLegs } from './DayLegs'

// The day's stops on a small map beside the timeline (laptops only). MapLibre is the heaviest
// dependency, so it is imported here on first use and shares its chunk with the Map tab.

export interface Stop { n: number; item: Item }
type Lib = typeof import('maplibre-gl')

const STYLE = (theme: 'dark' | 'light') => `https://tiles.openfreemap.org/styles/${theme === 'dark' ? 'dark' : 'liberty'}`
const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim()

/** The theme's map style, or a plain background when it can't be fetched (offline), so the pins still show. */
async function loadStyle(theme: 'dark' | 'light'): Promise<StyleSpecification | string> {
  try {
    const r = await fetch(STYLE(theme))
    if (r.ok) return await r.json()
  } catch { /* offline and never cached */ }
  return { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': css('--bg3') || '#1d2025' } }] }
}

const hasPos = (it: Item) => it.lat !== null && it.lon !== null

/** One pin for the stops at a spot: two at the same place (check-in and dinner at the hotel) share it as "5·7". */
function pinEl(here: Stop[], open: (id: string) => void) {
  const s = here[0], many = here.length > 1
  const b = Object.assign(document.createElement('button'), { type: 'button', className: many ? 'dm-pin many' : 'dm-pin', textContent: here.map((x) => x.n).join('·') })
  b.style.setProperty('--c', tagColor(s.item.tags[0]))
  b.setAttribute('aria-label', many ? `Stops ${here.map((x) => `${x.n}: ${x.item.title}`).join(', ')}` : `Stop ${s.n}: ${s.item.title}`)
  b.onclick = () => open(s.item.id)
  return b
}

function baseEl(base: Base) {
  const d = Object.assign(document.createElement('div'), { className: 'dm-base', title: base.name ?? base.label })
  d.setAttribute('role', 'img')
  d.setAttribute('aria-label', `Where you're staying: ${base.name ?? base.label}`)
  // Static markup (the bed icon), no user text.
  d.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 4v16M2 8h18a2 2 0 0 1 2 2v10M2 17h20M6 8v9"/></svg>'
  return d
}

/** `from` and `to`: where the day's first leg starts and its last ends, when the timeline has them (no hotel legs on a landing day). */
export function DayMap({ city, stops, base, from, to }: { city: City; stops: Stop[]; base?: Base; from?: Base; to?: Base }) {
  const { openItem } = useApp()
  const [, theme] = useTheme()
  const el = useRef<HTMLDivElement>(null)
  const lib = useRef<Lib | null>(null)
  const map = useRef<MLMap | null>(null)
  const styled = useRef(false) // the legs' layers can only be added once a style has loaded
  const legs = useRef<Leg[]>([])
  const dark = useRef(theme === 'dark')
  dark.current = theme === 'dark'
  const markers = useRef<Marker[]>([])
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')

  const drawLegs = () => {
    const m = map.current
    if (!m || !styled.current) return
    if (!m.getSource('legs')) addLegLayers(m)
    setLegs(m, legs.current, dark.current)
  }

  useEffect(() => {
    let gone = false
    Promise.all([import('maplibre-gl'), import('maplibre-gl/dist/maplibre-gl.css'), loadStyle(theme)]).then(([ml, , style]) => {
      if (gone || !el.current) return
      ml.setWorkerUrl(workerUrl)
      const m = new ml.Map({ container: el.current, style, center: [CITY[city].lon, CITY[city].lat], zoom: 11,
        attributionControl: { compact: true }, cooperativeGestures: true, maxPitch: 0 })
      m.on('error', () => { /* missing tiles offline are expected; keep the console quiet */ })
      m.on('style.load', () => { styled.current = true; drawLegs() })
      // The credits open by default and cover the bottom of this small map, where the hotel's stops
      // often sit (Waikiki below Round Top); fold them to their (i) button, which still shows them.
      m.once('idle', () => {
        const credits = m.getContainer().querySelector('.maplibregl-ctrl-attrib')
        credits?.removeAttribute('open'); credits?.classList.remove('maplibregl-compact-show')
      })
      m.addControl(new ml.NavigationControl({ showCompass: false }), 'top-right')
      lib.current = ml
      map.current = m
      setState('ready')
    }).catch(() => { if (!gone) setState('failed') }) // offline before the map chunk was cached, or no WebGL
    return () => { gone = true; map.current?.remove(); map.current = null }
  }, [])

  // Theme switch: swap the style; the legs come back on style.load, markers are DOM and stay.
  const firstTheme = useRef(theme)
  useEffect(() => {
    if (state !== 'ready' || theme === firstTheme.current) return
    firstTheme.current = theme
    let gone = false
    loadStyle(theme).then((s) => {
      if (gone || !map.current) return
      styled.current = false
      map.current.setStyle(s, { diff: false })
    })
    return () => { gone = true }
  }, [theme, state])

  const key = stops.map((s) => s.item.id).join() + (base ? `|${base.lat},${base.lon}` : '')
  const placed = stops.filter((s) => hasPos(s.item))
  // The legs run from where you set off and back to where you sleep, as the timeline's Leave and Back rows do.
  const pt = (b?: Base): Pt[] => (b ? [[b.lon, b.lat]] : [])
  const shown = useDayLegs(city, [...pt(from), ...placed.map((s): Pt => [s.item.lon!, s.item.lat!]), ...pt(to)])
  useEffect(() => {
    const m = map.current, ml = lib.current
    if (state !== 'ready' || !m || !ml) return
    markers.current.forEach((x) => x.remove())
    const spots = new Map<string, Stop[]>()
    for (const s of placed) spots.set(`${s.item.lat},${s.item.lon}`, [...(spots.get(`${s.item.lat},${s.item.lon}`) ?? []), s])
    // The stay first, so a stop at the hotel draws on top of its bed icon.
    markers.current = base ? [new ml.Marker({ element: baseEl(base) }).setLngLat([base.lon, base.lat]).addTo(m)] : []
    for (const here of spots.values()) markers.current.push(new ml.Marker({ element: pinEl(here, openItem) }).setLngLat([here[0].item.lon!, here[0].item.lat!]).addTo(m))
    const pts: Pt[] = [...placed.map((s): Pt => [s.item.lon!, s.item.lat!]), ...(base ? [[base.lon, base.lat] as Pt] : [])]
    if (!pts.length) m.jumpTo({ center: [CITY[city].lon, CITY[city].lat], zoom: 11 })
    else m.fitBounds(pts.reduce((b, p) => b.extend(p), new ml.LngLatBounds(pts[0], pts[0])), { padding: 48, maxZoom: 15, duration: 0 })
  }, [state, key])

  // The legs between the stops: straight at first, then along the rails, streets and roads (lib/roads.ts).
  useEffect(() => {
    if (state !== 'ready') return
    legs.current = shown
    drawLegs()
  }, [state, shown])

  return (
    <>
      <div class="daymap">
        <div ref={el} class="dm-canvas" role="region" aria-label="Map of the day's stops" />
        {state === 'failed' && <p class="dm-off">The map needs a connection the first time. The plan works without it.</p>}
      </div>
      {state === 'ready' && <LegKey legs={shown} dark={theme === 'dark'} />}
    </>
  )
}
