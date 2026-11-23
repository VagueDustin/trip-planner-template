import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'

// sync.ts reads who's signed in and whether it runs under `npm run dev` when it loads, so each
// test loads a fresh copy as a signed-in owner.
const store = new Map<string, string>()
const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) }
const json = (k: string) => JSON.parse(store.get(k) ?? 'null')

beforeEach(() => {
  store.clear()
  store.set('me', JSON.stringify({ user: 'boss', role: 'owner' }))
  vi.stubEnv('DEV', false)
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('dispatchEvent', vi.fn())
  vi.resetModules()
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals() })

describe('apply', () => {
  it('re-renders only when the server copy changed', async () => {
    const { apply } = await import('./sync')
    apply({ rev: 3, data: { starred: ['a'], rsvp: { x: ['pal'] } } })
    expect(dispatchEvent).toHaveBeenCalledTimes(1)
    apply({ rev: 3, data: { starred: ['a'], rsvp: { x: ['pal'] } } }) // the next poll
    expect(dispatchEvent).toHaveBeenCalledTimes(1)
    apply({ rev: 4, data: { starred: ['a'], rsvp: { x: ['pal', 'kim'] } } }) // a friend is in
    expect(dispatchEvent).toHaveBeenCalledTimes(2)
    expect(json('state-rev')).toBe(4)
    expect(json('state-prev')).toEqual({ starred: ['a'], done: [] })
  })

  it('keeps the copy each key was last synced at, so an upload sends only its own changes', async () => {
    const { apply } = await import('./sync')
    const ov = { pin: { x: { date: '2027-11-01', slot: 'evening' } } }
    store.set('state-dirty', JSON.stringify(['journal']))
    store.set('journal', JSON.stringify([{ id: 'mine' }]))
    store.set('state-prev', JSON.stringify({ journal: [] }))
    apply({ rev: 7, data: { 'plan-overrides': ov, journal: [{ id: 'theirs' }] } })
    expect(json('state-prev')).toEqual({ starred: [], done: [], 'plan-overrides': ov, journal: [] }) // journal: still the copy the edit was made on
    expect(json('journal')).toEqual([{ id: 'mine' }])
  })

  it('sends its newer copy up when the server went back to an older one', async () => {
    vi.useFakeTimers()
    const { apply } = await import('./sync')
    store.set('state-rev', '50')
    store.set('state-prev', JSON.stringify({ journal: [{ id: 'j1' }] }))
    store.set('journal', JSON.stringify([{ id: 'j1' }, { id: 'j2' }]))
    store.set('starred', '["a"]')
    const bodies: { base: number; set: Record<string, unknown>; prev?: Record<string, unknown> }[] = []
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)))
      return new Response(JSON.stringify({ rev: 13, data: { journal: [{ id: 'j1' }, { id: 'j2' }], starred: ['a'] } }), { status: 200 })
    }))
    apply({ rev: 12, data: { journal: [{ id: 'j0' }] } }) // restored from an hourly backup
    expect(json('journal')).toEqual([{ id: 'j1' }, { id: 'j2' }])
    await vi.advanceTimersByTimeAsync(0)
    expect(bodies).toHaveLength(1)
    expect(bodies[0].set).toEqual({ journal: [{ id: 'j1' }, { id: 'j2' }], starred: ['a'] })
    expect(bodies[0].prev).toEqual({}) // merged in whole, not as changes since a copy the server no longer has
    expect(bodies[0].base).not.toBe(12)
    expect(json('state-rev')).toBe(13)
    expect(json('state-dirty')).toEqual([])
  })

  it("takes a new epoch for a restore though others' saves moved rev past this device's", async () => {
    vi.useFakeTimers()
    store.set('me', JSON.stringify({ user: 'jordan', role: 'viewer' }))
    store.set('state-rev', '100')
    store.set('state-epoch', '"old"')
    const mine = { pin: { x: { date: '2027-11-01', slot: 'evening' } } }
    store.set('mine:plan-overrides', JSON.stringify(mine)) // his edits from revs 91 to 100, all synced
    const bodies: { base: number; set: Record<string, unknown>; prev?: Record<string, unknown> }[] = []
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body))
      bodies.push(body)
      return new Response(JSON.stringify({ rev: 102, epoch: 'new', from: 90, data: body.set }))
    }))
    const { apply } = await import('./sync')
    apply({ rev: 101, epoch: 'new', from: 90, data: { 'mine:plan-overrides': {} } }) // the rev-90 backup, plus others' re-uploads
    expect(json('mine:plan-overrides')).toEqual(mine)
    await vi.advanceTimersByTimeAsync(0)
    expect(bodies).toHaveLength(1)
    expect(bodies[0]).toMatchObject({ set: { 'mine:plan-overrides': mine }, prev: {} })
    expect(json('state-epoch')).toBe('new')
    expect(json('state-rev')).toBe(102)
  })

  it('takes the server copy after a restore when this device last synced before that backup', async () => {
    vi.useFakeTimers()
    store.set('state-rev', '80')
    store.set('state-epoch', '"old"')
    store.set('starred', '["a"]')
    vi.stubGlobal('fetch', vi.fn())
    const { apply } = await import('./sync')
    apply({ rev: 91, epoch: 'new', from: 90, data: { starred: ['a', 'b'] } }) // the backup has revs 81 to 90 this device never saw
    await vi.advanceTimersByTimeAsync(0)
    expect(json('starred')).toEqual(['a', 'b'])
    expect(fetch).not.toHaveBeenCalled()
    expect([json('state-epoch'), json('state-rev')]).toEqual(['new', 91])
  })

  it('sends back flights saved after the backup though nothing else moved rev since', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('navigator', { onLine: true })
    store.set('me', JSON.stringify({ user: 'riley', role: 'viewer' }))
    store.set('state-rev', '90')
    store.set('state-epoch', '"old"')
    const trip = { stays: [] }
    const calls: { url: string; body: { trip?: unknown; set?: Record<string, unknown> } }[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body))
      calls.push({ url, body })
      const trips = { riley: trip }
      if (url === '/api/trip') return new Response(JSON.stringify({ rev: calls.length === 1 ? 91 : 92, epoch: calls.length === 1 ? 'old' : 'new', from: 90, data: { trips }, trips }))
      return new Response(JSON.stringify({ rev: 93, epoch: 'new', from: 90, data: { ...body.set, trips } }))
    }))
    const { apply } = await import('./sync')
    const { saveTrip } = await import('./social')
    await saveTrip(trip) // rev 91
    expect(json('state-rev')).toBe(91)
    apply({ rev: 91, epoch: 'new', from: 90, data: { trips: {} } }) // started over from rev 90, and someone saved since
    await vi.advanceTimersByTimeAsync(0)
    expect(calls.map((c) => c.url)).toEqual(['/api/trip', '/api/trip'])
    expect(calls[1].body).toEqual({ user: 'riley', trip })
    expect(json('trips')).toEqual({ riley: trip })
  })

  it('takes the first epoch it sees as it comes, not as a restore', async () => {
    store.set('state-rev', '5')
    vi.stubGlobal('fetch', vi.fn())
    const { apply } = await import('./sync')
    apply({ rev: 6, epoch: 'e1', data: { starred: ['a'] } })
    expect(json('starred')).toEqual(['a'])
    expect(json('state-epoch')).toBe('e1')
    expect(fetch).not.toHaveBeenCalled()
  })

  it('sends back the flights and stays the backup lacks, before the rest', async () => {
    vi.useFakeTimers()
    store.set('state-rev', '50')
    store.set('starred', '["a"]')
    const mine = { flights: [{ id: 'new' }] }, jordan = { stays: [{ id: 's1' }] }, sam = { stays: [{ id: 'l2' }] }
    store.set('trips', JSON.stringify({ boss: mine, jordan, sam }))
    const calls: { url: string; body: { user?: string; trip?: unknown; set?: Record<string, unknown> } }[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body))
      calls.push({ url, body })
      if (url === '/api/trip') return new Response(JSON.stringify({ trips: { boss: mine, jordan } }))
      return new Response(JSON.stringify({ rev: 13, data: { ...body.set, trips: { boss: mine, jordan, sam: { stays: [] } } } }))
    }))
    const { apply } = await import('./sync')
    // Restored from a backup taken before they were entered; Sam has changed hers since this device synced.
    apply({ rev: 12, data: { trips: { boss: { flights: [{ id: 'old' }] }, sam: { stays: [] } } } })
    await vi.advanceTimersByTimeAsync(0)
    expect(calls.map((c) => c.url)).toEqual(['/api/trip', '/api/trip', '/api/state'])
    expect(calls.slice(0, 2).map((c) => c.body)).toEqual([{ user: 'boss', trip: mine }, { user: 'jordan', trip: jordan }]) // yours, and the ones it lacks
    expect(json('trips')).toEqual({ boss: mine, jordan, sam: { stays: [] } })
  })
})

describe('push', () => {
  it('moves to the new revision, sends prev, and uploads edits made meanwhile right after', async () => {
    vi.useFakeTimers()
    const { apply, persist } = await import('./sync')
    apply({ rev: 3, data: { starred: ['a'] } })
    const bodies: { base: number; set: Record<string, unknown>; prev?: Record<string, unknown> }[] = []
    let release = () => {}
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body))
      bodies.push(body)
      if (bodies.length === 1) await new Promise<void>((ok) => { release = ok }) // hold the first upload
      return new Response(JSON.stringify({ rev: body.base + 1, data: body.set }), { status: 200 })
    }))
    persist('starred', ['a', 'b'])
    await vi.advanceTimersByTimeAsync(800)
    persist('starred', ['a', 'b', 'c']) // starred again while the first upload is on its way
    await vi.advanceTimersByTimeAsync(800)
    release()
    await vi.advanceTimersByTimeAsync(0)
    expect(json('state-rev')).toBe(4) // though starred is still waiting to go up
    expect(json('state-dirty')).toEqual(['starred'])
    await vi.advanceTimersByTimeAsync(800)
    expect(bodies).toHaveLength(2)
    expect(bodies[0]).toMatchObject({ base: 3, prev: { starred: ['a'] } })
    expect(bodies[1]).toMatchObject({ base: 4, set: { starred: ['a', 'b', 'c'] }, prev: { starred: ['a', 'b'] } })
    expect(json('state-dirty')).toEqual([])
  })

  it('ignores a poll answered before an upload landed', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('addEventListener', vi.fn())
    vi.stubGlobal('document', { addEventListener: vi.fn(), visibilityState: 'visible' })
    store.set('state-rev', '10')
    let answer = (_: Response) => {}
    let puts = 0
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/me') return new Response(JSON.stringify({ user: 'boss', role: 'owner' }))
      if (init?.method === 'PUT') return new Response(JSON.stringify({ rev: 10 + ++puts, data: { starred: ['a'] } }))
      return new Promise<Response>((ok) => { answer = ok }) // the poll, slow
    }))
    const { persist, startSync } = await import('./sync')
    void startSync()
    await vi.advanceTimersByTimeAsync(0)
    persist('starred', ['a'])
    await vi.advanceTimersByTimeAsync(800)
    expect(json('state-rev')).toBe(11)
    answer(new Response(JSON.stringify({ rev: 10, data: {} })))
    await vi.advanceTimersByTimeAsync(1000)
    expect(puts).toBe(1) // not taken for a server that went back to an older copy, so nothing goes up again
    expect(json('state-rev')).toBe(11)
    expect(json('state-dirty')).toEqual([])
    expect(json('starred')).toEqual(['a'])
  })

  it('ignores a poll answered before a write straight to the server (lib/social.ts) landed', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('addEventListener', vi.fn())
    vi.stubGlobal('document', { addEventListener: vi.fn(), visibilityState: 'visible' })
    vi.stubGlobal('navigator', { onLine: true })
    store.set('state-rev', '10')
    const trip = { stays: [] }
    let answer = (_: Response) => {}
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === '/api/me') return new Response(JSON.stringify({ user: 'boss', role: 'owner' }))
      if (url === '/api/trip') return new Response(JSON.stringify({ rev: 11, data: { trips: { boss: trip } }, trips: { boss: trip } }))
      return new Promise<Response>((ok) => { answer = ok }) // the poll, slow
    }))
    const { startSync } = await import('./sync')
    const { saveTrip } = await import('./social')
    void startSync()
    await vi.advanceTimersByTimeAsync(0)
    await saveTrip(trip)
    answer(new Response(JSON.stringify({ rev: 10, data: { trips: {} } })))
    await vi.advanceTimersByTimeAsync(0)
    expect(json('trips')).toEqual({ boss: trip }) // not put back to the copy from before the save
  })

  it('sends the synced copy of every key it uploads', async () => {
    vi.useFakeTimers()
    const { apply, persist } = await import('./sync')
    const pin = { x: { date: '2027-11-01', slot: 'evening' } }
    apply({ rev: 3, data: { 'plan-overrides': { pin }, bookings: { a: { booked: true } } } })
    const bodies: { prev?: Record<string, unknown> }[] = []
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body))
      bodies.push(body)
      return new Response(JSON.stringify({ rev: 4, data: body.set }), { status: 200 })
    }))
    persist('plan-overrides', { pin: {} })
    persist('custom', [{ id: 'custom-1' }])
    await vi.advanceTimersByTimeAsync(800)
    expect(bodies[0].prev).toEqual({ 'plan-overrides': { pin } }) // custom had no synced copy yet
  })
})

describe('startSync', () => {
  it("drops the last person's own plan and lens when someone else signs in", async () => {
    vi.useFakeTimers()
    vi.stubGlobal('addEventListener', vi.fn())
    vi.stubGlobal('document', { addEventListener: vi.fn(), visibilityState: 'visible' })
    store.set('me', JSON.stringify({ user: 'jordan', role: 'viewer' }))
    store.set('mine:plan-overrides', JSON.stringify({ pin: { a: { date: '2027-11-01', slot: 'evening' } } }))
    store.set('mine:custom', '[]')
    store.set('lens', '"jordan"')
    store.set('state-epoch', '"e1"')
    vi.stubGlobal('fetch', vi.fn(async (url: string) =>
      url === '/api/me' ? new Response(JSON.stringify({ user: 'riley', role: 'viewer' })) : new Response('', { status: 502 })))
    const { startSync, STATE_EVENT } = await import('./sync')
    await startSync() // and the pull that would have replaced them fails
    for (const k of ['mine:plan-overrides', 'mine:custom', 'lens', 'state-epoch']) expect(store.has(k)).toBe(false)
    expect((dispatchEvent as Mock).mock.calls.some(([e]) => e.type === STATE_EVENT)).toBe(true) // overrides.ts re-reads
  })
})

describe('signOut', () => {
  const deleted: string[] = []
  const submit = vi.fn()
  beforeEach(() => {
    deleted.length = 0
    vi.stubGlobal('caches', { keys: async () => ['workbox-precache-v2-x', 'map-tiles', 'map-style', 'thumbs'], delete: async (k: string) => deleted.push(k) })
    vi.stubGlobal('alert', vi.fn())
    vi.stubGlobal('document', { createElement: () => ({ submit }), body: { append: () => {} } })
  })
  const online = (onLine: boolean) => vi.stubGlobal('navigator', { onLine, serviceWorker: { getRegistrations: async () => [] } })

  it('refuses while offline', async () => {
    online(false)
    store.set('starred', '["a"]')
    await (await import('./sync')).signOut()
    expect(alert).toHaveBeenCalled()
    expect(store.get('starred')).toBe('["a"]')
    expect(submit).not.toHaveBeenCalled()
  })

  it('drops the trip and the app cache but keeps saved map areas and photos', async () => {
    online(true)
    store.set('starred', '["a"]')
    await (await import('./sync')).signOut()
    expect(store.has('starred')).toBe(false)
    expect(deleted).toEqual(['workbox-precache-v2-x'])
    expect(submit).toHaveBeenCalled()
  })
})
