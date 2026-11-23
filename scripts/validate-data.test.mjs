import { describe, expect, it } from 'vitest'
import { checkItem } from './validate-data.mjs'

const good = {
  id: 'seoul-test', kind: 'event', title: 'Test', title_local: null, city: 'seoul', area: 'Hongdae', lat: 37.55786, lon: 126.9264,
  tags: ['anime'], summary: 'Fits.', tips: null, price: null, url: 'https://example.com/', booking_url: null, hours: null,
  duration_min: 60, best_time: 'afternoon', booking: null, dates: [{ date: '2027-11-13', end_date: '2027-11-20', start: '10:00', end: null }],
  sources: ['https://example.com/'], confidence: 'verified', checked: '2027-10-22',
}

describe('validate-data', () => {
  it('accepts a schema-shaped item', () => {
    expect(checkItem(good)).toEqual([])
  })

  it('reports each kind of problem', () => {
    const dash = String.fromCharCode(0x2014)
    const bad = checkItem({ ...good, id: 'tokyo-test', tags: ['anime', 'karaoke'], lat: 35.68, lon: 139.76, booking_url: 'not a url',
      best_time: 'noon', summary: `Fits ${dash} well.`, extra: 1, dates: [{ date: '2027-11-09', start: '9:00', end: null }] })
    expect(bad).toEqual(expect.arrayContaining([
      'unknown key "extra"',
      'id does not start with "seoul-"',
      'best_time "noon" is not one of sunrise, morning, afternoon, sunset, evening, night, any, null',
      'tag "karaoke" is not allowed',
      'coordinates 35.68, 139.76 are outside the seoul region',
      'booking_url "not a url" is not a valid http(s) URL',
      'dates[0].start "9:00" is not HH:MM or null',
      'dates[0] 2027-11-09 is outside the seoul stay (2027-11-12 to 2027-11-20)',
      'summary contains an em or en dash',
    ]))
  })

  it('finds duplicate ids across files and lets day trips range wider', () => {
    const ids = new Map([['seoul-test', 'a.json']])
    expect(checkItem(good, ids)).toContain('duplicate id (also in a.json)')
    const busan = { ...good, lat: 35.17, lon: 129.13 }
    expect(checkItem(busan)).toContain('coordinates 35.17, 129.13 are outside the seoul region')
    expect(checkItem({ ...busan, tags: ['games', 'day-trip'] })).toEqual([])
  })
})
