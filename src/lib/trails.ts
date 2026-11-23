import type { FeatureCollection, LineString } from 'geojson'
import type { PhotoPoint } from '../data/types'

/** A distinct colour per day: golden-angle hue steps keep neighbouring days apart. */
export const dayColor = (i: number) => `hsl(${Math.round((i * 137.508) % 360)}, 75%, 55%)`

/** Days that have photo points, in order. */
export const trailDays = (points: PhotoPoint[]) => [...new Set(points.map((p) => p.t.slice(0, 10)))].sort()

/** One time-ordered line per day of photo points. A day with a single point has no line. */
export function buildTrails(points: PhotoPoint[]): FeatureCollection<LineString, { day: string; color: string }> {
  const byDay = new Map<string, PhotoPoint[]>()
  for (const p of [...points].sort((a, b) => a.t.localeCompare(b.t))) {
    const d = p.t.slice(0, 10)
    const list = byDay.get(d)
    list ? list.push(p) : byDay.set(d, [p])
  }
  const days = [...byDay.keys()].sort()
  return {
    type: 'FeatureCollection',
    features: days.filter((d) => byDay.get(d)!.length > 1).map((day) => ({
      type: 'Feature',
      properties: { day, color: dayColor(days.indexOf(day)) },
      geometry: { type: 'LineString', coordinates: byDay.get(day)!.map((p) => [p.lon, p.lat]) },
    })),
  }
}

/** [[west, south], [east, north]] around the points, or null when there are none. */
export function bounds(points: { lat: number; lon: number }[]): [[number, number], [number, number]] | null {
  if (!points.length) return null
  const lats = points.map((p) => p.lat), lons = points.map((p) => p.lon)
  return [[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]]
}
