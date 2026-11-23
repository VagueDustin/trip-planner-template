import { mkdtempSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createTripServer, forViewer, hashPassword, mergeJournal, mergeOverrides, mergeSet, verifyPassword } from './server.mjs'

const dir = mkdtempSync(join(tmpdir(), 'trip-server-'))
const root = join(dir, 'site'), data = join(dir, 'data'), privateFile = join(dir, 'private.json')
let base = '', close = () => {}, server

async function start() {
  ;({ server } = await createTripServer({ root, dataDir: data, privateFile }))
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
  base = `http://127.0.0.1:${server.address().port}`
  close = () => new Promise((ok) => server.close(ok))
}

beforeAll(async () => {
  mkdirSync(join(root, 'assets'), { recursive: true })
  writeFileSync(join(root, 'index.html'), '<!doctype html><title>app</title>')
  writeFileSync(join(root, 'assets', 'app-abc.js'), 'console.log(1)')
  writeFileSync(join(root, 'icon-192.png'), 'png')
  writeFileSync(join(dir, 'secret.txt'), 'outside the site')
  writeFileSync(privateFile, JSON.stringify({ confirmations: { xx101: 'ABC123', flat: 'F1' }, everyone: ['flat'],
    stays: [{ trips: ['pal'], id: 'pals', name: 'For pal' }, { trips: ['boss'], id: 'boss', name: 'Not for pal' }] }))
  mkdirSync(data, { recursive: true })
  const since = new Date(Date.now() - 1000).toISOString()
  writeFileSync(join(data, 'users.json'), JSON.stringify({
    boss: { role: 'owner', hash: await hashPassword('owner-pass-1'), since },
    pal: { role: 'viewer', hash: await hashPassword('viewer-pass-1'), since },
  }))
  await start()
}, 20000)
afterAll(() => close())

const get = (path, cookie, headers = {}) => fetch(base + path, { redirect: 'manual', headers: { ...(cookie ? { cookie } : {}), ...headers } })
const put = (body, cookie) => fetch(base + '/api/state', { method: 'PUT', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) })
async function signIn(username, password, ip = '10.0.0.1') {
  const r = await fetch(base + '/login', { method: 'POST', redirect: 'manual', body: new URLSearchParams({ username, password }),
    headers: { 'cf-connecting-ip': ip } })
  return { r, cookie: (r.headers.get('set-cookie') ?? '').split(';')[0] }
}

describe('password hashes', () => {
  it('verify only the right password, and never throw on junk', async () => {
    const h = await hashPassword('correct horse')
    expect(await verifyPassword('correct horse', h)).toBe(true)
    expect(await verifyPassword('correct hors', h)).toBe(false)
    expect(await verifyPassword('x', 'scrypt$1$2$3$$')).toBe(false)
    expect(await verifyPassword('x', undefined)).toBe(false)
  })
})

describe('signed out', () => {
  it('sends pages to the login and everything else a 401', async () => {
    const page = await get('/', '', { accept: 'text/html' })
    expect(page.status).toBe(303)
    expect(page.headers.get('location')).toBe('/login')
    expect((await get('/assets/app-abc.js')).status).toBe(401)
    expect((await get('/api/state')).status).toBe(401)
    const login = await get('/login')
    expect(login.status).toBe(200)
    expect(await login.text()).toContain('name="password"')
  })
  it('still serves the health check and home screen icons', async () => {
    expect(await (await get('/healthz')).text()).toBe('ok')
    const icon = await get('/icon-192.png')
    expect(icon.status).toBe(200)
    expect(icon.headers.get('cache-control')).toMatch(/^public/)
  })
})

describe('signing in', () => {
  it('rejects a wrong password with the login page', async () => {
    const { r } = await signIn('boss', 'nope', '10.0.0.2')
    expect(r.status).toBe(401)
    expect(await r.text()).toContain('Wrong username or password')
  })
  it('logs a failed name only when it is a real user', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    await signIn('pal', 'x', '10.0.1.1')
    await signIn('alex2026', 'x', '10.0.1.2') // a password typed into the name box
    await signIn('evil" name <script>', 'x', '10.0.1.3')
    const lines = log.mock.calls.map((c) => String(c[0]))
    log.mockRestore()
    expect(lines.some((l) => l.includes('"pal"'))).toBe(true)
    expect(lines.filter((l) => l.includes('(unknown name)'))).toHaveLength(2)
    expect(lines.some((l) => /alex2026|script/.test(l))).toBe(false)
  })
  it('keeps idle connections open longer than the Cloudflare tunnel does', () => {
    expect(server.keepAliveTimeout).toBe(120_000)
    expect(server.headersTimeout).toBe(125_000)
  })
  it('sets an HttpOnly cookie and lets you in; Secure only over HTTPS', async () => {
    const { r, cookie } = await signIn('BOSS ', 'owner-pass-1')
    expect(r.status).toBe(303)
    expect(r.headers.get('set-cookie')).toMatch(/HttpOnly; SameSite=Lax/)
    expect(r.headers.get('set-cookie')).not.toMatch(/Secure/)
    const app = await get('/', cookie)
    expect(app.status).toBe(200)
    expect(app.headers.get('cache-control')).toBe('private, no-cache')
    expect((await get('/assets/app-abc.js', cookie)).headers.get('cache-control')).toBe('private, max-age=31536000, immutable')
    const tls = await fetch(base + '/login', { method: 'POST', redirect: 'manual', body: new URLSearchParams({ username: 'boss', password: 'owner-pass-1' }),
      headers: { 'x-forwarded-proto': 'https', 'cf-connecting-ip': '10.0.0.3' } })
    expect(tls.headers.get('set-cookie')).toMatch(/; Secure$/)
  })
  it('waits after five wrong tries from one address, even with the right password', async () => {
    for (let i = 0; i < 5; i++) expect((await signIn('pal', 'wrong', '10.9.9.9')).r.status).toBe(401)
    expect((await signIn('pal', 'viewer-pass-1', '10.9.9.9')).r.status).toBe(429)
    expect((await signIn('pal', 'viewer-pass-1', '10.9.9.8')).r.status).toBe(303)
  })
  it('keeps files outside the site out of reach', async () => {
    const { cookie } = await signIn('pal', 'viewer-pass-1')
    for (const path of ['/../secret.txt', '/%2e%2e/secret.txt', '/assets/..%2f..%2fsecret.txt']) {
      const status = await new Promise((ok) => request(base + '/', { path, headers: { cookie } }, (res) => { res.resume(); ok(res.statusCode) }).end())
      expect(status, path).toBe(404)
    }
  })
})

describe('roles and state', () => {
  it('owner sees private data and saves; viewer reads but cannot write', async () => {
    const owner = (await signIn('boss', 'owner-pass-1')).cookie
    const viewer = (await signIn('pal', 'viewer-pass-1')).cookie
    expect(await (await get('/api/me', owner)).json()).toMatchObject({ user: 'boss', role: 'owner', private: { confirmations: { xx101: 'ABC123' } } })
    const me = await (await get('/api/me', viewer)).json()
    // A viewer gets the codes shared with everyone and the stays on their own trip, never the owner's flight codes.
    expect(me).toEqual({ user: 'pal', role: 'viewer', team: [{ name: 'boss', role: 'owner' }, { name: 'pal', role: 'viewer' }],
      private: { confirmations: { flat: 'F1' }, stays: [{ trips: ['pal'], id: 'pals', name: 'For pal' }] } })

    const r = await put({ base: 0, set: { starred: ['a'], bookings: { x: { booked: true, note: 'conf 123' } } } }, owner)
    expect(r.status).toBe(200)
    expect((await r.json()).rev).toBe(1)
    expect((await put({ base: 1, set: { starred: [] } }, viewer)).status).toBe(403)
    expect((await put({ base: 1, set: { evil: 1 } }, owner)).status).toBe(400)

    const seen = await (await get('/api/state', viewer)).json()
    expect(seen).toEqual({ rev: 1, epoch: expect.any(String), from: 0, data: { starred: ['a'], bookings: { x: { booked: true } } } })
    expect((await (await get('/api/state', owner)).json()).data.bookings.x.note).toBe('conf 123')
  })
  it('merges the journal when an edit was based on an older copy', async () => {
    const owner = (await signIn('boss', 'owner-pass-1')).cookie
    const { rev } = await (await get('/api/state', owner)).json()
    await put({ base: rev, set: { journal: [{ id: 'a', title: 'A' }] } }, owner)
    const r = await put({ base: rev, set: { journal: [{ id: 'b', title: 'B' }] } }, owner) // the phone was offline
    expect((await r.json()).data.journal.map((e) => e.id)).toEqual(['a', 'b'])
  })
  it('merges each key of a save made on an older copy instead of replacing it', async () => {
    const owner = (await signIn('boss', 'owner-pass-1')).cookie
    const { rev } = await (await get('/api/state', owner)).json()
    const pin = (date) => ({ date, slot: 'evening' })
    // The laptop saves first...
    await put({ base: rev, set: {
      starred: ['a', 'b', 's'], done: ['x'], bookings: { tix: { booked: true, note: 'n' } }, homeBase: { tokyo: { lat: 1, lon: 2, label: 'Hotel' } },
      'plan-overrides': { pin: { p1: pin('2027-11-01') }, pace: { '2027-11-01': 'chill' } },
      custom: [{ id: 'custom-1', title: 'Dinner' }, { id: 'custom-2', title: 'Gone', deleted: true }],
      journal: [{ id: 'j1', title: 'One' }, { id: 'j2', deleted: true, at: '2027-11-01T10:00:00Z' }],
    } }, owner)
    // ...then a phone that last synced at `rev` uploads its own edits.
    const r = await put({ base: rev, prev: { starred: ['a', 'b'], done: [] }, set: {
      starred: ['a', 'c'], done: ['y'], bookings: { hotel: { booked: false } }, homeBase: { seoul: { lat: 3, lon: 4, label: 'Inn' } },
      'plan-overrides': { pin: { p2: pin('2027-11-02') }, swap: { '2027-11-02|evening': 1 } },
      custom: [{ id: 'custom-2', title: 'Gone' }, { id: 'custom-3', title: 'Bar' }],
      journal: [{ id: 'j2', title: 'Two' }, { id: 'j3', title: 'Three' }],
    } }, owner)
    const d = (await r.json()).data
    expect(d.starred.sort()).toEqual(['a', 'c', 's']) // the phone removed b and added c; the laptop's s stays
    expect(d.done.sort()).toEqual(['x', 'y'])
    expect(Object.keys(d.bookings).sort()).toEqual(['hotel', 'tix'])
    expect(Object.keys(d.homeBase).sort()).toEqual(['seoul', 'tokyo'])
    expect(d['plan-overrides']).toEqual({ pin: { p1: pin('2027-11-01'), p2: pin('2027-11-02') }, pace: { '2027-11-01': 'chill' }, swap: { '2027-11-02|evening': 1 } })
    expect(d.custom.map((c) => [c.id, !!c.deleted])).toEqual([['custom-1', false], ['custom-2', true], ['custom-3', false]])
    expect(d.journal.map((e) => [e.id, !!e.deleted])).toEqual([['j1', false], ['j2', true], ['j3', false]])
    // Without `prev` a set is replaced, as before.
    const { rev: now } = await (await get('/api/state', owner)).json()
    expect((await (await put({ base: now - 1, set: { done: ['z'] } }, owner)).json()).data.done).toEqual(['z'])
  })
  it("keeps the owner's removals after a friend's I'm in", async () => {
    const owner = (await signIn('boss', 'owner-pass-1')).cookie
    const viewer = (await signIn('pal', 'viewer-pass-1', '10.0.0.10')).cookie
    const { rev } = await (await get('/api/state', owner)).json()
    const saved = await (await put({ base: rev, set: { 'plan-overrides': { pin: { p: { date: '2027-11-01', slot: 'evening' } } },
      bookings: { tix: { booked: true } }, custom: [{ id: 'custom-a', title: 'A' }] } }, owner)).json()
    const rsvp = (going) => fetch(base + '/api/rsvp', { method: 'PUT', headers: { cookie: viewer, 'content-type': 'application/json' }, body: JSON.stringify({ id: 'x', going }) })
    expect((await rsvp(true)).status).toBe(200)
    expect((await (await get('/api/state', owner)).json()).rev).toBe(saved.rev) // a friend's action is not an edit to the plan
    const after = (await (await put({ base: saved.rev, set: { 'plan-overrides': { pin: {} }, bookings: {}, custom: [] } }, owner)).json()).data
    expect([after['plan-overrides'], after.bookings, after.custom]).toEqual([{ pin: {} }, {}, []])
    expect(after.rsvp.x).toEqual(['pal'])
    await rsvp(false)
  })
  it('applies only what a device changed since its synced copy, so removals made on an older copy stick', async () => {
    const owner = (await signIn('boss', 'owner-pass-1')).cookie
    const pin = (date) => ({ date, slot: 'evening' })
    const { rev } = await (await get('/api/state', owner)).json()
    const synced = { 'plan-overrides': { pin: { p0: pin('2027-11-01') }, pace: {} }, bookings: { hotel: { booked: false } },
      custom: [{ id: 'custom-a', title: 'A' }], journal: [{ id: 'j1', title: 'One' }] }
    const { rev: at } = await (await put({ base: rev, set: synced }, owner)).json()
    // The laptop adds things...
    await put({ base: at, set: { 'plan-overrides': { pin: { p0: pin('2027-11-01'), p1: pin('2027-11-02') }, pace: {} },
      bookings: { hotel: { booked: true, note: 'paid' }, tix: { booked: true } }, custom: [{ id: 'custom-a', title: 'A' }, { id: 'custom-b', title: 'B' }],
      journal: [{ id: 'j1', title: 'One' }, { id: 'j2', title: 'Two' }] } }, owner)
    // ...while a phone still on `at` unpins p0, sets a pace, deletes custom-a, cancels nothing and edits j1.
    const d = (await (await put({ base: at, prev: synced, set: { 'plan-overrides': { pin: {}, pace: { '2027-11-01': 'chill' } },
      bookings: { hotel: { booked: false } }, custom: [], journal: [{ id: 'j1', title: 'One, edited' }] } }, owner)).json()).data
    expect(d['plan-overrides']).toEqual({ pin: { p1: pin('2027-11-02') }, pace: { '2027-11-01': 'chill' } })
    expect(d.bookings).toEqual({ hotel: { booked: true, note: 'paid' }, tix: { booked: true } }) // the phone left hotel as it was
    expect(d.custom.map((c) => c.id)).toEqual(['custom-b'])
    expect(d.journal).toEqual([{ id: 'j1', title: 'One, edited' }, { id: 'j2', title: 'Two' }])
  })
  it("lets friends say they're in and suggest things, without touching the owner's plan", async () => {
    const owner = (await signIn('boss', 'owner-pass-1')).cookie
    const viewer = (await signIn('pal', 'viewer-pass-1', '10.0.0.8')).cookie
    const send = (method, path, body, cookie) => fetch(base + path, { method, headers: { cookie, 'content-type': 'application/json' }, body: body && JSON.stringify(body) })
    const before = (await (await get('/api/state', owner)).json()).data.starred

    expect(await (await send('PUT', '/api/rsvp', { id: 'tokyo-ghibli-museum', going: true }, viewer)).json()).toEqual({ rsvp: { 'tokyo-ghibli-museum': ['pal'] } })
    await send('PUT', '/api/rsvp', { id: 'tokyo-ghibli-museum', going: true }, owner)
    expect((await (await send('PUT', '/api/rsvp', { id: 'tokyo-ghibli-museum', going: false }, viewer)).json()).rsvp).toEqual({ 'tokyo-ghibli-museum': ['boss'] })
    expect((await send('PUT', '/api/rsvp', { id: '../x', going: true }, viewer)).status).toBe(400)
    expect((await send('PUT', '/api/rsvp', { id: 'a', going: 'yes' }, viewer)).status).toBe(400)

    const s = await (await send('POST', '/api/suggest', { text: '  Karaoke after the bar? ', itemId: 'tokyo-golden-gai' }, viewer)).json()
    expect(s.suggestions).toMatchObject([{ by: 'pal', text: 'Karaoke after the bar?', itemId: 'tokyo-golden-gai' }])
    expect((await send('POST', '/api/suggest', { text: '   ' }, viewer)).status).toBe(400)
    const id = s.suggestions[0].id
    const other = (await signIn('boss', 'owner-pass-1')).cookie
    expect((await send('DELETE', `/api/suggest?id=${id}`, null, other)).status).toBe(200)
    expect((await send('DELETE', `/api/suggest?id=${id}`, null, viewer)).status).toBe(404)

    // The owner's next full save can't wipe what friends wrote, and nothing of the owner's changed.
    const st = await (await get('/api/state', owner)).json()
    expect((await put({ base: st.rev, set: { starred: before } }, owner)).status).toBe(200)
    const after = (await (await get('/api/state', viewer)).json()).data
    expect(after.rsvp).toEqual({ 'tokyo-ghibli-museum': ['boss'] })
    expect(after.starred).toEqual(before)
  })
  it('the assistant answers signed-in users only', async () => {
    expect((await get('/api/assistant')).status).toBe(401)
    const viewer = (await signIn('pal', 'viewer-pass-1', '10.0.0.9')).cookie
    expect((await get('/api/assistant', viewer)).status).toBe(200)
  })
  it('ends sessions on a password change, and keeps state across restarts', async () => {
    const viewer = (await signIn('pal', 'viewer-pass-1', '10.0.0.7')).cookie
    const file = join(data, 'users.json')
    const users = JSON.parse(readFileSync(file, 'utf8'))
    users.pal.since = new Date(Date.now() + 1000).toISOString()
    writeFileSync(file, JSON.stringify(users))
    expect((await get('/api/me', viewer)).status).toBe(401)

    const owner = (await signIn('boss', 'owner-pass-1')).cookie
    const before = await (await get('/api/state', owner)).json()
    await close()
    await start()
    expect(await (await get('/api/state', owner)).json()).toEqual(before) // and the session survived too
  })
  it('signs out', async () => {
    const { cookie } = await signIn('boss', 'owner-pass-1')
    const r = await fetch(base + '/logout', { method: 'POST', redirect: 'manual', headers: { cookie } })
    expect(r.headers.get('location')).toBe('/login')
    expect((await get('/api/me', cookie)).status).toBe(401)
  })
})

describe('helpers', () => {
  it('mergeJournal keeps both sides, incoming wins', () => {
    expect(mergeJournal([{ id: 'a', t: 1 }, { id: 'b' }], [{ id: 'a', t: 2 }])).toEqual([{ id: 'a', t: 2 }, { id: 'b' }])
    expect(mergeJournal(undefined, [{ id: 'a' }])).toEqual([{ id: 'a' }])
  })
  it('forViewer drops booking notes', () => {
    expect(forViewer({ bookings: { a: { booked: false, note: 'n' } }, done: ['x'] })).toEqual({ bookings: { a: { booked: false } }, done: ['x'] })
  })
  it('mergeJournal never brings back a deleted entry', () => {
    expect(mergeJournal([{ id: 'a', deleted: true }], [{ id: 'a', t: 1 }, { id: 'b' }])).toEqual([{ id: 'a', deleted: true }, { id: 'b' }])
    expect(mergeJournal([{ id: 'a', t: 1 }], [{ id: 'a', deleted: true }])).toEqual([{ id: 'a', deleted: true }])
  })
  it('mergeJournal lets an Undo bring back an entry when the device had that same marker', () => {
    const gone = { id: 'a', deleted: true, at: '2027-11-01T10:00:00Z' }, back = { id: 'a', t: 1 }
    expect(mergeJournal([gone], [back], [gone])).toEqual([back])
    expect(mergeJournal([gone], [back])).toEqual([gone]) // no synced copy: the marker stays
    expect(mergeJournal([{ ...gone, at: '2027-11-02T10:00:00Z' }], [back], [gone])).toEqual([{ ...gone, at: '2027-11-02T10:00:00Z' }]) // deleted again elsewhere
    expect(mergeJournal([gone], [back], [back])).toEqual([gone]) // an edit to what was deleted meanwhile
  })
  it('mergeSet applies only the changes since prev', () => {
    expect(mergeSet(['a', 'b', 'x'], ['a', 'c'], ['a', 'b'])).toEqual(['a', 'x', 'c'])
    expect(mergeSet(['a'], ['c'], undefined)).toEqual(['c'])
    expect(mergeSet(undefined, ['c'], [])).toEqual(['c'])
  })
  it('mergeOverrides merges each sub-map', () => {
    expect(mergeOverrides({ skip: { d1: ['a'] }, pace: { d1: 'chill' } }, { skip: { d2: ['b'] } })).toEqual({ skip: { d1: ['a'], d2: ['b'] }, pace: { d1: 'chill' } })
    expect(mergeOverrides(null, { pace: {} })).toEqual({ pace: {} })
  })
})

describe('damaged data files', () => {
  it('moves them aside and starts from the newest good backup', async () => {
    const d = mkdtempSync(join(tmpdir(), 'trip-damaged-'))
    mkdirSync(join(d, 'backups'))
    writeFileSync(join(d, 'users.json'), JSON.stringify({ boss: { role: 'owner', hash: await hashPassword('owner-pass-1'), since: new Date(0).toISOString() } }))
    writeFileSync(join(d, 'sessions.json'), '{"half": ')
    writeFileSync(join(d, 'state.json'), '{"rev": 9, "da')
    writeFileSync(join(d, 'backups', 'state-2027-10-31T10.json'), JSON.stringify({ rev: 5, epoch: 'before', from: 0, data: { starred: ['old'] } }))
    writeFileSync(join(d, 'backups', 'state-2027-11-01T10.json'), 'not json')
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { server: s } = await createTripServer({ root, dataDir: d, privateFile })
    const logged = err.mock.calls.map((c) => String(c[0]))
    err.mockRestore()
    expect(readdirSync(d).filter((f) => f.endsWith('.bad')).map((f) => f.split('.')[0]).sort()).toEqual(['sessions', 'state'])
    expect(logged.filter((l) => l.startsWith('!!!'))).toHaveLength(3) // two damaged files, one backup used
    await new Promise((ok) => s.listen(0, '127.0.0.1', ok))
    const at = `http://127.0.0.1:${s.address().port}`
    const login = await fetch(at + '/login', { method: 'POST', redirect: 'manual', body: new URLSearchParams({ username: 'boss', password: 'owner-pass-1' }) })
    const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0]
    const first = await (await fetch(at + '/api/state', { headers: { cookie } })).json()
    // A new epoch, from the backup's rev: devices that saw later revisions send theirs back (lib/sync.ts).
    expect(first).toEqual({ rev: 5, epoch: expect.stringMatching(/^[\w-]{8}$/), from: 5, data: { starred: ['old'] } })
    expect(first.epoch).not.toBe('before')
    const put = await fetch(at + '/api/state', { method: 'PUT', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify({ base: 5, set: { starred: ['new'] } }) })
    expect(await put.json()).toMatchObject({ rev: 6, epoch: first.epoch, from: 5 })
    await new Promise((ok) => s.close(ok))
    // A restart is not a new start: the epoch was saved with the state.
    const { server: again } = await createTripServer({ root, dataDir: d, privateFile })
    await new Promise((ok) => again.listen(0, '127.0.0.1', ok))
    const next = await (await fetch(`http://127.0.0.1:${again.address().port}/api/state`, { headers: { cookie } })).json()
    expect(next).toMatchObject({ rev: 6, epoch: first.epoch, from: 5 })
    await new Promise((ok) => again.close(ok))
  })

  it('keeps the epoch through a restart that never saved anything', async () => {
    const d = mkdtempSync(join(tmpdir(), 'trip-epoch-'))
    writeFileSync(join(d, 'users.json'), '{}')
    const epochOf = async () => {
      await createTripServer({ root, dataDir: d, privateFile })
      return JSON.parse(readFileSync(join(d, 'state.json'), 'utf8')).epoch
    }
    const e = await epochOf()
    expect(e).toEqual(expect.any(String))
    expect(await epochOf()).toBe(e)
  })
})
