// How each leg goes (as the timeline counts it), and how a road or street line is fetched: once while
// it works, again after a miss.
import { describe, expect, it, vi } from 'vitest'
import { drives, modeOf, roadLeg, type Pt } from './roads'

const PIPELINE: Pt = [-158.050909, 21.6648415], WAIMEA: Pt = [-158.0632567, 21.640254], HOTEL: Pt = [-157.8239, 21.27466]
const answer = (body: unknown, ok = true) => vi.fn(async () => ({ ok, json: async () => body }) as Response)

describe('road lines', () => {
  it('drives the legs on Oahu that are too far to walk, and nowhere else', () => {
    expect(drives('honolulu', PIPELINE, HOTEL)).toBe(true)
    expect(drives('honolulu', PIPELINE, WAIMEA)).toBe(true) // 3 km along the coast
    expect(drives('honolulu', HOTEL, [-157.8245, 21.2752])).toBe(false) // the hotel to the beach
    expect(drives('tokyo', [139.70, 35.69], [139.77, 35.70])).toBe(false) // trains in Tokyo
    expect(modeOf('tokyo', [139.70, 35.69], [139.77, 35.70])).toBe('ride')
    expect(modeOf('seoul', [126.97, 37.55], [126.975, 37.55])).toBe('walk') // 440 m
  })

  it("asks the server once for a leg it routed, and again after it couldn't", async () => {
    const line: Pt[] = [[-158.0508, 21.6646], [-157.9, 21.4], [-157.8241, 21.2748]]
    const get = answer({ line, km: 63.7, min: 71 })
    expect(await roadLeg(PIPELINE, HOTEL, get)).toEqual(line)
    expect(await roadLeg(PIPELINE, HOTEL, get)).toEqual(line)
    expect(get).toHaveBeenCalledTimes(1)
    expect(get.mock.calls[0]).toEqual([`/api/route?from=${PIPELINE.join(',')}&to=${HOTEL.join(',')}`])

    await roadLeg(PIPELINE, HOTEL, get, 'foot') // a walk is its own leg on the server
    expect(get.mock.calls[1]).toEqual([`/api/route?from=${PIPELINE.join(',')}&to=${HOTEL.join(',')}&by=foot`])

    const down = answer({ error: 'route' }, false)
    expect(await roadLeg(WAIMEA, HOTEL, down)).toBeNull()
    await Promise.resolve()
    expect(await roadLeg(WAIMEA, HOTEL, down)).toBeNull()
    expect(down).toHaveBeenCalledTimes(2)
  })
})
