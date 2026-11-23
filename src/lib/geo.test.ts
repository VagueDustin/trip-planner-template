import { describe, expect, it } from 'vitest'
import GMAPS from '@trip/gmaps.json'
import { ITEMS } from '../data/load'
import { directionsUrl, kakaoUrl, mapsUrl, naverUrl } from './geo'

describe('Google Maps links', () => {
  const lounge = { title: 'The Club SEA', title_local: null, area: 'SEA Terminal 1, Concourse C', lat: 36.0838, lon: -115.1478 }

  it("opens the place's own page once it has been looked up", () => {
    expect(mapsUrl({ ...lounge, gmaps: { cid: '6385867004414801027' } }, 'Honolulu')).toBe('https://maps.google.com/?cid=6385867004414801027')
  })

  it('searches the name Google knows at the coordinates, else pins the exact spot', () => {
    expect(mapsUrl({ ...lounge, gmaps: { q: 'IASS Hawaii Lounge' } }, 'Honolulu')).toBe('https://www.google.com/maps/search/IASS%20Hawaii%20Lounge/@36.0838,-115.1478,17z')
    // In Tokyo and Seoul the local name is the venue's: the first of "A / B", without the note in brackets.
    const shop = { title: 'Nakano Broadway', title_local: '中野ブロードウェイ / まんだらけ中野店', area: 'Nakano', lat: 35.70924, lon: 139.66569, kind: 'place' as const, city: 'tokyo' as const }
    expect(mapsUrl(shop, 'Tokyo')).toBe(`https://www.google.com/maps/search/${encodeURIComponent('中野ブロードウェイ')}/@35.70924,139.66569,17z`)
    expect(mapsUrl({ ...shop, title_local: '청화집 (병천순대)', city: 'seoul' }, 'Seoul')).toContain(`/search/${encodeURIComponent('청화집')}/@`)
    // An event's title is no place, and an Oahu title_local is the district's name: the spot itself.
    expect(mapsUrl({ ...shop, kind: 'event' }, 'Tokyo')).toBe('https://www.google.com/maps/search/?api=1&query=35.70924,139.66569')
    expect(mapsUrl({ ...shop, title_local: 'Waikīkī', city: 'honolulu' }, 'Honolulu')).toBe('https://www.google.com/maps/search/?api=1&query=35.70924,139.66569')
    // A name search without the spot sent the Seattle lounge ("... Honolulu") to the middle of the Pacific.
    expect(mapsUrl(lounge, 'Honolulu')).toBe('https://www.google.com/maps/search/?api=1&query=36.0838,-115.1478')
    expect(mapsUrl({ ...lounge, lat: null, lon: null }, 'Honolulu')).toBe(
      `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent('The Club SEA SEA Terminal 1, Concourse C Honolulu')}`)
  })

  it('has a page or a name for every Oahu stop, and gmaps.json names only ideas that exist', () => {
    const byId = new Map(ITEMS.map((i) => [i.id, i]))
    for (const [id, g] of Object.entries(GMAPS)) {
      expect(byId.has(id), id).toBe(true)
      expect('cid' in g ? /^\d{1,20}$/.test(g.cid) : g.q.length > 2, id).toBe(true)
    }
    const oahu = ITEMS.filter((i) => i.city === 'honolulu' && i.kind === 'place' && i.lat !== null && !i.advice && !i.flight)
    expect(oahu.filter((i) => !i.gmaps && i.id !== 'honolulu-circle-island-photo-route').map((i) => i.id)).toEqual([])
  })

  it('drives on Oahu, where there is a rental car, and takes transit elsewhere', () => {
    expect(directionsUrl(21.64, -158.06, 'honolulu')).toContain('travelmode=driving')
    expect(directionsUrl(35.6, 139.7, 'tokyo')).toContain('travelmode=transit')
    expect(directionsUrl(35.6, 139.7)).toContain('travelmode=transit')
  })
})

describe('Korea map links', () => {
  const place = { title: 'Seoul Station', title_local: '서울역, 1층', lat: 37.55467, lon: 126.97069 }

  it('routes to the coordinates (Naver wants lon first) with a comma-free name', () => {
    const name = encodeURIComponent('서울역  1층')
    expect(naverUrl(place)).toBe(`https://map.naver.com/p/directions/-/126.97069,37.55467,${name},,/-/walk`)
    expect(kakaoUrl(place)).toBe(`https://map.kakao.com/link/to/${name},37.55467,126.97069`)
  })

  it('falls back to a search without coordinates', () => {
    const noGeo = { ...place, title_local: null, lat: null, lon: null }
    expect(naverUrl(noGeo)).toBe('https://map.naver.com/p/search/Seoul%20Station')
    expect(kakaoUrl(noGeo)).toBe('https://map.kakao.com/link/search/Seoul%20Station')
  })
})
