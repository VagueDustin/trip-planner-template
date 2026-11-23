import { describe, expect, it } from 'vitest'
import { bounds, buildTrails, dayColor, trailDays } from './trails'

const pt = (t: string, lat: number, lon: number) => ({ t, lat, lon, file: t })

describe('trails', () => {
  it('draws one time-ordered line per day and skips single-point days', () => {
    const fc = buildTrails([
      pt('2022-11-02T15:00:00', 3, 30), pt('2022-11-01T09:00:00', 1, 10),
      pt('2022-11-02T09:00:00', 2, 20), pt('2022-11-03T12:00:00', 9, 90),
      pt('2022-11-01T18:00:00', 1.5, 15),
    ])
    expect(fc.features.map((f) => f.properties.day)).toEqual(['2022-11-01', '2022-11-02'])
    expect(fc.features[0].geometry.coordinates).toEqual([[10, 1], [15, 1.5]])
    expect(fc.features[1].geometry.coordinates).toEqual([[20, 2], [30, 3]])
    // colours follow the day's place in the whole trip, so filtering doesn't reshuffle them
    expect(fc.features[1].properties.color).toBe(dayColor(1))
    expect(dayColor(0)).not.toBe(dayColor(1))
  })

  it('lists every day with photos and boxes a day', () => {
    const points = [pt('2022-11-02T15:00:00', 3, 30), pt('2022-11-01T09:00:00', 1, 10), pt('2022-11-02T09:00:00', 2, 20)]
    expect(trailDays(points)).toEqual(['2022-11-01', '2022-11-02'])
    expect(buildTrails(points).features).toHaveLength(1) // a day with one photo has no line
    expect(trailDays([])).toEqual([]) // no earlier trip: the files in data/ are empty lists
    expect(bounds([{ lat: 35.6, lon: 139.7 }, { lat: 35.7, lon: 139.8 }])).toEqual([[139.7, 35.6], [139.8, 35.7]])
    expect(bounds([])).toBeNull()
  })
})
