import { describe, expect, it } from 'vitest'
import { availableOn, hoursOn, parseHours, timesOn } from './hours'
import type { Item } from '../data/types'

const item = (over: Partial<Item>): Item => ({
  id: 'x', kind: 'place', title: 'X', city: 'tokyo', lat: null, lon: null, tags: [], summary: '',
  dates: [], confidence: 'verified', ...over,
})

describe('parseHours', () => {
  it('reads a simple range and closed day', () => {
    expect(parseHours('10:00-18:00, closed Tuesdays')).toEqual({ open: 600, close: 1080, ranges: [{ open: 600, close: 1080 }], closed: [2] })
  })
  it('handles past-midnight closing and tildes', () => {
    expect(parseHours('18:00~05:00')).toMatchObject({ open: 1080, close: 1740 })
  })
  it('handles 24 hours and multiple closed days', () => {
    expect(parseHours('Open 24 hours')).toMatchObject({ open: 0, close: 1440 })
    expect(parseHours('11:00-20:00; closed Mon and Thu')?.closed).toEqual([1, 4])
  })
  it('ignores the parenthetical exception', () => {
    expect(parseHours('10-18 (closed Wed if Tue is a holiday). Closed Tuesday')?.closed).toEqual([2])
  })
  it('returns null for text it cannot read', () => {
    expect(parseHours('Varies by event')).toBeNull()
    expect(parseHours(null)).toBeNull()
  })
})

describe('availability', () => {
  it('uses closed weekdays for places', () => {
    const p = item({ hours: '10:00-18:00, closed Tuesdays' })
    expect(availableOn(p, '2027-11-02')).toBe(false) // a Tuesday
    expect(availableOn(p, '2027-11-03')).toBe(true)
  })
  it('limits dated items to their dates and ranges', () => {
    const e = item({ kind: 'event', dates: [{ date: '2027-10-31', end_date: '2027-11-07', start: '11:00', end: '20:00' }] })
    expect(availableOn(e, '2027-11-04')).toBe(true)
    expect(availableOn(e, '2027-11-08')).toBe(false)
    expect(timesOn(e, '2027-11-04')).toEqual({ start: 660, end: 1200, note: undefined })
  })
  it('never shows undated events', () => {
    expect(availableOn(item({ kind: 'event' }), '2027-11-04')).toBe(false)
  })
})

describe('parseHours dashes', () => {
  it('reads en and em dash ranges', () => {
    const en = String.fromCharCode(0x2013), em = String.fromCharCode(0x2014)
    expect(parseHours(`10:00${en}18:00`)).toMatchObject({ open: 600, close: 1080 })
    expect(parseHours(`11:00 ${em} 20:00`)).toMatchObject({ open: 660, close: 1200 })
  })
})

describe('timesOn formats', () => {
  it('reads single-digit hours and ignores junk', () => {
    const base = { id: 'x', kind: 'event' as const, title: 'X', city: 'tokyo' as const, lat: null, lon: null, tags: [], summary: '', confidence: 'verified' as const }
    expect(timesOn({ ...base, dates: [{ date: '2027-10-31', start: '9:00', end: '16:30' }] }, '2027-10-31')).toMatchObject({ start: 540, end: 990 })
    expect(timesOn({ ...base, dates: [{ date: '2027-10-31', start: 'dusk', end: null }] }, '2027-10-31')).toMatchObject({ start: null, end: null })
  })
})

describe('hoursOn weekday ranges', () => {
  const yna = 'Wed-Thu 19:00-21:00, Fri-Sat 20:00-22:00'
  it('picks the range for that weekday and calls unlisted days closed', () => {
    expect(hoursOn(yna, 3)).toMatchObject({ open: 1140, close: 1260 }) // Wednesday
    expect(hoursOn(yna, 5)).toMatchObject({ open: 1200, close: 1320 }) // Friday
    expect(hoursOn(yna, 0)).toBe('closed') // Sunday
    expect(hoursOn(yna, 2)).toBe('closed') // Tuesday
  })
  it('understands weekends, weekdays and full day names', () => {
    expect(hoursOn('Weekdays 11:00-20:00; weekends 10:00-21:00', 6)).toMatchObject({ open: 600, close: 1260 })
    expect(hoursOn('Mon-Sat 17:00-02:00, Sun 17:00-23:00', 0)).toMatchObject({ open: 1020, close: 1380 })
    expect(hoursOn('Monday to Friday 9:00-17:00', 4)).toMatchObject({ open: 540 })
  })
  it('falls back to parseHours when ranges are not tied to days', () => {
    expect(hoursOn('Daily 17:00-05:00', 2)).toMatchObject({ open: 1020, close: 1740 })
    expect(hoursOn('Main Deck 9:00-23:00; Top Deck Tour 9:00-22:45', 1)).toMatchObject({ open: 540, close: 1380 })
    expect(hoursOn('Monthly market 10:00-15:00', 1)).toMatchObject({ open: 600 }) // "Monthly" is not Monday
  })
  it('makes availableOn skip days with no listed range', () => {
    const it = { id: 'y', kind: 'place' as const, title: 'Y', city: 'seoul' as const, lat: null, lon: null, tags: [], summary: '', dates: [], confidence: 'likely' as const, hours: yna }
    expect(availableOn(it, '2027-11-14')).toBe(false) // Sunday
    expect(availableOn(it, '2027-11-17')).toBe(true) // Wednesday
  })
})

describe('hoursOn with day words after the range', () => {
  const skytree = 'About 10:00-22:00 weekdays, 9:00-22:00 weekends/holidays (last entry 21:00)'
  const namsan = 'Observatory about 10:30-22:30 weekdays, 10:00-23:00 weekends'
  it('ties each range to the days that follow it', () => {
    expect(hoursOn(skytree, 0)).toMatchObject({ open: 540, close: 1320 }) // Sunday
    expect(hoursOn(skytree, 3)).toMatchObject({ open: 600, close: 1320 })
    expect(hoursOn(namsan, 6)).toMatchObject({ open: 600, close: 1380 })
    expect(hoursOn(namsan, 2)).toMatchObject({ open: 630, close: 1350 })
  })
  it('only calls a day closed when every range is tied to days and that day is not mentioned', () => {
    expect(hoursOn('About 10:30-22:00 Sun-Thu, later Fri-Sat', 5)).toMatchObject({ open: 630 })
    expect(hoursOn('About 11:00-20:00, Fri until 22:00', 1)).toMatchObject({ open: 660, close: 1200 })
    expect(hoursOn('10:00-18:00, until 21:00 Wed and Sat', 1)).toMatchObject({ open: 600 })
    expect(hoursOn('Reported 18:00-24:00, to 05:00 Fri-Sat, closed Tuesdays', 1)).toMatchObject({ open: 1080 })
    expect(hoursOn('Wed-Fri 17:30-23:30, Sat-Sun 15:30-23:30, closed Mon-Tue', 1)).toBe('closed')
  })
  it('never reads days a range leaves out as the only days it is open', () => {
    for (const text of ['10:00-18:00 except Mondays', '10:00-18:00 not Mondays']) {
      expect(hoursOn(text, 2), text).toMatchObject({ open: 600, close: 1080 })
      expect(hoursOn(text, 0), text).toMatchObject({ open: 600, close: 1080 })
    }
  })
})

describe('availableOn with explicit dates', () => {
  it('lets a dated session beat the weekday text', () => {
    const wte = item({ kind: 'event', hours: 'Mon 19:30-21:30; Wed afternoons from 16:00',
      dates: [{ date: '2027-11-03', start: '16:00', end: null }, { date: '2027-11-08', start: '19:30', end: '21:30' }] })
    expect(availableOn(wte, '2027-11-03')).toBe(true) // a Wednesday
    expect(availableOn(wte, '2027-11-08')).toBe(true)
    expect(availableOn(wte, '2027-11-10')).toBe(false) // no entry
  })
  it('still applies weekly closures inside a date range', () => {
    const show = item({ kind: 'event', hours: '10:00-18:00, closed Tuesdays', dates: [{ date: '2027-10-31', end_date: '2027-11-07', start: '10:00', end: '18:00' }] })
    expect(availableOn(show, '2027-11-02')).toBe(false)
    expect(availableOn(show, '2027-11-03')).toBe(true)
    expect(availableOn({ ...show, dates: [{ ...show.dates[0], date: '2027-11-02' }] }, '2027-11-02')).toBe(false) // a run starting on a Tuesday
  })
})

describe('split hours', () => {
  const lunchDinner = { ranges: [{ open: 660, close: 900 }, { open: 1080, close: 1320 }] }
  it('reads lunch and dinner as two ranges', () => {
    expect(parseHours('11:00-15:00, 18:00-22:00, closed Mondays')).toMatchObject({ open: 660, close: 900, closed: [1], ...lunchDinner })
    expect(hoursOn('11:00-15:00, 18:00-22:00, closed Mondays', 2)).toMatchObject(lunchDinner)
    expect(hoursOn('Daily 11:00-15:00, 18:00-22:00', 0)).toMatchObject(lunchDinner)
    expect(parseHours('12:00-15:00, 18:00-02:00')?.ranges).toEqual([{ open: 720, close: 900 }, { open: 1080, close: 1560 }])
  })
  it('joins ranges that overlap and skips a break', () => {
    expect(parseHours('Main Deck 9:00-23:00; Top Deck Tour 9:00-22:45')?.ranges).toEqual([{ open: 540, close: 1380 }])
    expect(parseHours('10:00-18:00, closed 15:30-16:30')?.ranges).toEqual([{ open: 600, close: 1080 }])
    expect(parseHours('10:00-18:00, closed from 15:30-16:30')?.ranges).toEqual([{ open: 600, close: 1080 }])
  })
  it('reads hours written after a closed-days note', () => {
    expect(parseHours('Closed Mondays. 10:00-17:00')).toMatchObject({ ranges: [{ open: 600, close: 1020 }], closed: [1] })
    expect(parseHours('Closed on Tuesdays; otherwise 9:00-17:00')).toMatchObject({ ranges: [{ open: 540, close: 1020 }], closed: [2] })
    expect(hoursOn('Closed Mondays. 10:00-17:00', 2)).toMatchObject({ open: 600, close: 1020 }) // the Monday is not its day
    expect(hoursOn('Closed on Tuesdays; otherwise 9:00-17:00', 1)).toMatchObject({ open: 540, close: 1020 })
  })
  it('gives a second range the days written before the first', () => {
    const kizushi = 'Mon-Fri 11:45-14:30, 17:00-21:30; Sat 11:45-14:30, 17:00-21:00; closed Sundays, holidays and some Thursdays'
    expect(hoursOn(kizushi, 1)).toMatchObject({ ranges: [{ open: 705, close: 870 }, { open: 1020, close: 1290 }] })
    expect(hoursOn(kizushi, 6)).toMatchObject({ ranges: [{ open: 705, close: 870 }, { open: 1020, close: 1260 }] })
    expect(hoursOn(kizushi, 0)).toBe('closed')
    const aozora = 'Wed-Fri 11:30-14:30, 17:30-22:00; Sat-Sun and holidays 11:00-14:30, 17:30-22:00; Mon 12:00-14:30, 17:30-22:00 (last order 14:00 and 21:00), closed Tuesdays'
    expect(hoursOn(aozora, 1)).toMatchObject({ ranges: [{ open: 720, close: 870 }, { open: 1050, close: 1320 }] })
    expect(hoursOn(aozora, 0)).toMatchObject({ ranges: [{ open: 660, close: 870 }, { open: 1050, close: 1320 }] })
    expect(hoursOn(aozora, 2)).toBe('closed')
  })
  it('keeps a second range for the days named after it', () => {
    const club = 'Fri-Sat 18:00-05:00, 18:00-02:00 other days'
    expect(hoursOn(club, 5)).toMatchObject({ ranges: [{ open: 1080, close: 1740 }] })
    expect(hoursOn(club, 2)).toMatchObject({ ranges: [{ open: 1080, close: 1560 }] })
  })
  it('does not read "some Thursdays" as every Thursday', () => {
    expect(parseHours('11:00-21:00, closed Sundays and some Thursdays')?.closed).toEqual([0])
  })
})
