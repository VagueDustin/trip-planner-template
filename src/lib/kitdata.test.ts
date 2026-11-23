import { describe, expect, it, vi } from 'vitest'
import { fetchAll, KITS, kitsAhead, phoneParts, type Phrase } from '../views/KitView'
import phrases from '@trip/kit/phrases.json'

const raw = import.meta.glob<string>('@trip/kit/*.json', { query: '?raw', import: 'default', eager: true })
const tels = (text: string, cc?: string) => phoneParts(text, cc).flatMap((p) => (typeof p === 'string' ? [] : [p.tel]))

describe('kit data', () => {
  it('has a sheet per stop with the required sections', () => {
    expect(KITS.map((k) => k.city).sort()).toEqual(['honolulu', 'kyoto', 'seoul', 'tokyo'])
    for (const k of KITS) {
      expect(['USD', 'JPY', 'KRW']).toContain(k.currency)
      for (const id of ['entry', 'transit', 'money', 'emergency']) expect(k.sections.map((s) => s.id), k.country).toContain(id)
    }
    for (const k of KITS.filter((k) => k.city !== 'honolulu'))
      for (const id of ['last-trains', 'connectivity', 'etiquette']) expect(k.sections.map((s) => s.id), k.country).toContain(id)
  })

  it('gives every fact text, an https source and the check date', () => {
    for (const k of KITS) for (const s of k.sections) {
      expect(s.facts.length, `${k.country}/${s.id}`).toBeGreaterThan(0)
      for (const f of s.facts) {
        const where = `${k.country}/${s.id}/${f.label}`
        expect(f.label && f.text, where).toBeTruthy()
        expect(new URL(f.source).protocol, where).toBe('https:')
        expect(['2026-10-23', '2026-10-24', '2026-10-26', '2026-11-08'], where).toContain(f.checked)
      }
    }
  })

  it('makes every emergency section callable, with an embassy number in Japan and Korea', () => {
    for (const k of KITS) {
      const facts = k.sections.find((s) => s.id === 'emergency')!.facts
      expect(facts.flatMap((f) => tels(`${f.label} ${f.text}`)).length, k.country).toBeGreaterThan(0)
    }
    for (const [city, host, tel] of [['tokyo', 'jp.usembassy.gov', '+81332245000'], ['seoul', 'kr.usembassy.gov', '+8223974114']]) {
      const k = KITS.find((x) => x.city === city)!
      const embassy = k.sections.find((s) => s.id === 'emergency')!.facts.find((f) => /embassy/i.test(f.label))!
      expect(new URL(embassy.source).hostname, city).toBe(host)
      expect(tels(embassy.text, city === 'tokyo' ? '81' : '82'), city).toContain(tel)
    }
    // The big label buttons must dial from a US phone: emergency codes or international numbers (not Korea's 1330).
    for (const k of KITS) for (const f of k.sections.find((s) => s.id === 'emergency')!.facts)
      for (const t of tels(f.label)) expect(t, f.label).toMatch(/^(\+\d+|110|112|119|911)$/)
    expect(KITS.flatMap((k) => k.sections.find((s) => s.id === 'emergency')!.facts.flatMap((f) => tels(f.label))))
      .toEqual(expect.arrayContaining(['+8221330', '+815038162787', '+81332245000', '+8223974114']))
  })

  it('has about 40 complete phrases per language in known groups', () => {
    for (const lang of ['ja', 'ko'] as const) {
      const list: Phrase[] = phrases[lang]
      expect(list.length).toBeGreaterThanOrEqual(38)
      for (const p of list) {
        expect(Object.keys(phrases.groups), p.en).toContain(p.group)
        expect(p.native && p.roman && p.en, p.en).toBeTruthy()
        expect(p.native, p.en).toMatch(lang === 'ja' ? /[぀-ヿ一-鿿]/ : /[가-힯]/)
      }
      for (const g of ['bar', 'exchange', 'ordering', 'directions', 'photos', 'emergency'])
        expect(list.some((p) => p.group === g), `${lang} ${g}`).toBe(true)
    }
  })

  it('contains no em or en dashes', () => {
    const dashes = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`)
    expect(Object.keys(raw).length).toBe(5)
    for (const [f, text] of Object.entries(raw)) expect(text, f).not.toMatch(dashes)
  })
})

describe('kitsAhead', () => {
  const ahead = (iso: string) => kitsAhead(new Date(iso)).map((k) => k.city)

  it('keeps each stop until its flight takes off', () => {
    expect(ahead('2027-10-24T10:00:00-07:00')).toEqual(['honolulu', 'tokyo', 'seoul'])
    expect(ahead('2027-10-27T07:00:00-07:00')).toEqual(['tokyo', 'seoul']) // XX101 off
    expect(ahead('2027-11-01T20:05:00+09:00')).toEqual(['seoul'])
    expect(ahead('2027-11-12T09:00:00+09:00')).toEqual(['seoul']) // the Seoul flight is still to come
    expect(ahead('2027-11-15T12:00:00+09:00')).toEqual([])
  })

  it('leaves the Korea to-dos ahead while in Tokyo', () => {
    const facts = kitsAhead(new Date('2027-11-09T09:00:00+09:00')).flatMap((k) => k.sections.flatMap((s) => s.facts.filter((f) => f.urgent)))
    expect(facts.map((f) => f.label)).toContain('e-Arrival Card: required')
  })
})

describe('phoneParts', () => {
  it('links emergency codes and hyphenated numbers, keeping the text around them', () => {
    expect(phoneParts('Police 110, fire and ambulance 119')).toEqual(['Police ', { num: '110', tel: '110' }, ', fire and ambulance ', { num: '119', tel: '119' }])
    expect(phoneParts('Emergency 911')).toEqual(['Emergency ', { num: '911', tel: '911' }])
    expect(tels('Korea Travel Hotline 1330. From a US number dial +82-2-1330.')).toEqual(['1330', '+8221330'])
    expect(tels('Call +1-202-501-4444 or +1-888-407-4747.')).toEqual(['+12025014444', '+18884074747'])
  })

  it('turns local numbers international with the calling code, so they dial from a US line', () => {
    expect(tels('050-3816-2787 (+81-50-3816-2787 from a US number)', '81')).toEqual(['+815038162787', '+815038162787'])
    expect(tels('Seoul 02-397-4114', '82')).toEqual(['+8223974114'])
    expect(tels('Seoul 02-397-4114')).toEqual(['023974114'])
  })

  it('leaves prices, times, ranges, dates, codes and addresses alone', () => {
    for (const text of [
      'Carry ¥10,000-20,000.', 'about ₩65,000-100,000', 'Yamanote about 00:15-00:30', '18-20% tip', 'Nov 12-20 visit',
      'buses 6001/6015', 'flights XX101 and YP732', '2027-10-23', '1-10-5 Akasaka', 'chargers rated 100-240 V', 'a 24-hour pass $7.50',
      'about 4.712% on Oahu', 'FY2028', 'last entry 13:30', 'from ₩1,000 bills', 'fare 1,550 for 10 km',
    ]) expect(tels(text), text).toEqual([])
    expect(phoneParts('No numbers here.')).toEqual(['No numbers here.'])
  })
})

describe('fetchAll', () => {
  const ok = { ok: true, blob: async () => new Blob() } as Response

  it('fetches everything a few at a time, reporting progress and counting failures', async () => {
    let active = 0, peak = 0
    const get = vi.fn(async (url: string) => {
      peak = Math.max(peak, ++active)
      await new Promise((r) => setTimeout(r, 1))
      active--
      if (url === 'bad') throw new TypeError('Failed to fetch')
      return url === 'missing' ? ({ ok: false } as Response) : ok
    })
    const progress: number[] = []
    const urls = ['a', 'b', 'bad', 'c', 'missing', 'd', 'e']
    expect(await fetchAll(urls, (n) => progress.push(n), 3, get)).toBe(2)
    expect(get).toHaveBeenCalledTimes(urls.length)
    expect(peak).toBe(3)
    expect(progress).toEqual([1, 2, 3, 4, 5, 6, 7])
  })

  it('is done straight away with nothing to fetch', async () => {
    const onProgress = vi.fn()
    expect(await fetchAll([], onProgress)).toBe(0)
    expect(onProgress).not.toHaveBeenCalled()
  })
})
