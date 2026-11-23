import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { convert, FALLBACK, fetchRates, fmtMoney, readRates } from './currency'

const rates = { JPY: 150, KRW: 1400 }

function memoryStorage() {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k) }
}
const reply = (body: unknown, ok = true) => vi.fn(async () => ({ ok, status: ok ? 200 : 500, json: async () => body }))

describe('convert', () => {
  it('converts through USD in both directions', () => {
    expect(convert(1500, 'JPY', 'USD', rates)).toBeCloseTo(10)
    expect(convert(10, 'USD', 'KRW', rates)).toBeCloseTo(14000)
    expect(convert(1500, 'JPY', 'KRW', rates)).toBeCloseTo(14000)
    expect(convert(convert(1234, 'KRW', 'JPY', rates), 'JPY', 'KRW', rates)).toBeCloseTo(1234)
    expect(convert(5, 'USD', 'USD', rates)).toBe(5)
  })

  it('formats yen and won without decimals, dollars with cents', () => {
    expect(fmtMoney(1234.6, 'JPY')).toBe('¥1,235')
    expect(fmtMoney(14000, 'KRW')).toBe('₩14,000')
    expect(fmtMoney(9.876, 'USD')).toBe('$9.88')
  })
})

describe('rates cache', () => {
  beforeEach(() => vi.stubGlobal('localStorage', memoryStorage()))
  afterEach(() => vi.unstubAllGlobals())

  it('falls back to the built-in, clearly marked rate when never fetched', () => {
    expect(readRates()).toEqual(FALLBACK)
    expect(readRates().source).toBe('fallback')
  })

  it('falls back when the cache is corrupt or the storage throws', () => {
    localStorage.setItem('fx', '{not json')
    expect(readRates().source).toBe('fallback')
    localStorage.setItem('fx', JSON.stringify({ date: '2027-10-21', JPY: '150', KRW: 1400 }))
    expect(readRates().source).toBe('fallback')
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked') } })
    expect(readRates().source).toBe('fallback')
  })

  it('stores a good reply and serves it offline afterwards', async () => {
    vi.stubGlobal('fetch', reply({ amount: 1, base: 'USD', date: '2027-10-22', rates: { JPY: 151.2, KRW: 1390.5 } }))
    const live = await fetchRates()
    expect(live).toMatchObject({ date: '2027-10-22', JPY: 151.2, KRW: 1390.5, source: 'live' })

    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
    await expect(fetchRates()).rejects.toThrow()
    expect(readRates()).toMatchObject({ date: '2027-10-22', JPY: 151.2, KRW: 1390.5, source: 'cached' })
  })

  it('rejects bad replies without overwriting the cache', async () => {
    localStorage.setItem('fx', JSON.stringify({ date: '2027-10-19', JPY: 149, KRW: 1380, at: 1 }))
    vi.stubGlobal('fetch', reply({ date: '2027-10-22', rates: { JPY: null } }))
    await expect(fetchRates()).rejects.toThrow('unexpected')
    vi.stubGlobal('fetch', reply({}, false))
    await expect(fetchRates()).rejects.toThrow('500')
    expect(readRates()).toMatchObject({ date: '2027-10-19', JPY: 149, source: 'cached' })
  })
})
