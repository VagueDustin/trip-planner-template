import { beforeEach, describe, expect, it, vi } from 'vitest'
import { deleteEntry, exportJournal, importJournal, loadJournal, parseEntry, parseJournal, saveEntry } from './journal'

const store = new Map<string, string>()
beforeEach(() => {
  store.clear()
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) })
  vi.stubGlobal('dispatchEvent', vi.fn())
})

const entry = { id: 'a', itemId: 'tokyo-x', title: 'Golden Gai', note: 'Tiny bars', rating: 5, at: '2027-11-01T13:30:00.000Z', lat: 35.69, lon: 139.70 }

describe('journal storage', () => {
  it('saves, replaces by id and deletes', () => {
    saveEntry(entry)
    saveEntry({ ...entry, id: 'b', title: 'Walk', itemId: undefined, rating: undefined, lat: undefined, lon: undefined })
    saveEntry({ ...entry, note: 'Tiny bars, go again' })
    expect(loadJournal().map((e) => [e.id, e.note])).toEqual([['a', 'Tiny bars, go again'], ['b', 'Tiny bars']])
    expect(loadJournal()[1]).not.toHaveProperty('lat')
    deleteEntry('a')
    expect(loadJournal().map((e) => e.id)).toEqual(['b'])
    expect(dispatchEvent).toHaveBeenCalled()
  })

  it('leaves a deletion marker that loads, saves and exports never show', () => {
    saveEntry(entry)
    saveEntry({ ...entry, id: 'b', title: 'Walk' })
    deleteEntry('a')
    const stored = () => JSON.parse(store.get('journal')!) as { id: string; deleted?: boolean }[]
    expect(stored().find((e) => e.id === 'a')).toMatchObject({ id: 'a', deleted: true })
    expect(loadJournal().map((e) => e.id)).toEqual(['b'])
    expect(JSON.parse(exportJournal()).entries.map((e: { id: string }) => e.id)).toEqual(['b'])
    saveEntry({ ...entry, id: 'c', title: 'Later' }) // another save keeps the marker
    expect(stored().filter((e) => e.deleted).map((e) => e.id)).toEqual(['a'])
    saveEntry(entry) // saving it again (an import of a backup) brings it back
    expect(stored().some((e) => e.deleted)).toBe(false)
    expect(loadJournal().map((e) => e.id).sort()).toEqual(['a', 'b', 'c'])
  })

  it('survives corrupt storage', () => {
    store.set('journal', '{not json')
    expect(loadJournal()).toEqual([])
    store.set('journal', JSON.stringify([entry, { title: 'no time' }, null]))
    expect(loadJournal()).toEqual([entry])
  })
})

describe('journal import validation', () => {
  it('keeps valid fields and drops bad ones', () => {
    expect(parseEntry({ ...entry, rating: 9, lat: 200, extra: 'x' })).toEqual({ id: 'a', itemId: 'tokyo-x', title: 'Golden Gai', note: 'Tiny bars', at: entry.at })
    expect(parseEntry({ ...entry, rating: 2.5, lon: undefined })).not.toHaveProperty('rating')
    expect(parseEntry({ ...entry, lon: undefined })).not.toHaveProperty('lat') // a lone latitude is no place
    expect(parseEntry({ ...entry, title: '  ' })).toBeNull()
    expect(parseEntry({ ...entry, at: 'yesterday' })).toBeNull()
    expect(parseEntry({ title: 'No id', at: entry.at })?.id).toMatch(/^[a-z0-9]+$/)
    expect(parseEntry('nope')).toBeNull()
  })

  it('reads an export or a bare array, rejects anything else, de-duplicates ids', () => {
    expect(parseJournal(JSON.parse(exportJournal([entry])))).toEqual([entry])
    expect(parseJournal([entry, { ...entry, title: 'dupe' }])).toEqual([entry])
    expect(() => parseJournal({ hello: 1 })).toThrow('Not a journal file')
    expect(() => importJournal('<html>')).toThrow('Not a JSON file')
    expect(() => importJournal('"' + 'x'.repeat(2_000_001) + '"')).toThrow('too big')
  })

  it('merges an import without overwriting what you already have', () => {
    saveEntry({ ...entry, note: 'newer edit' })
    const file = exportJournal([entry, { ...entry, id: 'c', title: 'Namsan', rating: 4 }])
    expect(importJournal(file)).toEqual({ added: 1, skipped: 1 })
    expect(loadJournal().map((e) => [e.id, e.note])).toEqual([['a', 'newer edit'], ['c', 'Tiny bars']])
  })
})
