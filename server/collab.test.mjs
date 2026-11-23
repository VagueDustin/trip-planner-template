// Friends working on the plan together: their own plans, adding to the group plan, trips, and the
// list of recent changes that notifications are sent from.
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ITEMS } from '../src/data/load.ts'
import { withSkip } from '../src/lib/edits.ts'
import { createTripServer, planChanges, viewFor } from './server.mjs'
import { hashPassword } from './util.mjs'

const dir = mkdtempSync(join(tmpdir(), 'trip-collab-'))
const root = join(dir, 'site'), data = join(dir, 'data')
let base = '', server
const cookies = {}
const tokyo = ITEMS.filter((i) => i.city === 'tokyo' && !i.advice && i.kind === 'place')
const seoul = ITEMS.find((i) => i.city === 'seoul' && !i.advice)

beforeAll(async () => {
  mkdirSync(root, { recursive: true })
  writeFileSync(join(root, 'index.html'), '<!doctype html>')
  mkdirSync(data, { recursive: true })
  const since = new Date(Date.now() - 1000).toISOString()
  writeFileSync(join(data, 'users.json'), JSON.stringify({
    alex: { role: 'owner', hash: await hashPassword('owner-pass-1'), since },
    jordan: { role: 'viewer', hash: await hashPassword('jordan-pass-1'), since },
    sam: { role: 'viewer', hash: await hashPassword('sam-pass-12'), since },
  }))
  ;({ server } = await createTripServer({ root, dataDir: data, env: {} }))
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
  base = `http://127.0.0.1:${server.address().port}`
  for (const [name, pw, ip] of [['alex', 'owner-pass-1', '10.1.0.1'], ['jordan', 'jordan-pass-1', '10.1.0.2'], ['sam', 'sam-pass-12', '10.1.0.3']]) {
    const r = await fetch(base + '/login', { method: 'POST', redirect: 'manual', body: new URLSearchParams({ username: name, password: pw }), headers: { 'cf-connecting-ip': ip } })
    cookies[name] = (r.headers.get('set-cookie') ?? '').split(';')[0]
  }
}, 20000)
afterAll(() => new Promise((ok) => server.close(ok)))

const call = (who, method, path, body) => fetch(base + path, { method, headers: { cookie: cookies[who], 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
const state = async (who) => (await (await call(who, 'GET', '/api/state')).json())

describe('your own plan', () => {
  it('friends save their own edits; everyone sees them in people, only they get them back as mine:*', async () => {
    const { rev } = await state('jordan')
    const mine = { pin: { [tokyo[0].id]: { date: '2027-11-04', slot: 'evening' } }, passed: { '2027-11-03': [tokyo[1].id] } }
    const r = await call('jordan', 'PUT', '/api/state', { base: rev, set: { 'mine:plan-overrides': mine, 'mine:custom': [] } })
    expect(r.status).toBe(200)
    const back = await r.json()
    expect(back.data['mine:plan-overrides']).toEqual(mine)
    expect((await state('sam')).data.people.jordan['plan-overrides']).toEqual(mine)
    expect((await state('sam')).data['mine:plan-overrides']).toBeUndefined()
    // ...and never the group plan.
    expect((await call('jordan', 'PUT', '/api/state', { base: back.rev, set: { starred: ['x'] } })).status).toBe(403)
    expect((await call('jordan', 'PUT', '/api/state', { base: back.rev, set: { 'mine:plan-overrides': [1] } })).status).toBe(400)
    expect((await call('jordan', 'PUT', '/api/state', { base: back.rev, set: { 'mine:plan-overrides': { passed: { '2027-11-03': 'x' } } } })).status).toBe(400)
  })

  it("stores a friend's own plans only as the app makes them, since everyone's app shows them", async () => {
    const { rev } = await state('jordan')
    const evil = { id: 'custom-evil', title: 'Lunch', city: 'tokyo', kind: 'place', hours: 5, tips: 7, booking_url: 'javascript:alert(1)', sources: [5, 'javascript:x'],
      url: 'javascript:alert(1)//maps.app.goo.gl', tags: ['x'.repeat(3900), 'food'], dates: [{ date: '2027-11-04', start: '12:00', end: null }], extra: 'x' }
    const gone = { id: 'custom-old', deleted: true, at: '2027-10-31T10:00:00.000Z' }
    const r = await call('jordan', 'PUT', '/api/state', { base: rev, set: { 'mine:custom': [evil, { ...evil, id: 'custom-crash', dates: [{ date: '2027-11-04', start: 5 }] },
      { ...evil, id: 'custom-mars', city: 'mars' }, { id: 'tokyo-ghibli-museum', title: 'Not mine', city: 'tokyo' }, gone] } })
    expect(r.status).toBe(200)
    const stored = (await state('sam')).data.people.jordan.custom
    expect(stored.map((c) => c.id)).toEqual(['custom-evil', 'custom-old'])
    expect(stored[0]).toMatchObject({ kind: 'event', custom: true, hours: null, tips: null, booking_url: null, sources: [], url: null, tags: ['x'.repeat(30), 'food'],
      dates: [{ date: '2027-11-04', start: '12:00', end: null }] })
    expect(stored[0]).not.toHaveProperty('extra')
    expect(stored[1]).toEqual(gone)
    // Sent again as it came back, it is stored unchanged.
    const again = await (await call('jordan', 'PUT', '/api/state', { base: (await r.json()).rev, set: { 'mine:custom': stored } })).json()
    expect(again.data['mine:custom']).toEqual(stored)
  })

  it("refuses a friend's own plan over 256 KB", async () => {
    const { rev } = await state('jordan')
    const r = await call('jordan', 'PUT', '/api/state', { base: rev, set: { 'mine:plan-overrides': { skip: { '2027-11-04': ['x'.repeat(300_000)] } } } })
    expect([r.status, (await r.json()).error]).toEqual([413, 'too-large'])
  })

  it("merges a friend's offline edit made on an older copy", async () => {
    const { rev, data } = await state('jordan')
    const prev = data['mine:plan-overrides']
    await call('jordan', 'PUT', '/api/state', { base: rev, set: { 'mine:plan-overrides': { ...prev, pace: { '2027-11-05': 'chill' } } } })
    const r = await (await call('jordan', 'PUT', '/api/state', { base: rev, prev: { 'mine:plan-overrides': prev },
      set: { 'mine:plan-overrides': { ...prev, skip: { '2027-11-06': ['x'] } } } })).json()
    expect(r.data['mine:plan-overrides']).toMatchObject({ pace: { '2027-11-05': 'chill' }, skip: { '2027-11-06': ['x'] } })
  })
})

describe('adding to the group plan', () => {
  it('friends add an idea or a plan of their own; it is announced, attributed and theirs to take back', async () => {
    const add = await call('jordan', 'POST', '/api/group', { itemId: tokyo[1].id, date: '2027-11-03', slot: 'evening' })
    expect(add.status).toBe(200)
    const after = await add.json()
    expect(after.data['plan-overrides'].pin[tokyo[1].id]).toEqual({ date: '2027-11-03', slot: 'evening', by: 'jordan' })
    expect((await call('sam', 'POST', '/api/group', { itemId: tokyo[1].id, date: '2027-11-05', slot: 'night' })).status).toBe(409)
    expect((await call('sam', 'POST', '/api/group', { itemId: seoul.id, date: '2027-11-03', slot: 'night' })).status).toBe(400)
    expect((await call('sam', 'POST', '/api/group', { itemId: tokyo[2].id, date: '2027-11-03', slot: 'brunch' })).status).toBe(400)

    const plan = await (await call('sam', 'POST', '/api/group', { plan: { title: 'Karaoke', date: '2027-11-03', start: '21:00', area: 'Shibuya' } })).json()
    const item = plan.data.custom.find((c) => c.id === plan.id)
    expect(item).toMatchObject({ title: 'Karaoke', by: 'sam', city: 'tokyo' })
    expect(plan.data['plan-overrides'].pin[plan.id]).toEqual({ date: '2027-11-03', slot: 'night', by: 'sam' })

    const { activity } = (await state('alex')).data
    expect(activity.map((a) => a.text)).toEqual(expect.arrayContaining([
      `Jordan added ${tokyo[1].title} to Wed, Nov 3 (evening)`, 'Sam added Karaoke to Wed, Nov 3 at 9 PM']))

    expect((await call('jordan', 'DELETE', `/api/group?id=${plan.id}`)).status).toBe(403)
    expect((await call('sam', 'DELETE', `/api/group?id=${plan.id}`)).status).toBe(200)
    const gone = (await state('alex')).data
    expect(gone['plan-overrides'].pin[plan.id]).toBeUndefined()
    expect(gone.custom.find((c) => c.id === plan.id)).toMatchObject({ deleted: true })
    expect((await call('alex', 'DELETE', `/api/group?id=${tokyo[1].id}`)).status).toBe(200) // the owner may take back anything
  })

  it("only unpins the owner's plan when a friend pinned it again and takes that back, and keeps the owner's Skip", async () => {
    const plan = await (await call('alex', 'POST', '/api/group', { plan: { title: 'Dinner with Kenji', date: '2027-11-08', start: '19:00' } })).json()
    const { rev, data } = await state('alex')
    // Skip on its day, as DayView does: unpinned and skipped there, still a plan.
    await call('alex', 'PUT', '/api/state', { base: rev, set: { 'plan-overrides': withSkip(data['plan-overrides'], '2027-11-08', plan.id) } })
    expect((await call('jordan', 'POST', '/api/group', { itemId: plan.id, date: '2027-11-08', slot: 'evening' })).status).toBe(200)
    expect((await state('alex')).data['plan-overrides'].skip['2027-11-08']).not.toContain(plan.id)
    expect((await call('jordan', 'DELETE', `/api/group?id=${plan.id}`)).status).toBe(200)
    const after = (await state('alex')).data
    expect(after['plan-overrides'].pin[plan.id]).toBeUndefined()
    expect(after['plan-overrides'].skip['2027-11-08']).toContain(plan.id)
    expect(after.custom.find((c) => c.id === plan.id)).toMatchObject({ title: 'Dinner with Kenji' })
    expect(after.custom.find((c) => c.id === plan.id).deleted).toBeUndefined()
  })

  it("keeps a friend's addition when the owner then saves from an older copy", async () => {
    const owner = await state('alex')
    await call('jordan', 'POST', '/api/group', { itemId: tokyo[3].id, date: '2027-11-07', slot: 'afternoon' })
    const ov = owner.data['plan-overrides'] ?? {}
    const r = await (await call('alex', 'PUT', '/api/state', { base: owner.rev, prev: { 'plan-overrides': ov },
      set: { 'plan-overrides': { ...ov, pace: { '2027-11-07': 'packed' } } } })).json()
    expect(r.data['plan-overrides'].pin[tokyo[3].id]).toMatchObject({ by: 'jordan' })
    expect(r.data['plan-overrides'].pace['2027-11-07']).toBe('packed')
  })
})

describe("a friend's limits", () => {
  it('40 things in the group plan at once and 30 changes a minute; none for the owner', async () => {
    const d = mkdtempSync(join(tmpdir(), 'trip-limits-'))
    const since = new Date(Date.now() - 1000).toISOString()
    writeFileSync(join(d, 'users.json'), JSON.stringify({ alex: { role: 'owner', hash: await hashPassword('owner-pass-1'), since },
      jordan: { role: 'viewer', hash: await hashPassword('jordan-pass-1'), since } }))
    const pin = Object.fromEntries(tokyo.slice(0, 40).map((i) => [i.id, { date: '2027-11-03', slot: 'evening', by: 'jordan' }]))
    writeFileSync(join(d, 'state.json'), JSON.stringify({ rev: 1, epoch: 'seeded', data: { 'plan-overrides': { pin } } }))
    const { server: s } = await createTripServer({ root, dataDir: d, env: {} })
    await new Promise((ok) => s.listen(0, '127.0.0.1', ok))
    const at = `http://127.0.0.1:${s.address().port}`, cookie = {}
    for (const [name, password] of [['alex', 'owner-pass-1'], ['jordan', 'jordan-pass-1']])
      cookie[name] = ((await fetch(at + '/login', { method: 'POST', redirect: 'manual', body: new URLSearchParams({ username: name, password }) })).headers.get('set-cookie') ?? '').split(';')[0]
    const send = (who, method, path, body) => fetch(at + path, { method, headers: { cookie: cookie[who], 'content-type': 'application/json' }, body: body && JSON.stringify(body) })
    const add = (who, i) => send(who, 'POST', '/api/group', { itemId: tokyo[i].id, date: '2027-11-04', slot: 'night' })

    const full = await add('jordan', 40)
    expect([full.status, (await full.json()).error]).toEqual([409, 'too-many'])
    expect((await add('alex', 40)).status).toBe(200)
    expect((await send('jordan', 'DELETE', `/api/group?id=${tokyo[0].id}`)).status).toBe(200)
    expect((await add('jordan', 41)).status).toBe(200) // room for one again
    // Three changes so far; the rest of the 30 go through, then one has to wait.
    for (let i = 0; i < 27; i++) expect((await send('jordan', 'PUT', '/api/rsvp', { id: tokyo[0].id, going: i % 2 === 0 })).status).toBe(200)
    const busy = await send('jordan', 'PUT', '/api/rsvp', { id: tokyo[0].id, going: true })
    expect([busy.status, Number(busy.headers.get('retry-after')) > 0, (await busy.json()).error]).toEqual([429, true, 'rate-limit'])
    expect((await send('jordan', 'GET', '/api/state')).status).toBe(200) // reading never waits
    expect((await add('alex', 42)).status).toBe(200)
    await new Promise((ok) => s.close(ok))
  })
})

describe('trips', () => {
  const trip = { flights: [{ code: 'NH 7', from: 'LAX', to: 'HND', depart: '2027-10-29T11:00-07:00', arrive: '2027-10-30T15:00+09:00' }], stays: [] }
  it('you set your own, the owner anyone', async () => {
    expect((await call('jordan', 'PUT', '/api/trip', { trip })).status).toBe(200)
    expect((await state('sam')).data.trips.jordan.flights[0]).toMatchObject({ code: 'NH 7', from: 'LAX' })
    expect((await call('sam', 'PUT', '/api/trip', { user: 'jordan', trip })).status).toBe(403)
    expect((await call('alex', 'PUT', '/api/trip', { user: 'sam', trip })).status).toBe(200)
    expect((await call('alex', 'PUT', '/api/trip', { user: 'nobody', trip })).status).toBe(404)
    const bad = await call('jordan', 'PUT', '/api/trip', { trip: { flights: [{ ...trip.flights[0], to: 'XYZ' }] } })
    expect([bad.status, (await bad.json()).message]).toEqual([400, expect.stringMatching(/airports/)])
    expect((await call('jordan', 'PUT', '/api/trip', {})).status).toBe(400)
    expect((await call('alex', 'PUT', '/api/trip', { user: 'sam', trip: null })).status).toBe(200)
    expect((await state('alex')).data.trips.sam).toBeUndefined()
  })

  it('a save is a new revision, so a device that saw it knows its copy is newer than a backup from before', async () => {
    const { rev } = await state('jordan')
    const r = await (await call('jordan', 'PUT', '/api/trip', { trip })).json()
    expect(r).toMatchObject({ rev: rev + 1, data: { trips: { jordan: { stays: [] } } }, trips: { jordan: { stays: [] } } })
  })
})

describe('suggestions and who is in', () => {
  it('carry a date, and the activity notes them', async () => {
    const s = await (await call('jordan', 'POST', '/api/suggest', { text: 'Ramen before the bar?', date: '2027-11-03' })).json()
    expect(s.suggestions.at(-1)).toMatchObject({ by: 'jordan', date: '2027-11-03' })
    expect((await call('alex', 'DELETE', `/api/suggest?id=${s.id}&outcome=planned`)).status).toBe(200)
    await call('sam', 'PUT', '/api/rsvp', { id: tokyo[0].id, going: true })
    const texts = (await state('jordan')).data.activity.map((a) => a.text)
    expect(texts).toEqual(expect.arrayContaining(['Jordan suggested: Ramen before the bar?', 'Alex added your suggestion to the plan: Ramen before the bar?', `Sam is in for ${tokyo[0].title}`]))
  })
})

describe('planChanges', () => {
  const pin = (date, slot = 'evening') => ({ date, slot })
  it('names adds, moves and removals of pins and custom plans, not swaps', () => {
    const before = { 'plan-overrides': { pin: { [tokyo[0].id]: pin('2027-11-01'), [tokyo[1].id]: pin('2027-11-02') }, swap: {} },
      custom: [{ id: 'custom-a', title: 'Dinner', city: 'tokyo', dates: [{ date: '2027-11-01', start: '19:00', end: null }] }] }
    const after = { 'plan-overrides': { pin: { [tokyo[0].id]: pin('2027-11-03', 'night'), 'custom-a': pin('2027-11-01'), 'custom-b': pin('2027-11-04') }, swap: { 'x|y': 2 } },
      custom: [{ id: 'custom-a', title: 'Dinner', city: 'tokyo', dates: [{ date: '2027-11-01', start: '19:30', end: null }] },
        { id: 'custom-b', title: 'Bar', city: 'tokyo', dates: [{ date: '2027-11-04', start: null, end: null }] }] }
    before['plan-overrides'].pin['custom-a'] = pin('2027-11-01')
    expect(planChanges(before, after).map((c) => c.text)).toEqual([
      `moved ${tokyo[0].title} to Wed, Nov 3 (night)`, 'moved Dinner to Mon, Nov 1 at 7:30 PM', 'added Bar to Thu, Nov 4 (evening)',
      `removed ${tokyo[1].title} from Tue, Nov 2`])
  })
  it('viewFor gives each person their own copy only', () => {
    const d = { starred: [], people: { jordan: { 'plan-overrides': { pace: {} } } }, bookings: { a: { booked: true, note: 'x' } } }
    expect(viewFor({ name: 'jordan', role: 'viewer' }, d)).toMatchObject({ 'mine:plan-overrides': { pace: {} }, bookings: { a: { booked: true } } })
    expect(viewFor({ name: 'sam', role: 'viewer' }, d)['mine:plan-overrides']).toBeUndefined()
  })
})

describe('group chat', () => {
  it('everyone posts text and spots, sees them all, and deletes only their own (the owner any)', async () => {
    const a = await (await call('jordan', 'POST', '/api/chat', { text: ' Meet at the Hachiko exit? ' })).json()
    expect(a.chat.at(-1)).toMatchObject({ by: 'jordan', text: 'Meet at the Hachiko exit?' })
    const b = await (await call('sam', 'POST', '/api/chat', { pin: { lat: 35.659, lon: 139.7005, label: 'Hachiko' } })).json()
    expect(b.chat.at(-1)).toMatchObject({ by: 'sam', pin: { lat: 35.659, lon: 139.7005, label: 'Hachiko' } })
    expect(b.chat.at(-1).text).toBeUndefined()
    expect((await (await call('alex', 'GET', '/api/chat')).json()).chat.map((m) => m.by).slice(-2)).toEqual(['jordan', 'sam'])
    expect((await state('jordan')).data.chat.at(-1).id).toBe(b.id) // rides the state sync too

    expect((await call('jordan', 'POST', '/api/chat', { text: '  ' })).status).toBe(400)
    expect((await call('jordan', 'POST', '/api/chat', { text: 'x', pin: { lat: 95, lon: 0 } })).status).toBe(400)
    expect((await call('jordan', 'POST', '/api/chat', { pin: { lat: '35', lon: 139 } })).status).toBe(400)

    expect((await call('jordan', 'DELETE', `/api/chat?id=${b.id}`)).status).toBe(403)
    expect((await call('jordan', 'DELETE', `/api/chat?id=${a.id}`)).status).toBe(200)
    expect((await call('alex', 'DELETE', `/api/chat?id=${b.id}`)).status).toBe(200)
    expect((await (await call('sam', 'GET', '/api/chat')).json()).chat.some((m) => m.id === a.id || m.id === b.id)).toBe(false)

    // Sent by the assistant for them: marked, and only with that one value.
    const c = await (await call('jordan', 'POST', '/api/chat', { text: 'Ramen at Ichiran?', via: 'claude' })).json()
    expect(c.chat.at(-1)).toMatchObject({ by: 'jordan', via: 'claude' })
    expect((await (await call('jordan', 'POST', '/api/chat', { text: 'x', via: 'someone' })).json()).chat.at(-1).via).toBeUndefined()
  })
})
