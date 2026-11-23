import { BY_CAR, CITY_LANG } from '../data/trip'
import type { City, Item, PhotoPoint } from '../data/types'

export function distanceM(lat1: number, lon1: number, lat2: number, lon2: number) {
  const r = Math.PI / 180
  const h = Math.sin(((lat2 - lat1) * r) / 2) ** 2 +
    Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2
  return 12742000 * Math.asin(Math.sqrt(h))
}

export const VISIT_RADIUS_M = 200

/** Dates on an earlier trip you took photos within VISIT_RADIUS_M of each item. */
export function matchVisited(items: Item[], points: PhotoPoint[]): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const it of items) {
    if (it.lat === null || it.lon === null) continue
    const days = new Set<string>()
    for (const p of points) {
      // cheap bounding check before the trig (about 0.003 deg = 300 m)
      if (Math.abs(p.lat - it.lat) > 0.003 || Math.abs(p.lon - it.lon) > 0.004) continue
      if (distanceM(it.lat, it.lon, p.lat, p.lon) <= VISIT_RADIUS_M) days.add(p.t.slice(0, 10))
    }
    if (days.size) out.set(it.id, [...days].sort())
  }
  return out
}

type MapsPlace = Pick<Item, 'title' | 'title_local' | 'area' | 'lat' | 'lon'> & Partial<Pick<Item, 'kind' | 'city' | 'gmaps'>>

/**
 * The name to search Google Maps for at a place's coordinates: the one in gmaps.json, else in
 * a city with a local language its local name (the first shop of "A / B", without notes in brackets). An event's
 * title is no place name, and elsewhere titles describe the stop ("Waikiki Beach sunset"), so those have none.
 */
export function searchName(it: MapsPlace) {
  if (it.gmaps?.q) return it.gmaps.q
  if (it.kind !== 'place' || (it.city && !CITY_LANG[it.city]) || !it.title_local) return ''
  return it.title_local.split(' / ')[0].replace(/\s*[(（][^)）]*[)）]/g, '').trim()
}

/**
 * Google Maps at the place, which opens the app on iPhone. Its own page (reviews, hours, photos) when
 * it has been looked up (gmaps.json); else its name searched at its coordinates, which opens
 * that page when Google knows the name; else a pin on the exact spot (a search without the spot
 * lands in the wrong town for "Waimea ... Honolulu", or the wrong state for the Seattle lounge);
 * else name + area.
 */
export function mapsUrl(it: MapsPlace, city: string) {
  if (it.gmaps?.cid) return `https://maps.google.com/?cid=${it.gmaps.cid}`
  const name = searchName(it)
  if (it.lat !== null && it.lon !== null) {
    return name ? `https://www.google.com/maps/search/${encodeURIComponent(name)}/@${it.lat},${it.lon},17z` : `https://www.google.com/maps/search/?api=1&query=${it.lat},${it.lon}`
  }
  const q = [it.title_local || it.title, it.area, city].filter(Boolean).join(' ')
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`
}

/** Directions straight to the exact coordinates: driving where you have a car (BY_CAR, Oahu), else transit. */
export function directionsUrl(lat: number, lon: number, city?: City) {
  const mode = city && BY_CAR.includes(city) ? 'driving' : 'transit'
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}&travelmode=${mode}`
}

// Google Maps has no walking or driving directions in Korea, so Seoul items also link to the
// local apps. On a phone both open their mobile route page, which hands off to the app.
type Place = Pick<Item, 'title' | 'title_local' | 'lat' | 'lon'>
const placeName = (it: Place) => it.title_local || it.title

/** Naver Map walking directions to the coordinates (lon first), else a place search. */
export function naverUrl(it: Place) {
  const name = encodeURIComponent(placeName(it).replace(/[,/]/g, ' ')) // commas and slashes split the path
  return it.lat !== null && it.lon !== null
    ? `https://map.naver.com/p/directions/-/${it.lon},${it.lat},${name},,/-/walk`
    : `https://map.naver.com/p/search/${name}`
}

/** KakaoMap route to the coordinates (Kakao's documented /link/ URLs), else a place search. */
export function kakaoUrl(it: Place) {
  const name = encodeURIComponent(placeName(it).replace(/,/g, ' ')) // a comma would end the name field
  return it.lat !== null && it.lon !== null
    ? `https://map.kakao.com/link/to/${name},${it.lat},${it.lon}`
    : `https://map.kakao.com/link/search/${name}`
}
