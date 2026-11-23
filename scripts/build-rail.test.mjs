// The rail network builder on a tiny made-up Overpass answer: both directions of a line become one
// set of segments between shared stations, through services and limited expresses are left out.
import { describe, expect, it } from 'vitest'
import { buildRegion, lineName } from './build-rail.mjs'

const node = (id, lon, lat, tags) => ({ type: 'node', id, lon, lat, ...(tags && { tags }) })
const way = (id, pts) => ({ type: 'way', id, nodes: pts.map((p) => p[0]), geometry: pts.map(([, lon, lat]) => ({ lon, lat })) })
const route = (id, tags, stops, ways) => ({ type: 'relation', id, tags: { type: 'route', route: 'subway', ...tags },
  members: [...stops.map((ref) => ({ type: 'node', ref, role: 'stop' })), ...ways.map((ref) => ({ type: 'way', ref, role: '' }))] })

// Two tracks along latitude 35, one each way, stops at 139.00, 139.01 and 139.02.
const OUT = [[1, 139.0, 35], [2, 139.005, 35], [3, 139.01, 35], [4, 139.015, 35], [5, 139.02, 35]]
const BACK = OUT.map(([id, lon]) => [id + 10, lon, 35.0001]).reverse()
const names = { 0: ['あ', 'Alpha'], 1: ['い', 'Beta'], 2: ['う', 'Gamma'] }
const stop = (id, lon, lat, i) => node(id, lon, lat, { name: names[i][0], 'name:en': names[i][1] })
const META = { elements: [
  route(200, { colour: '#FF9500', 'name:en': 'Tokyo Metro Ginza Line (Asakusa --> Shibuya)' }, [1, 3, 5], [100]),
  route(201, { name: '東京メトロ銀座線 : 渋谷→浅草' }, [15, 13, 11], [101]),
  route(202, { colour: '#8BA2AE', name: '直通運転', 'name:en': 'Tokyo Metro - Ginza Bypass Line' }, [1, 5], [100]),
  route(203, { route: 'train', name: 'あずさ', 'name:en': 'Azusa' }, [1, 5], [100]),
  { type: 'relation', id: 300, tags: { type: 'route_master', 'name:en': 'Tokyo Metro Ginza Line', colour: '#FF9500' },
    members: [{ type: 'relation', ref: 200, role: '' }, { type: 'relation', ref: 201, role: '' }] },
  stop(1, 139.0, 35, 0), stop(3, 139.01, 35, 1), stop(5, 139.02, 35, 2),
  stop(11, 139.0, 35.0001, 0), stop(13, 139.01, 35.0001, 1), stop(15, 139.02, 35.0001, 2),
] }
const TRACKS = { elements: [way(100, OUT), way(101, BACK)] }

describe('rail network builder', () => {
  const { out, skipped } = buildRegion(META, TRACKS)

  it('makes one line from both directions, named as people say it', () => {
    expect(out.lines).toEqual([['Ginza Line', '#ff9500', 0, 0]])
    expect(skipped).toBe(2) // the through service and the limited express
  })

  it('shares stations between the directions and keeps one segment per pair, along the track', () => {
    expect(out.stations).toEqual([[13900000, 3500005, 'Alpha'], [13901000, 3500005, 'Beta'], [13902000, 3500005, 'Gamma']])
    // Straight track simplifies to its ends; the second direction adds nothing.
    expect(out.segs).toEqual([[0, 1, 0, [13900000, 3500000, 1000, 0]], [1, 2, 0, [13901000, 3500000, 1000, 0]]])
  })

  it('drops the direction from a line name', () => {
    expect(lineName('JR Yamanote Line (Outer)')).toBe('JR Yamanote Line')
    expect(lineName('東京メトロ日比谷線 : 中目黒→北千住')).toBe('東京メトロ日比谷線')
    expect(lineName('Seoul Metropolitan Subway Line 1')).toBe('Line 1')
  })
})
