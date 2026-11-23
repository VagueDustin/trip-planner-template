import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_BASES, readBases, saveBase } from './base'

const memory = () => {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }
}

describe('home base storage', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('saves, reads back and clears a base per city', () => {
    vi.stubGlobal('localStorage', memory())
    let b = saveBase({}, 'tokyo', { lat: 35.69, lon: 139.7, label: 'Hotel' })
    b = saveBase(b, 'seoul', { lat: 37.55, lon: 126.92, label: 'Hongdae' })
    expect(readBases()).toEqual(b)
    b = saveBase(b, 'tokyo', null)
    expect(readBases()).toEqual({ seoul: { lat: 37.55, lon: 126.92, label: 'Hongdae' } })
  })

  it('ignores malformed or unknown entries', () => {
    const s = memory()
    vi.stubGlobal('localStorage', s)
    s.setItem('homeBase', JSON.stringify({ tokyo: { lat: 'x', lon: 1, label: 'Bad' }, paris: { lat: 1, lon: 2, label: 'P' }, honolulu: { lat: 21.3, lon: -157.8, label: 'Ok' } }))
    expect(readBases()).toEqual({ ...DEFAULT_BASES, honolulu: { lat: 21.3, lon: -157.8, label: 'Ok' } })
    s.setItem('homeBase', 'null')
    expect(readBases()).toEqual(DEFAULT_BASES)
    s.setItem('homeBase', '{not json')
    expect(readBases()).toEqual(DEFAULT_BASES)
  })

  it("starts Korea at Sam's place until a stay is saved, and goes back to it when that's removed", () => {
    vi.stubGlobal('localStorage', memory())
    expect(readBases().seoul?.label).toBe("Sam's place")
    const b = saveBase({}, 'seoul', { lat: 37.55, lon: 126.92, label: 'Hongdae' })
    expect(readBases().seoul?.label).toBe('Hongdae')
    saveBase(b, 'seoul', null)
    expect(readBases().seoul?.label).toBe("Sam's place")
  })

  it('works without storage at all', () => {
    vi.stubGlobal('localStorage', undefined)
    expect(readBases()).toEqual(DEFAULT_BASES)
    expect(saveBase({}, 'tokyo', { lat: 1, lon: 2, label: 'X' })).toEqual({ tokyo: { lat: 1, lon: 2, label: 'X' } })
  })
})
