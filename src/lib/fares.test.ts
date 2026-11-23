import { describe, expect, it } from 'vitest'
import { fmtFare, trainFare } from './fares'

describe('train fares', () => {
  it('reads the IC fare off the distance band, with the rails a bit longer than the straight line', () => {
    expect(trainFare('tokyo', 2)).toEqual({ amount: 178, cur: 'JPY' }) // 2.6 km of track
    expect(trainFare('tokyo', 6)!.amount).toBeGreaterThan(trainFare('tokyo', 2)!.amount)
    expect(trainFare('honolulu', 5)).toBeNull() // you drive there
  })

  it('adds the Seoul subway distance steps to the base fare', () => {
    const base = trainFare('seoul', 5)!
    expect(base.cur).toBe('KRW')
    expect(trainFare('seoul', 10)!.amount).toBe(base.amount + 100) // 13 km: one 5 km step past the first 10
    // Pyeongtaek to central Seoul, about 57 km in a straight line: well past 50 km.
    expect(trainFare('seoul', 57)!.amount).toBeGreaterThan(base.amount + 700)
    expect(fmtFare({ amount: 2050, cur: 'KRW' })).toBe('₩2,050')
  })
})

describe('long rides', () => {
  it("uses JR East's fares past Tokyo Metro's top band, and Seoul's official table", () => {
    expect(trainFare('tokyo', 35)!.amount).toBe(902) // 45.5 km of track: JR's 41-50 km band
    expect(trainFare('tokyo', 300)).toBeNull() // past the table: no guess
    // seoulmetro.co.kr: up to 50 km is 2,350 and up to 58 km 2,450 (49 and 57 km of track here).
    expect(trainFare('seoul', 49 / 1.3)!.amount).toBe(2350)
    expect(trainFare('seoul', 57 / 1.3)!.amount).toBe(2450)
  })
})
