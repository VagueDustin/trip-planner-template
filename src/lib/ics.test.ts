import { describe, expect, it } from 'vitest'
import { FLIGHTS } from '../data/trip'
import type { Item } from '../data/types'
import { esc, flightEvent, fold, itemEvents, toIcs, tripEvents } from './ics'

const item = (over: Partial<Item> = {}): Item => ({
  id: 'tokyo-test', kind: 'event', title: 'Test, with; commas\\and', title_local: 'テスト', city: 'tokyo', area: 'Shibuya',
  lat: 35.66, lon: 139.7, tags: ['games'], summary: 'Line one\nline two', url: 'https://example.com/a?b=1,2',
  dates: [{ date: '2027-11-02', start: '19:00', end: '21:30' }], confidence: 'verified', ...over,
})
const STAMP = new Date('2027-10-22T00:00:00Z')
const unfold = (s: string) => s.replace(/\r\n /g, '')

describe('ics', () => {
  it('escapes TEXT values', () => {
    expect(esc('a,b;c\\d\ne')).toBe('a\\,b\\;c\\\\d\\ne')
  })

  it('folds long lines at 75 octets without splitting multibyte characters', () => {
    const line = 'DESCRIPTION:' + 'あいうえお'.repeat(20) + 'x'.repeat(50)
    const folded = fold(line)
    for (const l of folded.split('\r\n')) expect(new TextEncoder().encode(l).length).toBeLessThanOrEqual(75)
    expect(folded.split('\r\n').slice(1).every((l) => l.startsWith(' '))).toBe(true)
    expect(unfold(folded)).toBe(line)
    expect(fold('short')).toBe('short')
  })

  it('writes a timed event in UTC from the city offset, with a 1-hour alarm', () => {
    const ics = toIcs(itemEvents(item()), STAMP)
    expect(ics.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:')).toBe(true)
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true)
    expect(ics).not.toMatch(/[^\r]\n/) // CRLF only
    const flat = unfold(ics)
    expect(flat).toContain('UID:tokyo-test-2027-11-02T1900@trip-planner')
    expect(flat).toContain('DTSTAMP:20271022T000000Z')
    expect(flat).toContain('DTSTART:20271102T100000Z') // 19:00 JST
    expect(flat).toContain('DTEND:20271102T123000Z')
    expect(flat).toContain('SUMMARY:Test\\, with\\; commas\\\\and')
    expect(flat).toContain('LOCATION:テスト\\, Shibuya\\, Tokyo')
    expect(flat).toContain('GEO:35.66;139.7')
    expect(flat).toContain('URL:https://example.com/a?b=1,2')
    expect(flat).toContain('Line one\\nline two')
    expect(flat).toContain('TRIGGER:-PT60M')
  })

  it('makes multi-day runs and untimed days all-day, with an exclusive end and a 09:00 alert', () => {
    const evs = itemEvents(item({ dates: [
      { date: '2027-10-31', end_date: '2027-11-07', start: '10:00', end: '20:00', note: 'Closed Mon' },
      { date: '2027-11-09', start: null, end: null },
    ] }))
    const flat = unfold(toIcs(evs, STAMP))
    expect(flat).toContain('DTSTART;VALUE=DATE:20271031')
    expect(flat).toContain('DTEND;VALUE=DATE:20271108')
    expect(flat).toContain('DTSTART;VALUE=DATE:20271109')
    expect(flat).toContain('DTEND;VALUE=DATE:20271110')
    expect(flat).toContain('DESCRIPTION:Daily 10:00-20:00\\n\\nClosed Mon')
    expect(flat.match(/TRIGGER:PT9H/g)).toHaveLength(2)
  })

  it('handles an end past midnight, a missing end and Seoul times', () => {
    const [late] = itemEvents(item({ dates: [{ date: '2027-11-05', start: '22:00', end: '02:00' }] }))
    expect((late.end as Date).toISOString()).toBe('2027-11-05T17:00:00.000Z')
    const [noEnd] = itemEvents(item({ city: 'seoul', duration_min: 90, dates: [{ date: '2027-11-14', start: '9:00', end: null }] }))
    expect((noEnd.start as Date).toISOString()).toBe('2027-11-14T00:00:00.000Z')
    expect((noEnd.end as Date).toISOString()).toBe('2027-11-14T01:30:00.000Z')
  })

  it('exports every flight and only starred dated items for the trip', () => {
    const a = item({ id: 'tokyo-a' }), b = item({ id: 'tokyo-b' }), c = item({ id: 'tokyo-c', dates: [] })
    const evs = tripEvents([a, b, c], new Set(['tokyo-a', 'tokyo-c']))
    expect(evs.map((e) => e.uid)).toEqual([...FLIGHTS.map((f) => flightEvent(f).uid), 'tokyo-a-2027-11-02T1900@trip-planner'])
    const shows = itemEvents(item({ dates: [{ date: '2027-11-06', start: '18:00', end: null }, { date: '2027-11-06', start: '20:30', end: null }] }))
    expect(new Set(shows.map((e) => e.uid)).size).toBe(2)
    const flat = unfold(toIcs([flightEvent(FLIGHTS[1])], STAMP))
    expect(flat).toContain('DTSTART:20271029T213000Z') // 11:30 HST
    expect(flat).toContain('DTEND:20271030T063000Z') // 15:30 JST
    expect(flat).toContain('TRIGGER:-PT180M')
  })
})
