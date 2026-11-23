import type { FeatureCollection } from 'geojson'
import type { GeoJSONSource, Map as MLMap } from 'maplibre-gl'
import type { Leg } from '../lib/roads'
import '../styles/legs.css'

// The day's legs (lib/roads.ts) on a MapLibre map, for the day map beside the timeline and the Map
// tab's Today layer: each train line in its own colour over a casing, walks dashed in the one colour no
// line has (near white on the dark map, ink on the light one), drives in the app's yellow, chevrons
// along every leg pointing to the next stop, and a key naming the lines. A theme switch replaces the
// style and everything on it, so the maps call addLegLayers again on every style.load.

const ACCENT = { dark: '#ffd60a', light: '#8a6b00' } // drives and train legs with no route, as the day route always was
const WALK = { dark: '#f4f6f8', light: '#262b33' }
const CASING = { dark: '#0b0c0e', light: '#ffffff' }
const ARROW = 'leg-arrow'
const EMPTY: FeatureCollection = { type: 'FeatureCollection', features: [] }

const tone = (dark: boolean) => (dark ? 'dark' : 'light')
const colorOf = (l: Leg, dark: boolean) => (l.mode === 'walk' ? WALK[tone(dark)] : l.color ?? ACCENT[tone(dark)])
const nameOf = (l: Leg) => (l.mode === 'walk' ? 'Walk' : l.mode === 'drive' ? 'Drive' : l.name ?? 'Train')

/** A white chevron with a dark edge, pointing along the line (MapLibre turns line symbols to follow it). */
function arrow() {
  const c = document.createElement('canvas')
  c.width = c.height = 24
  const g = c.getContext('2d')!
  g.lineCap = g.lineJoin = 'round'
  g.beginPath(); g.moveTo(8, 5); g.lineTo(15, 12); g.lineTo(8, 19)
  g.strokeStyle = '#0b0c0e'; g.lineWidth = 7; g.stroke()
  g.strokeStyle = '#ffffff'; g.lineWidth = 3.5; g.stroke()
  return g.getImageData(0, 0, 24, 24)
}

/** The legs' source, lines and arrows, on top of the layers so far (add the pins after them). */
export function addLegLayers(m: MLMap) {
  if (!m.hasImage(ARROW)) m.addImage(ARROW, arrow(), { pixelRatio: 2 })
  m.addSource('legs', { type: 'geojson', data: EMPTY })
  const ride = ['==', ['get', 'walk'], 0] as never, round = { 'line-join': 'round', 'line-cap': 'round' } as const
  m.addLayer({ id: 'legs-casing', type: 'line', source: 'legs', filter: ride, layout: round, paint: { 'line-color': ['get', 'casing'], 'line-width': 7, 'line-opacity': 0.8 } })
  m.addLayer({ id: 'legs-line', type: 'line', source: 'legs', filter: ride, layout: round, paint: { 'line-color': ['get', 'color'], 'line-width': 4 } })
  m.addLayer({ id: 'legs-walk', type: 'line', source: 'legs', filter: ['==', ['get', 'walk'], 1], layout: { 'line-join': 'round' },
    paint: { 'line-color': ['get', 'color'], 'line-width': 3, 'line-dasharray': [2, 1.5] } })
  m.addLayer({ id: 'legs-arrows', type: 'symbol', source: 'legs',
    layout: { 'symbol-placement': 'line', 'symbol-spacing': 70, 'icon-image': ARROW, 'icon-allow-overlap': true, 'icon-ignore-placement': true } })
}

/** Show these legs (none hides them); colours follow the map's theme. */
export function setLegs(m: MLMap, legs: Leg[], dark: boolean) {
  ;(m.getSource('legs') as GeoJSONSource | undefined)?.setData({
    type: 'FeatureCollection',
    features: legs.map((l) => ({ type: 'Feature', properties: { walk: l.mode === 'walk' ? 1 : 0, color: colorOf(l, dark), casing: CASING[tone(dark)] },
      geometry: { type: 'LineString', coordinates: l.line } })),
  })
}

/** The key: each line on the map once, in the order you ride them, then walking. */
export function LegKey({ legs, dark }: { legs: Leg[]; dark: boolean }) {
  const seen = new Map<string, Leg>()
  for (const l of [...legs.filter((x) => x.mode !== 'walk'), ...legs.filter((x) => x.mode === 'walk')]) if (!seen.has(nameOf(l))) seen.set(nameOf(l), l)
  if (!seen.size) return null
  return (
    <ul class="legs-key" aria-label="Ways between the stops">
      {[...seen].map(([name, l]) => <li><i class={l.mode === 'walk' ? 'walk' : ''} style={{ '--c': colorOf(l, dark) }} aria-hidden="true" />{name}</li>)}
    </ul>
  )
}
