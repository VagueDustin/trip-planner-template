// The train router on a tiny made-up network, then a few trips on the real Tokyo and Korea data.
import { describe, expect, it } from 'vitest'
import koreaRaw from '@trip/rail/korea.json?raw'
import tokyoRaw from '@trip/rail/tokyo.json?raw'
import kansaiRaw from '@trip/rail/kansai.json?raw'
import { prepare, route, type RailData } from './rail'

type Pt = [number, number]
const fix = (v: number) => Math.round(v * 1e5)
/** A segment's track as the build script stores it. */
const track = (pts: Pt[]) => pts.flatMap(([x, y], i) => (i ? [fix(x) - fix(pts[i - 1][0]), fix(y) - fix(pts[i - 1][1])] : [fix(x), fix(y)]))
const at = (lon: number): Pt => [lon, 35]

// Red metro along latitude 35, about 910 m between stations; blue train on from 50 m past red's
// end; green express (a train) from Alpha straight to Gamma.
const STATIONS: [number, string][] = [[139.00, 'Alpha'], [139.01, 'Beta'], [139.02, 'Gamma'], [139.0205, 'Gamma East'], [139.05, 'Delta']]
const DATA: RailData = {
  lines: [['Red Line', '#e60012', 0], ['Blue Line', '#0079c2', 1], ['Green Express', '#00a650', 1]],
  stations: STATIONS.map(([lon, name]) => [fix(lon), fix(35), name]),
  segs: [
    [0, 1, 0, track([at(139.00), at(139.005), at(139.01)])],
    [1, 2, 0, track([at(139.01), at(139.02)])],
    [3, 4, 1, track([at(139.0205), at(139.035), at(139.05)])],
  ],
}

describe('train routes on a small network', () => {
  const net = prepare(DATA)

  it('walks to the nearest station, rides, changes on foot and walks to the door', () => {
    const trip = route(net, [138.999, 35.001], [139.051, 35])!
    expect(trip.parts.map((p) => p.kind)).toEqual(['walk', 'ride', 'walk', 'ride', 'walk'])
    const [, red, change, blue] = trip.parts
    expect(red).toMatchObject({ name: 'Red Line', color: '#e60012', from: 'Alpha', to: 'Gamma', stops: 2 })
    expect(red.line).toEqual([at(139.00), at(139.005), at(139.01), at(139.02)]) // one line along both segments
    expect(change.line).toEqual([at(139.02), at(139.0205)])
    expect(blue).toMatchObject({ name: 'Blue Line', from: 'Gamma East', to: 'Delta', stops: 1 })
    expect(trip.parts[0].line[0]).toEqual([138.999, 35.001])
    expect(trip.parts[4].line.at(-1)).toEqual([139.051, 35])
    // Walk 1.9 + Red 2 x 2.1 (a stop and 0.9 km at 50 km/h) + change 5.6 + Blue 3.3 (a stop and 2.7 km at 70 km/h) + walk 1.2
    expect(trip.min).toBeGreaterThan(14)
    expect(trip.min).toBeLessThan(17)
  })

  it('rides backwards along a segment, with the track turned round', () => {
    const trip = route(net, at(139.0205), at(138.9995))!
    const red = trip.parts.find((p) => p.kind === 'ride')!
    expect(red).toMatchObject({ name: 'Red Line', from: 'Gamma', to: 'Alpha', stops: 2 })
    expect(red.line[0]).toEqual(at(139.02))
    expect(red.line.at(-1)).toEqual(at(139.00))
  })

  it('takes a faster line over the stopping one', () => {
    const express = prepare({ ...DATA, segs: [...DATA.segs, [0, 2, 2, track([at(139.00), at(139.02)])]] })
    const ride = route(express, at(138.999), at(139.021))!.parts.filter((p) => p.kind === 'ride')
    expect(ride).toMatchObject([{ name: 'Green Express', from: 'Alpha', to: 'Gamma', stops: 1 }])
  })

  it('rides at least once, even when one station is in walking reach of both ends', () => {
    const trip = route(net, at(139.004), at(139.016))!
    expect(trip.parts.some((p) => p.kind === 'ride')).toBe(true)
  })

  it('has no trip where no station is in reach', () => {
    expect(route(net, at(139.2), at(139.01))).toBeNull()
    expect(route(net, at(139.01), [139.01, 35.2])).toBeNull()
  })
})

// The real networks: a few trips whose lines anyone in Tokyo or Seoul would pick.
const rides = (trip: ReturnType<typeof route>) => (trip?.parts ?? []).flatMap((p) => (p.kind === 'ride' ? [p] : []))

describe('train routes on the real networks', () => {
  const tokyo = prepare(JSON.parse(tokyoRaw)), korea = prepare(JSON.parse(koreaRaw)), kansai = prepare(JSON.parse(kansaiRaw))

  it('rides the Hibiya Line from Hatchobori to Akihabara', () => {
    const trip = rides(route(tokyo, [139.7776, 35.6749], [139.7731, 35.6984]))
    expect(trip.map((r) => r.name)).toEqual([expect.stringMatching(/Hibiya/)])
    expect(trip[0].stops).toBe(4)
  })

  it('takes the train from the Kyoto apartment to central Osaka', () => {
    const trip = route(kansai, [135.7563, 35.0094], [135.4983, 34.7025])!
    expect(rides(trip).length).toBeGreaterThan(0)
    expect(trip.min).toBeGreaterThan(30)
    expect(trip.min).toBeLessThan(110)
  })

  it('goes from Tokyo Station to Shibuya on a line that goes there', () => {
    const trip = route(tokyo, [139.7671, 35.6812], [139.7016, 35.658])!
    const last = rides(trip).at(-1)!
    expect(last.name).toMatch(/Yamanote|Ginza|Hanzomon|Fukutoshin|Saikyo|Shonan|Den-en/)
    expect(last.to).toMatch(/Shibuya/)
    expect(trip.min).toBeGreaterThan(15)
    expect(trip.min).toBeLessThan(45)
  })

  it('takes Line 1 from Pyeongtaek to Seoul Station', () => {
    const trip = route(korea, [127.0853, 36.9908], [126.9707, 37.5547])!
    expect(rides(trip)[0].name).toMatch(/Line 1|1호선/)
    expect(rides(trip).every((r) => /Line 1|1호선/.test(r.name))).toBe(true)
  })
})
