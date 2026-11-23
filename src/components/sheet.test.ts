import { describe, expect, it } from 'vitest'
import type { Item } from '../data/types'
import { instant } from '../lib/time'
import { lateTime, outsideFree, parseMapsLink, planTimes } from './AddPlan'
import { isWeb, mainNav, mapPlace, mapsLink } from './ExternalLinks'
import { parsePrice, shortPrice, usdApprox } from './ItemCard'
import { itemStatus, whoIsIn } from './ItemSheet'
import { ago } from './Suggestions'

const item = (over: Partial<Item>): Item => ({
  id: 'x', kind: 'place', title: 'X', city: 'tokyo', lat: null, lon: null, tags: [], summary: '',
  dates: [], confidence: 'verified', ...over,
})
const rates = { JPY: 150, KRW: 1300 }

describe('parsePrice', () => {
  it('reads the first amount with its currency', () => {
    expect(parsePrice('¥1,000 adults (19+)')).toEqual({ cur: 'JPY', min: 1000, text: '¥1,000' })
    expect(parsePrice('About ₩22,000 one day (pre-order)')).toEqual({ cur: 'KRW', min: 22000, text: '₩22,000' })
    expect(parsePrice('$25 non-resident adult, parking $3')).toEqual({ cur: 'USD', min: 25, text: '$25' })
    expect(parsePrice('Admission ¥1,700; Passport ¥6,000 (adults 18-59)')).toMatchObject({ min: 1700, text: '¥1,700' })
  })

  it('keeps a range that follows the first amount', () => {
    expect(parsePrice('Capsules about ¥200-¥500')).toEqual({ cur: 'JPY', min: 200, max: 500, text: '¥200-¥500' })
    expect(parsePrice('About ₩1,500-2,500 per hour')).toEqual({ cur: 'KRW', min: 1500, max: 2500, text: '₩1,500-2,500' })
    expect(parsePrice('About US$16-34 per set')).toEqual({ cur: 'USD', min: 16, max: 34, text: 'US$16-34' })
  })

  it('returns null without a currency amount', () => {
    expect(parsePrice('Free')).toBeNull()
    expect(parsePrice('Reported no cover; affordable drinks')).toBeNull()
    expect(parsePrice(null)).toBeNull()
  })
})

describe('shortPrice', () => {
  it('fits a card', () => {
    expect(shortPrice('Free entry; capsules ¥200-¥500 each')).toBe('Free')
    expect(shortPrice('¥4,000 first hour (all-you-can-drink), auto-extension ¥2,000 per 30 min')).toBe('¥4,000')
    expect(shortPrice('Free (some paid content)')).toBe('Free')
    expect(shortPrice('Reported no cover; affordable drinks')).toBeNull()
    expect(shortPrice('Pay what you like')).toBe('Pay what you like')
  })
})

describe('usdApprox', () => {
  it('converts yen and won to whole dollars', () => {
    expect(usdApprox(parsePrice('¥1,500'), rates)).toBe('≈ $10')
    expect(usdApprox(parsePrice('₩13,000'), rates)).toBe('≈ $10')
    expect(usdApprox(parsePrice('¥1,500-¥3,000'), rates)).toBe('≈ $10-20')
    expect(usdApprox(parsePrice('¥100'), rates)).toBe('≈ $1') // never "$0"
    expect(usdApprox(parsePrice('¥100-¥150'), rates)).toBe('≈ $1')
  })

  it('leaves dollar prices alone', () => {
    expect(usdApprox(parsePrice('$5 entry'), rates)).toBeNull()
    expect(usdApprox(null, rates)).toBeNull()
  })
})

describe('parseMapsLink', () => {
  it('prefers the place pin over the view centre', () => {
    const url = 'https://www.google.com/maps/place/Ichiran+Shibuya/@35.6614,139.6997,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d35.661432!4d139.701201!16s'
    expect(parseMapsLink(url)).toEqual({ lat: 35.661432, lon: 139.701201 })
  })

  it('reads @, q=, query= (encoded) and bare coordinates', () => {
    expect(parseMapsLink('https://www.google.com/maps/@35.6595,139.7005,15z')).toEqual({ lat: 35.6595, lon: 139.7005 })
    expect(parseMapsLink('https://maps.google.com/?q=35.6812,139.7671')).toEqual({ lat: 35.6812, lon: 139.7671 })
    expect(parseMapsLink('https://www.google.com/maps/search/?api=1&query=21.2766%2C-157.8277')).toEqual({ lat: 21.2766, lon: -157.8277 })
    expect(parseMapsLink('37.56650, 126.97800')).toEqual({ lat: 37.5665, lon: 126.978 })
  })

  it('returns null for short links, plain text and impossible coordinates', () => {
    expect(parseMapsLink('https://maps.app.goo.gl/AbC123xyz')).toBeNull()
    expect(parseMapsLink('Shibuya')).toBeNull()
    expect(parseMapsLink('https://www.google.com/maps/@95.1,200.2,15z')).toBeNull()
    expect(parseMapsLink('100%')).toBeNull()
  })
})

describe('lateTime and outsideFree', () => {
  it('moves small hours to the evening before when the day runs past midnight', () => {
    expect(lateTime('01:30', '2027-11-04')).toBe('25:30') // Tokyo, free until 02:00
    expect(lateTime('19:30', '2027-11-04')).toBe('19:30')
    expect(lateTime('01:30', '2027-10-28')).toBe('01:30') // Honolulu, free until 23:00
    expect(lateTime('', '2027-11-04')).toBe('')
  })

  it('saves late plans so the planner keeps them', () => {
    expect(planTimes('2027-10-28', '21:00', '00:30')).toEqual({ start: '21:00', end: '24:30' }) // Honolulu, free until 23:00
    expect(planTimes('2027-11-04', '23:00', '01:00')).toEqual({ start: '23:00', end: '25:00' })
    expect(planTimes('2027-11-04', '01:30', '')).toEqual({ start: '25:30', end: '26:00' }) // stops when free time ends
    expect(planTimes('2027-10-28', '21:30', '')).toEqual({ start: '21:30', end: '23:00' })
    expect(planTimes('2027-11-04', '19:00', '')).toEqual({ start: '19:00', end: '' }) // fits: the planner gives it 2 h
    expect(planTimes('2027-11-04', '03:00', '')).toEqual({ start: '27:00', end: '' }) // past the free time: the form warns
    expect(planTimes('2027-11-04', '10:00', '09:00')).toEqual({ start: '10:00', end: '09:00' }) // a typo: buildCustom says so
    expect(planTimes('2027-11-04', '', '09:00')).toEqual({ start: '', end: '' })
    for (const [d, s, e] of [['2027-10-28', '21:00', '00:30'], ['2027-11-04', '01:30', ''], ['2027-10-28', '21:30', '']]) {
      const t = planTimes(d, s, e)
      expect(outsideFree(d, t.start, t.end)).toBe(d === '2027-10-28' && e !== '') // 00:30 is past Honolulu's 23:00
    }
  })

  it('flags times outside the free window', () => {
    expect(outsideFree('2027-10-30', '10:00', '')).toBe(true) // still flying to Tokyo
    expect(outsideFree('2027-10-30', '19:00', '21:00')).toBe(false)
    expect(outsideFree('2027-10-29', '07:00', '10:00')).toBe(true) // runs into the airport run
    expect(outsideFree('2027-11-04', '', '')).toBe(false)
  })
})

describe('itemStatus', () => {
  const at = (date: string, hhmm: string) => instant(date, hhmm, 'tokyo')

  it('says when a place is open or opens, only while you are in its city', () => {
    const cafe = item({ hours: '10:30-21:00 daily' })
    expect(itemStatus(cafe, at('2027-11-03', '14:00'), true)).toEqual({ tone: 'ok', text: 'Open now, until 9 PM' })
    expect(itemStatus(cafe, at('2027-11-03', '09:00'), true)).toEqual({ tone: 'no', text: 'Closed, opens 10:30 AM' })
    expect(itemStatus(cafe, at('2027-11-03', '22:00'), true)).toEqual({ tone: 'no', text: 'Closed now' })
    expect(itemStatus(cafe, at('2027-11-03', '14:00'), false)).toBeNull()
  })

  it('carries a late bar past midnight', () => {
    expect(itemStatus(item({ hours: 'Daily 18:00-05:00' }), at('2027-11-03', '02:00'), true)).toEqual({ tone: 'ok', text: 'Open now, until 5 AM' })
  })

  it('gives events their next date, today or ended', () => {
    const ev = item({ kind: 'event', dates: [{ date: '2027-11-04', start: '19:00', end: '22:00' }] })
    expect(itemStatus(ev, at('2027-11-01', '12:00'), true)).toEqual({ tone: 'info', text: 'Thu, Nov 4 7 PM-10 PM' })
    expect(itemStatus(ev, at('2027-11-04', '12:00'), true)).toEqual({ tone: 'ok', text: 'Today 7 PM-10 PM' })
    expect(itemStatus(ev, at('2027-11-04', '20:00'), true)).toEqual({ tone: 'ok', text: 'On now, until 10 PM' })
    expect(itemStatus(ev, at('2027-11-05', '12:00'), true)).toEqual({ tone: 'no', text: 'Ended' })
    const run = item({ kind: 'event', dates: [{ date: '2027-10-31', end_date: '2027-11-07', start: null, end: null }] })
    expect(itemStatus(run, at('2027-11-02', '12:00'), false)).toEqual({ tone: 'ok', text: 'Today, until Sun, Nov 7' })
  })

  it('goes by when things end, with small hours counting as the night before', () => {
    const late = item({ kind: 'event', custom: true, dates: [{ date: '2027-11-04', start: '25:30', end: '27:00' }] }) // 01:30-03:00
    expect(itemStatus(late, at('2027-11-04', '20:00'), true)).toEqual({ tone: 'ok', text: 'Today 1:30 AM-3 AM' })
    expect(itemStatus(late, at('2027-11-05', '00:30'), true)).toEqual({ tone: 'ok', text: 'Today 1:30 AM-3 AM' })
    expect(itemStatus(late, at('2027-11-05', '02:00'), true)).toEqual({ tone: 'ok', text: 'On now, until 3 AM' })
    expect(itemStatus(late, at('2027-11-05', '03:30'), true)).toEqual({ tone: 'no', text: 'Ended' })
    const party = item({ kind: 'event', dates: [{ date: '2027-10-30', start: '22:00', end: '02:00' }] })
    expect(itemStatus(party, at('2027-10-31', '01:00'), true)).toEqual({ tone: 'ok', text: 'On now, until 2 AM' })
    const weekly = item({ kind: 'event', dates: [{ date: '2027-11-03', start: '19:15', end: '21:00' }, { date: '2027-11-10', start: '19:15', end: '21:00' }] })
    expect(itemStatus(weekly, at('2027-11-03', '22:30'), true)).toEqual({ tone: 'info', text: 'Wed, Nov 10 7:15 PM-9 PM' })
  })

  it('says a run is closed once its hours are over for the day', () => {
    const run = item({ kind: 'event', hours: 'Closed Mondays', dates: [{ date: '2027-10-27', end_date: '2027-11-02', start: '10:00', end: '18:00' }] })
    expect(itemStatus(run, at('2027-10-31', '20:05'), true)).toEqual({ tone: 'no', text: 'Closed now, opens 10 AM Tue, Nov 2' }) // Nov 1 is a Monday
    expect(itemStatus(run, at('2027-11-01', '20:05'), true)).toEqual({ tone: 'no', text: 'Closed now, opens 10 AM tomorrow' })
    expect(itemStatus(run, at('2027-11-01', '20:05'), false)).toEqual({ tone: 'info', text: 'Tue, Nov 2 10 AM-6 PM' })
    expect(itemStatus(run, at('2027-11-02', '12:00'), true)).toEqual({ tone: 'ok', text: 'On now, until 6 PM' })
    const hours = item({ kind: 'event', hours: 'About 10:00-20:00', dates: [{ date: '2027-10-30', end_date: '2027-11-12', start: null, end: null }] })
    expect(itemStatus(hours, at('2027-11-03', '15:00'), true)).toEqual({ tone: 'ok', text: 'On now, until 8 PM' })
    expect(itemStatus(hours, at('2027-11-03', '21:00'), true)).toEqual({ tone: 'no', text: 'Closed now, opens 10 AM tomorrow' })
  })

  it("doesn't call a place closed when its hours can't be read", () => {
    const arcade = item({ city: 'seoul', tags: ['nightlife'], hours: 'Most open until late night' })
    expect(itemStatus(arcade, instant('2027-11-15', '12:00', 'seoul'), true)).toEqual({ tone: 'maybe', text: 'Hours unclear' })
    expect(itemStatus(arcade, instant('2027-11-15', '20:00', 'seoul'), true)).toEqual({ tone: 'maybe', text: 'Likely open, hours unclear' })
    const shut = item({ hours: 'Closed Wednesdays' })
    expect(itemStatus(shut, at('2027-11-03', '12:00'), true)).toEqual({ tone: 'no', text: 'Closed now' }) // a Wednesday
  })
})

describe('map links for custom plans', () => {
  const plan = (over: Partial<Item>) => item({ kind: 'event', custom: true, title: 'Karaoke with Kenji', ...over })

  it('uses a pasted Google Maps link, else the area, never the title', () => {
    const short = plan({ url: 'https://maps.app.goo.gl/AbC123', area: 'Shibuya' })
    expect(mainNav(short)).toEqual({ href: 'https://maps.app.goo.gl/AbC123', label: 'Directions' })
    expect(mapsLink(short)).toBe('https://maps.app.goo.gl/AbC123')
    expect(mainNav(plan({ area: 'Shibuya' }))!.href).toBe('https://www.google.com/maps/search/?api=1&query=Shibuya%20Tokyo')
    expect(mainNav(plan({ city: 'seoul', area: 'Hongdae' }))).toEqual({ href: 'https://map.naver.com/p/search/Hongdae', label: 'Naver Map' })
    expect(mainNav(plan({}))).toBeNull()
    expect(mapPlace(plan({}))).toBeNull()
  })

  it('routes to coordinates when it has them, and leaves ideas alone', () => {
    expect(mainNav(plan({ lat: 35.66, lon: 139.7, url: 'https://maps.app.goo.gl/AbC123' }))!.href).toContain('destination=35.66,139.7')
    expect(mapsLink(plan({ url: 'https://example.com/menu' }))).toBeNull()
    const idea = item({ title: 'Ichiran', area: 'Shibuya', url: 'https://maps.app.goo.gl/x' })
    expect(mapPlace(idea)).toBe(idea)
    expect(mapsLink(idea)).toBeNull()
  })

  it('only ever links to web pages, whatever a friend saved', () => {
    expect(mapsLink(plan({ url: 'javascript:alert(1)//maps.app.goo.gl' }))).toBeNull()
    expect(mainNav(plan({ url: 'javascript:alert(1)//maps.app.goo.gl' }))).toBeNull()
    expect(['https://example.com/book', 'http://x.jp', 'javascript:alert(1)', 'data:text/html,x', 5, null].map(isWeb)).toEqual([true, true, false, false, false, false])
  })
})

describe('whoIsIn', () => {
  it('names people, with you last', () => {
    expect(whoIsIn([], 'me')).toBe('')
    expect(whoIsIn(['kenji'], 'me')).toBe('Kenji is in')
    expect(whoIsIn(['me'], 'me')).toBe('You are in')
    expect(whoIsIn(['alex', 'kenji', 'mia'], 'alex')).toBe('Kenji, Mia and you are in')
  })
})

describe('ago', () => {
  const now = Date.parse('2027-11-04T12:00:00Z')
  it('is short', () => {
    expect(ago('2027-11-04T11:59:40Z', now)).toBe('1 min ago')
    expect(ago('2027-11-04T09:00:00Z', now)).toBe('3 h ago')
    expect(ago('2027-11-01T09:00:00Z', now)).toBe('Mon, Nov 1')
    expect(ago('nonsense', now)).toBe('')
  })
})
