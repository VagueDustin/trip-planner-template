import { afterEach, describe, expect, it, vi } from 'vitest'
import { bookingList, bookingRule, readMarks, tripWindow } from './bookings'
import { ITEMS } from '../data/load'
import type { Item } from '../data/types'

const item = (id: string, over: Partial<Item> = {}): Item => ({
  id, kind: 'place', title: id, city: 'tokyo', lat: null, lon: null, tags: [], summary: '',
  dates: [], confidence: 'verified', booking: 'required', ...over,
})

describe('tripWindow', () => {
  it('uses the whole stay for places and clips event dates to it', () => {
    expect(tripWindow(item('a'))).toEqual(['2027-10-30', '2027-11-08'])
    expect(tripWindow(item('h', { city: 'honolulu' }))).toEqual(['2027-10-27', '2027-10-29'])
    const run = item('e', { kind: 'event', dates: [{ date: '2027-10-25', end_date: '2027-11-03', start: null, end: null }] })
    expect(tripWindow(run)).toEqual(['2027-10-30', '2027-11-03'])
    const only = item('g', { only_dates: true, dates: [{ date: '2027-10-31', end_date: '2027-11-02', start: null, end: null }] })
    expect(tripWindow(only)).toEqual(['2027-10-31', '2027-11-02'])
  })
})

describe('bookingRule', () => {
  it('keeps the sentences about booking', () => {
    const tips = 'Closed Mondays. Huwon is by guided tour; book online ahead since slots fill. Bring water.'
    expect(bookingRule(tips)).toBe('Huwon is by guided tour; book online ahead since slots fill.')
    expect(bookingRule('Reserve at gostateparks.hawaii.gov: entry $5. Bring water.')).toBe('Reserve at gostateparks.hawaii.gov: entry $5.')
    expect(bookingRule('Wear shoes. Go early.')).toBe('')
    expect(bookingRule(null)).toBe('')
  })
})

describe('bookingList', () => {
  const items = [
    item('seoul-late', { city: 'seoul' }),
    item('tokyo-recommended', { booking: 'recommended' }),
    item('tokyo-required'),
    item('tokyo-event', { kind: 'event', dates: [{ date: '2027-11-06', start: '10:00', end: '17:00' }] }),
    item('honolulu-hike', { city: 'honolulu' }),
    item('walk-in', { booking: 'walk-in' }),
    item('advice', { advice: true }),
  ]

  it('lists unbooked first, then the soonest, required before recommended', () => {
    const ids = bookingList(items, { 'honolulu-hike': { booked: true } }).map((b) => b.item.id)
    expect(ids).toEqual(['tokyo-required', 'tokyo-recommended', 'tokyo-event', 'seoul-late', 'honolulu-hike'])
  })

  it('drops what can no longer happen and carries notes', () => {
    const list = bookingList(items, { 'tokyo-event': { note: 'ABC123' } }, '2027-11-07')
    expect(list.map((b) => b.item.id)).toEqual(['tokyo-required', 'tokyo-recommended', 'seoul-late'])
    expect(bookingList(items, { 'tokyo-event': { note: 'ABC123' } }).find((b) => b.item.id === 'tokyo-event')?.note).toBe('ABC123')
  })

  it('finds a booking rule in the tips of every required item in the real data', () => {
    const list = bookingList(ITEMS, {})
    expect(list.length).toBeGreaterThan(20)
    for (const b of list.filter((b) => b.item.booking === 'required')) expect(b.rule, b.item.id).not.toBe('')
  })
})

describe('readMarks', () => {
  afterEach(() => vi.unstubAllGlobals())
  it('survives missing, corrupt or blocked storage', () => {
    vi.stubGlobal('localStorage', { getItem: () => '[1,2]' })
    expect(readMarks()).toEqual({})
    vi.stubGlobal('localStorage', { getItem: () => '{oops' })
    expect(readMarks()).toEqual({})
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked') } })
    expect(readMarks()).toEqual({})
  })
})
