import { describe, expect, it } from 'vitest'
import { begun, clockAt, currentDay, fmtMin, hhmm, instant, localParts, nowFromUrl, sunTimes, to12h } from './time'

describe('12-hour times', () => {
  it('shows times on a 12-hour clock and keeps HH:MM for inputs', () => {
    expect([19 * 60, 19 * 60 + 30, 0, 12 * 60, 25 * 60 + 5].map(fmtMin)).toEqual(['7 PM', '7:30 PM', '12 AM', '12 PM', '1:05 AM'])
    expect([19 * 60 + 30, 25 * 60 + 5, 9 * 60].map(hhmm)).toEqual(['19:30', '01:05', '09:00'])
  })

  it('reads a clock in a time zone', () => {
    const at = instant('2027-11-02', '19:30', 'tokyo')
    expect(clockAt(at, 'Asia/Tokyo')).toBe('7:30 PM')
    expect(clockAt(at, 'America/Los_Angeles')).toBe('3:30 AM')
    expect(clockAt(at.toISOString(), 'Asia/Seoul')).toBe('7:30 PM')
  })

  it('turns times inside data text 12-hour and leaves other numbers alone', () => {
    expect(to12h('11:00-15:00')).toBe('11 AM-3 PM')
    expect(to12h('Daily 18:00-02:00, closed Mon')).toBe('Daily 6 PM-2 AM, closed Mon')
    expect(to12h('Mon-Sat 17:00-24:00, until 27:59')).toBe('Mon-Sat 5 PM-12 AM, until 3:59 AM')
    expect(to12h('Land HNL 10:37, be at HNL by 9:00')).toBe('Land HNL 10:37 AM, be at HNL by 9 AM')
    expect(to12h('XX202 departs 11:30: return the car. Hours:10:00')).toBe('XX202 departs 11:30 AM: return the car. Hours:10 AM')
    expect(to12h('¥2,700 before 15:00, about 1.5 h')).toBe('¥2,700 before 3 PM, about 1.5 h')
    expect(to12h('16:9 screens, 1:50,000 map, 12:30:00, 28:00')).toBe('16:9 screens, 1:50,000 map, 12:30:00, 28:00')
    expect(to12h('meet at 7:30 PM or 10:00am')).toBe('meet at 7:30 PM or 10:00am')
  })
})

describe('time', () => {
  it('converts local Tokyo time to an instant and back', () => {
    const at = instant('2027-11-02', '14:30', 'tokyo')
    expect(at.toISOString()).toBe('2027-11-02T05:30:00.000Z')
    expect(localParts(at, 'tokyo')).toEqual({ date: '2027-11-02', minutes: 870 })
  })

  it('keeps after-midnight on the previous trip day', () => {
    const r = currentDay(instant('2027-11-03', '01:30', 'tokyo'))
    expect(r?.day.date).toBe('2027-11-02')
    expect(r?.minutes).toBe(25 * 60 + 30)
  })

  it('finds Honolulu days and returns null outside the trip', () => {
    expect(currentDay(instant('2027-10-28', '09:00', 'honolulu'))?.day.city).toBe('honolulu')
    expect(currentDay(new Date('2027-10-22T12:00:00Z'))).toBeNull()
    expect(currentDay(new Date('2027-11-30T12:00:00Z'))).toBeNull()
  })

  it('tells whether a stop has begun: today by the clock, every stop on an earlier day, none before the trip', () => {
    const now = instant('2027-11-02', '14:30', 'tokyo')
    expect([begun('2027-11-02', 870, now), begun('2027-11-02', 871, now), begun('2027-11-01', 1300, now), begun('2027-11-03', 0, now)])
      .toEqual([true, false, true, false])
    expect(begun('2027-11-02', 25 * 60, instant('2027-11-03', '01:30', 'tokyo'))).toBe(true) // after midnight is still the 3rd
    expect(begun('2027-10-28', 0, new Date('2027-10-22T12:00:00Z'))).toBe(false)
    // Home again, every stop has begun, after midnight too.
    const home = new Date('2027-11-30T12:00:00Z')
    expect([begun('2027-11-01', 600, home), begun('2027-11-20', 25 * 60, home)]).toEqual([true, true])
  })

  it('parses the ?now= preview clock, at home before and after the trip', () => {
    expect(nowFromUrl('?now=2027-11-13T10:00')?.toISOString()).toBe('2027-11-13T01:00:00.000Z')
    expect(nowFromUrl('?now=2027-10-25T09:00')?.toISOString()).toBe('2027-10-25T16:00:00.000Z') // Seattle, daylight saving
    expect(nowFromUrl('?now=2027-11-30T09:00')?.toISOString()).toBe('2027-11-30T17:00:00.000Z') // and standard time
    expect(currentDay(nowFromUrl('?now=2027-10-25T09:00')!)).toBeNull()
    for (const bad of ['?now=bad', '?now=2027-13-45T09:00', '?now=2027-10-25T9:00']) expect(nowFromUrl(bad), bad).toBeNull()
  })

  it('gets Tokyo sunrise/sunset within a few minutes of published times', () => {
    // Tokyo in early November: sunrise about 06:03, sunset about 16:43
    const s = sunTimes('2027-11-02', 35.6812, 139.7671, 540)
    expect(Math.abs(s.sunrise - (6 * 60 + 3))).toBeLessThan(5)
    expect(Math.abs(s.sunset - (16 * 60 + 43))).toBeLessThan(5)
  })
})

describe('currentDay follows the flights', () => {
  it('stays in Honolulu until XX202 departs', () => {
    const r = currentDay(instant('2027-10-29', '09:00', 'honolulu'))
    expect(r?.day.date).toBe('2027-10-29')
    expect(r?.minutes).toBe(9 * 60)
  })
  it('switches to the Tokyo day once airborne', () => {
    expect(currentDay(instant('2027-10-29', '12:00', 'honolulu'))?.day.date).toBe('2027-10-30')
  })
  it('is null before the first flight and after the flight home leaves', () => {
    expect(currentDay(new Date('2027-10-27T13:00:00Z'))).toBeNull() // 06:00 PDT, before XX101
    expect(currentDay(instant('2027-11-20', '21:30', 'seoul'))).toBeNull()
  })
  it('keeps the Nov 13 morning in Kyoto on the Nov 13 page', () => {
    expect(currentDay(instant('2027-11-13', '09:00', 'kyoto'))?.day.date).toBe('2027-11-13')
  })
  it('says where you are from the flights, not from the day', () => {
    expect(currentDay(instant('2027-11-13', '09:00', 'kyoto'))).toMatchObject({ city: 'kyoto', day: { date: '2027-11-13', city: 'kyoto' } })
    expect(currentDay(instant('2027-11-13', '18:00', 'seoul'))).toMatchObject({ city: 'seoul', day: { date: '2027-11-13', city: 'kyoto' } }) // in the air to Korea
    expect(currentDay(instant('2027-11-11', '12:00', 'osaka'))?.city).toBe('osaka') // the last flight landed at Narita, but the day says Osaka
    expect(currentDay(instant('2027-11-03', '01:30', 'tokyo'))?.city).toBe('tokyo')
    expect(currentDay(instant('2027-10-28', '09:00', 'honolulu'))?.city).toBe('honolulu')
  })
})
