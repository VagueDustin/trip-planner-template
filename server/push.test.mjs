// Web Push: the RFC 8291 test vector, VAPID, coalescing, prefs, cleanup and per-person routes.
import { createDecipheriv, createECDH, createPublicKey, generateKeyPairSync, hkdfSync, verify } from 'node:crypto'
import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { checkSubscription, createPush, encrypt, summary } from './push.mjs'

const b64 = (s) => Buffer.from(s.replace(/\s+/g, ''), 'base64url')
const hkdf = (ikm, salt, info, len) => Buffer.from(hkdfSync('sha256', ikm, salt, info, len))

/** What a browser does with a push: undo encrypt() with its own private key. */
function decrypt(msg, ua, auth) {
  const salt = msg.subarray(0, 16), idlen = msg[20], as = msg.subarray(21, 21 + idlen), ct = msg.subarray(21 + idlen)
  const ikm = hkdf(ua.computeSecret(as), auth, Buffer.concat([Buffer.from('WebPush: info\0'), ua.getPublicKey(), as]), 32)
  const d = createDecipheriv('aes-128-gcm', hkdf(ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16), hkdf(ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12))
  d.setAuthTag(ct.subarray(-16))
  const pt = Buffer.concat([d.update(ct.subarray(0, -16)), d.final()])
  expect(pt.at(-1)).toBe(2) // the last-record delimiter
  return pt.subarray(0, -1)
}

/** A browser's side of a subscription: its key pair and the JSON it sends us. */
function browser(host = 'fcm.googleapis.com', n = 1) {
  const ua = createECDH('prime256v1')
  ua.generateKeys()
  const auth = Buffer.alloc(16, n)
  return { ua, auth, sub: { endpoint: `https://${host}/fcm/send/device-${n}-secret`, keys: { p256dh: ua.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } } }
}

describe('aes128gcm (RFC 8291)', () => {
  // RFC 8291, section 5 and appendix A.
  const as = createECDH('prime256v1')
  as.setPrivateKey(b64('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'))
  const ua = createECDH('prime256v1')
  ua.setPrivateKey(b64('q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94'))
  const keys = { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' }
  const plaintext = b64('V2hlbiBJIGdyb3cgdXAsIEkgd2FudCB0byBiZSBhIHdhdGVybWVsb24')

  it('matches the appendix A test vector exactly', () => {
    expect(as.getPublicKey().toString('base64url')).toBe('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8')
    expect(ua.getPublicKey().toString('base64url')).toBe(keys.p256dh)
    const out = encrypt(plaintext, keys, { salt: b64('DGv6ra1nlYgDCS1FRnbzlw'), ecdh: as })
    expect(out.subarray(0, 86)).toEqual(b64(`DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z 9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml
      mlMoZIIgDll6e3vCYLocInmYWAmS6Tlz AC8wEqKK6PBru3jl7A8`))
    expect(out.subarray(86)).toEqual(b64(`8pfeW0KbunFT06SuDKoJH9Ql87S1QUrd irN6GcG7sFz1y1sqLgVi1VhjVkHsUoEs bI_0LpXMuGvnzQ`))
    expect(out).toEqual(b64(`DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml
      mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT
      pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN`))
    expect(decrypt(out, ua, b64(keys.auth)).toString()).toBe('When I grow up, I want to be a watermelon')
  })

  it('round-trips with fresh keys and salt every time', () => {
    const { ua: mine, auth, sub } = browser()
    const msg = JSON.stringify({ title: 'Plan for Thu, Nov 4', body: 'Sam added 一蘭 to Thu, Nov 4 (night)' })
    const a = encrypt(msg, sub.keys), b = encrypt(msg, sub.keys)
    expect(a.equals(b)).toBe(false)
    expect([a.readUInt32BE(16), a[20]]).toEqual([4096, 65])
    expect(decrypt(a, mine, auth).toString()).toBe(msg)
    expect(decrypt(b, mine, auth).toString()).toBe(msg)
  })
})

describe('checkSubscription', () => {
  const { sub } = browser()
  const at = (endpoint) => checkSubscription({ ...sub, endpoint })
  it('takes the push services browsers use', () => {
    for (const e of ['https://web.push.apple.com/QGuQyavXut', 'https://fcm.googleapis.com/fcm/send/abc', 'https://android.googleapis.com/gcm/send/x',
      'https://updates.push.services.mozilla.com/wpush/v2/gAAA', 'https://wns2-par02p.notify.windows.com/w/?token=BQYAAA'])
      expect(at(e)).toEqual({ endpoint: e, keys: sub.keys })
  })
  it('refuses anywhere else, and keys that are not a P-256 point and a 16 byte secret', () => {
    for (const e of ['http://fcm.googleapis.com/fcm/send/abc', 'https://fcm.googleapis.com.evil.example/x', 'https://evilpush.apple.com/x',
      'https://push.apple.com.example/x', 'https://fcm.googleapis.com:8443/x', 'https://u:p@fcm.googleapis.com/x', 'https://127.0.0.1/x',
      'https://localhost/x', 'https://storage.googleapis.com/x', 'not a url', `https://fcm.googleapis.com/${'x'.repeat(1100)}`])
      expect(at(e), e).toBeNull()
    const off = Buffer.from(sub.keys.p256dh, 'base64url')
    off[64] ^= 1
    for (const keys of [{ ...sub.keys, auth: 'AAAA' }, { ...sub.keys, p256dh: off.toString('base64url') }, { ...sub.keys, p256dh: sub.keys.p256dh.slice(0, 40) }, { p256dh: 1, auth: 2 }])
      expect(checkSubscription({ ...sub, keys })).toBeNull()
    expect(checkSubscription(null)).toBeNull()
    expect(checkSubscription({ endpoint: sub.endpoint })).toBeNull()
  })
})

describe('summary', () => {
  const m = (body, extra = {}) => ({ title: 'Plan for Thu, Nov 4', body, url: '#/day/2027-11-04', tag: 'plan-2027-11-04', kind: 'plan', ...extra })
  it('is the first change and how many more', () => {
    expect(summary([m('Alex added Ramen Nagi to Thu, Nov 4 (lunch)')]).body).toBe('Alex added Ramen Nagi to Thu, Nov 4 (lunch)')
    expect(summary([m('Alex added Ramen Nagi to Thu, Nov 4 (lunch)'), m('b'), m('c')])).toEqual(
      { title: 'Plan for Thu, Nov 4', body: 'Alex added Ramen Nagi to Thu, Nov 4 (lunch) and 2 more changes', url: '#/day/2027-11-04', tag: 'plan-2027-11-04' })
    expect(summary([m('a'), m('b', { title: 'Suggestion', url: '#/', tag: 'requests-trip' })])).toEqual({ title: 'Trip plan', body: 'a and 1 more change', url: '#/', tag: 'trip' })
  })
})

/** A push module on a fresh data folder, with a fake push service that records what it was sent. */
function setup({ seed, status = () => 201 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'trip-push-'))
  if (seed) {
    writeFileSync(join(dir, 'vapid.json'), JSON.stringify(generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' })))
    writeFileSync(join(dir, 'push.json'), JSON.stringify(seed))
  }
  const sent = []
  const fetch = vi.fn(async (url, init) => { sent.push({ url, ...init }); return new Response(null, { status: status(url) }) })
  return { dir, sent, fetch, push: createPush({ dataDir: dir, env: { PUSH_SUBJECT: 'mailto:trip@example.com' }, fetch }) }
}
const device = (b) => ({ ...b.sub, at: '2027-10-23T00:00:00.000Z' })

describe('notify', () => {
  afterEach(() => vi.useRealTimers())
  const jordan = browser('fcm.googleapis.com', 1), phone = browser('web.push.apple.com', 2)
  const msg = (body, kind = 'plan') => ({ title: 'Plan for Thu, Nov 4', body, url: '#/day/2027-11-04', tag: `${kind}-2027-11-04`, kind })

  it('sends chat messages within a few seconds, a quick burst as one', async () => {
    const { push, sent } = setup({ seed: { jordan: { devices: [device(phone)] } } })
    await push.flush()
    vi.useFakeTimers()
    const chat = (body) => ({ title: 'Sam in the group chat', body, url: '#/chat', tag: 'chat', kind: 'chat' })
    push.notify(['jordan'], chat('At Hachiko'))
    await vi.advanceTimersByTimeAsync(1e3)
    push.notify(['jordan'], chat('Where are you?'))
    await vi.advanceTimersByTimeAsync(2e3)
    expect(sent).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(2e3)
    expect(sent).toHaveLength(1)
    expect(JSON.parse(decrypt(sent[0].body, phone.ua, phone.auth).toString())).toEqual({ title: 'Sam in the group chat', body: 'At Hachiko and 1 more message', url: '#/chat', tag: 'chat' })
  })

  it('waits about 45 s for more, then sends one encrypted, signed notification to each device', async () => {
    const { push, sent } = setup({ seed: { jordan: { devices: [device(jordan), device(phone)] } } })
    await push.flush() // keys made and files read before the clock stops
    vi.useFakeTimers()
    push.notify(['jordan'], msg('Alex added Ramen Nagi to Thu, Nov 4 (lunch)'))
    await vi.advanceTimersByTimeAsync(30e3)
    push.notify(['jordan'], msg('Alex added Tsuta to Thu, Nov 4 (dinner)'))
    push.notify(['jordan'], msg('Alex moved Shibuya Sky to Thu, Nov 4 (evening)'))
    await vi.advanceTimersByTimeAsync(40e3)
    expect(sent).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(10e3)
    expect(sent).toHaveLength(2) // by itself, 45 s after the last change
    expect(sent.map((s) => s.url)).toEqual([jordan.sub.endpoint, phone.sub.endpoint])
    expect(sent[0].headers).toMatchObject({ TTL: '43200', 'Content-Encoding': 'aes128gcm' })
    const got = JSON.parse(decrypt(sent[1].body, phone.ua, phone.auth).toString())
    expect(got).toEqual({ title: 'Plan for Thu, Nov 4', body: 'Alex added Ramen Nagi to Thu, Nov 4 (lunch) and 2 more changes', url: '#/day/2027-11-04', tag: 'plan-2027-11-04' })

    // The JWT is for that push service, under 24 h, ours, and signed by the key the browser subscribed with.
    const auth = sent[1].headers.Authorization
    const [, jwt, k] = auth.match(/^vapid t=([^,]+), k=(.+)$/)
    const [head, claims, sig] = jwt.split('.')
    const c = JSON.parse(b64(claims))
    expect(JSON.parse(b64(head))).toEqual({ typ: 'JWT', alg: 'ES256' })
    expect(c).toMatchObject({ aud: 'https://web.push.apple.com', sub: 'mailto:trip@example.com' })
    expect(c.exp * 1000 - Date.now()).toBeGreaterThan(11 * 3600e3)
    expect(c.exp * 1000 - Date.now()).toBeLessThan(24 * 3600e3)
    const raw = b64(k)
    const key = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') }, format: 'jwk' })
    expect(verify('sha256', Buffer.from(`${head}.${claims}`), { key, dsaEncoding: 'ieee-p1363' }, b64(sig))).toBe(true)
    expect(JSON.parse(b64(sent[0].headers.Authorization.split('.')[1])).aud).toBe('https://fcm.googleapis.com')
  })

  it('never waits more than 3 minutes in all, even while changes keep coming', async () => {
    const { push, sent } = setup({ seed: { jordan: { devices: [device(jordan)] } } })
    await push.flush()
    vi.useFakeTimers()
    for (let i = 0; i < 6; i++) { push.notify(['jordan'], msg(`change ${i}`)); await vi.advanceTimersByTimeAsync(30e3) }
    await vi.advanceTimersByTimeAsync(1e3)
    expect(sent).toHaveLength(1) // at 3 minutes, though the last change was only 30 s before
    expect(JSON.parse(decrypt(sent[0].body, jordan.ua, jordan.auth).toString()).body).toBe('change 0 and 5 more changes')
  })

  it('sends a check-in reminder once per person, even after a restart, unless they turned it off', async () => {
    const sam = browser('updates.push.services.mozilla.com', 3)
    const { push, sent, dir, fetch } = setup({ seed: { jordan: { devices: [device(jordan)] }, sam: { devices: [device(sam)], prefs: { checkin: false } } } })
    const open = { title: 'Check in for YP732', body: 'Online check-in is open. Air Premia app or airpremia.com.', url: '#/', tag: 'checkin-yp732', kind: 'checkin' }
    expect(await Promise.all([push.remind('jordan', 'checkin-yp732', open), push.remind('jordan', 'checkin-yp732', open)])).toEqual([true, false])
    expect(await push.remind('sam', 'checkin-yp732', open)).toBe(false)
    expect(await push.remind('riley', 'checkin-yp732', open)).toBe(false) // no devices
    expect(sent.map((s) => s.url)).toEqual([jordan.sub.endpoint])
    expect(JSON.parse(decrypt(sent[0].body, jordan.ua, jordan.auth).toString())).toEqual({ title: open.title, body: open.body, url: '#/', tag: 'checkin-yp732', kind: 'checkin' })
    await push.flush()
    const again = createPush({ dataDir: dir, env: {}, fetch })
    expect(await again.remind('jordan', 'checkin-yp732', open)).toBe(false)
    expect(await again.remind('jordan', 'checkin-xx404', { ...open, tag: 'checkin-xx404' })).toBe(true)
  })

  it('waits for a reminder still going out, and its saved key, when the server shuts down', async () => {
    const { push, sent, dir } = setup({ seed: { jordan: { devices: [device(jordan)] } } })
    const open = { title: 'Check in for XX202', body: 'Online check-in is open.', url: '#/', tag: 'checkin-xx202', kind: 'checkin' }
    const going = push.remind('jordan', 'checkin-xx202', open) // not awaited: shutdown comes in the middle
    await push.flush()
    expect(sent).toHaveLength(1)
    expect(JSON.parse(readFileSync(join(dir, 'push.json'), 'utf8')).jordan.sent).toEqual(['checkin-xx202'])
    expect(await going).toBe(true)
  })

  it('tries a reminder again when no device took it', async () => {
    const { push, sent } = setup({ seed: { jordan: { devices: [device(jordan)] } }, status: () => 503 })
    const open = { title: 'Check in for XX202', body: 'Online check-in is open.', url: '#/', tag: 'checkin-xx202', kind: 'checkin' }
    vi.spyOn(console, 'log').mockImplementation(() => {})
    expect(await push.remind('jordan', 'checkin-xx202', open)).toBe(false)
    expect(await push.remind('jordan', 'checkin-xx202', open)).toBe(false)
    expect(sent).toHaveLength(2)
    vi.restoreAllMocks()
  })

  it("keeps each person's batch apart and honours what they want to hear about", async () => {
    const sam = browser('updates.push.services.mozilla.com', 3)
    const { push, sent } = setup({ seed: { jordan: { devices: [device(jordan)], prefs: { rsvp: false } }, sam: { devices: [device(sam)] } } })
    await push.flush()
    vi.useFakeTimers()
    push.notify(['jordan', 'sam'], msg('Sam is in for teamLab', 'rsvp'))
    push.notify(['sam'], msg('Alex added Tsuta to Thu, Nov 4 (dinner)'))
    push.notify(['riley'], msg('nobody is listening'))
    await vi.advanceTimersByTimeAsync(46e3)
    expect(sent.map((s) => s.url)).toEqual([sam.sub.endpoint]) // jordan turned rsvp off; riley has no devices
    expect(JSON.parse(decrypt(sent[0].body, sam.ua, sam.auth).toString()).body).toBe('Sam is in for teamLab and 1 more change')

    push.notify(['jordan'], msg('Sam is in for Golden Gai', 'rsvp'))
    push.notify(['jordan'], msg('Alex moved Tsuta to Fri, Nov 5 (dinner)'))
    await push.flush() // sends what is waiting right away (the server shutting down)
    expect(JSON.parse(decrypt(sent[1].body, jordan.ua, jordan.auth).toString()).body).toBe('Alex moved Tsuta to Fri, Nov 5 (dinner)')
  })

  it('forgets a device the push service says is gone (404, 410), and logs no endpoints or keys', async () => {
    const dead = browser('fcm.googleapis.com', 4), gone = browser('web.push.apple.com', 5), flaky = browser('wns2-par02p.notify.windows.com', 6)
    const codes = { [dead.sub.endpoint]: 410, [gone.sub.endpoint]: 404, [flaky.sub.endpoint]: 503 }
    const { push, dir } = setup({ seed: { jordan: { devices: [device(jordan), device(dead), device(gone), device(flaky)] } }, status: (u) => codes[u] ?? 201 })
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    push.notify(['jordan'], msg('Alex added Tsuta to Thu, Nov 4 (dinner)'))
    await push.flush()
    const lines = log.mock.calls.flat().join('\n')
    log.mockRestore()
    expect(lines).toMatch(/201 410 404 503, removed 2/)
    for (const b of [jordan, dead, gone, flaky]) for (const secret of [b.sub.endpoint, 'device-', b.sub.keys.p256dh, b.sub.keys.auth]) expect(lines).not.toContain(secret)
    const saved = JSON.parse(readFileSync(join(dir, 'push.json'), 'utf8'))
    expect(saved.jordan.devices.map((d) => d.endpoint)).toEqual([jordan.sub.endpoint, flaky.sub.endpoint])
  })
})

describe('/api/push', () => {
  const { push, dir, sent } = setup({ status: (u) => (u.includes('device-9') ? 410 : 201) })
  let base = ''
  // Signed in as whoever the x-user header says (the real server checks the session cookie).
  const server = createServer((req, res) => {
    push.handle(req, res, { name: String(req.headers['x-user']), role: 'viewer' }, new URL(req.url, 'http://x'))
      .then((ok) => { if (!ok) { res.writeHead(404); res.end() } })
  })
  beforeAll(() => new Promise((ok) => server.listen(0, '127.0.0.1', () => { base = `http://127.0.0.1:${server.address().port}`; ok() })))
  afterAll(() => new Promise((ok) => server.close(ok)))
  const call = async (who, method, path, body, type = 'application/json') => {
    const r = await fetch(base + path, { method, headers: { 'x-user': who, 'content-type': type }, body: body === undefined ? undefined : JSON.stringify(body) })
    return [r.status, await r.json().catch(() => null)]
  }
  const jordan = browser('fcm.googleapis.com', 7), laptop = browser('updates.push.services.mozilla.com', 8)

  it('makes the VAPID keys on first start, private to the server, and keeps them', async () => {
    const [status, view] = await call('jordan', 'GET', '/api/push')
    expect([status, view]).toEqual([200, { publicKey: expect.stringMatching(/^B[A-Za-z0-9_-]{86}$/), devices: [], prefs: { plan: true, requests: true, rsvp: true, chat: true, checkin: true } }])
    const jwk = JSON.parse(readFileSync(join(dir, 'vapid.json'), 'utf8'))
    expect(jwk).toMatchObject({ kty: 'EC', crv: 'P-256', d: expect.any(String) })
    if (process.platform !== 'win32') expect(statSync(join(dir, 'vapid.json')).mode & 0o777).toBe(0o600)
    const again = createPush({ dataDir: dir, env: {}, fetch: async () => new Response(null, { status: 201 }) })
    const res = { writeHead: vi.fn(), end: vi.fn() }
    await again.handle({ method: 'GET', headers: {} }, res, { name: 'jordan' }, new URL('http://x/api/push'))
    expect(JSON.parse(res.end.mock.calls[0][0]).publicKey).toBe(view.publicKey)
  })

  it('forgets subscriptions when the keys are new (they were made for the old ones)', async () => {
    const d = mkdtempSync(join(tmpdir(), 'trip-push-'))
    writeFileSync(join(d, 'vapid.json'), '{ damaged')
    writeFileSync(join(d, 'push.json'), JSON.stringify({ jordan: { devices: [device(jordan)] } }))
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const p = createPush({ dataDir: d, env: {}, fetch: async () => new Response(null, { status: 201 }) })
    await p.flush()
    err.mockRestore()
    expect(JSON.parse(readFileSync(join(d, 'push.json'), 'utf8'))).toEqual({})
    expect(JSON.parse(readFileSync(join(d, 'vapid.json'), 'utf8'))).toMatchObject({ kty: 'EC', crv: 'P-256' })
  })

  it('keeps subscriptions and prefs per person', async () => {
    expect((await call('jordan', 'POST', '/api/push/subscribe', { subscription: jordan.sub }))[1].devices).toEqual([{ endpoint: jordan.sub.endpoint, at: expect.any(String) }])
    await call('jordan', 'POST', '/api/push/subscribe', { subscription: laptop.sub })
    await call('jordan', 'POST', '/api/push/subscribe', { subscription: jordan.sub }) // again: still one entry, now the newest
    expect((await call('jordan', 'GET', '/api/push'))[1].devices.map((d) => d.endpoint)).toEqual([laptop.sub.endpoint, jordan.sub.endpoint])

    // Sam sees none of it, and can't remove Jordan's device or change his prefs.
    expect((await call('sam', 'GET', '/api/push'))[1].devices).toEqual([])
    expect((await call('sam', 'POST', '/api/push/unsubscribe', { endpoint: jordan.sub.endpoint }))[0]).toBe(200)
    expect((await call('sam', 'PUT', '/api/push/prefs', { plan: false }))[1].prefs).toEqual({ plan: false, requests: true, rsvp: true, chat: true, checkin: true })
    expect((await call('jordan', 'GET', '/api/push'))[1]).toMatchObject({ devices: [{}, {}], prefs: { plan: true, requests: true, rsvp: true, chat: true, checkin: true } })
    expect((await call('sam', 'POST', '/api/push/test'))[0]).toBe(409)

    // A test goes to Jordan's devices only, and right away.
    const [status, body] = await call('jordan', 'POST', '/api/push/test')
    expect([status, body.sent]).toEqual([200, 2])
    expect(sent.map((s) => s.url).sort()).toEqual([jordan.sub.endpoint, laptop.sub.endpoint].sort())
    expect(JSON.parse(decrypt(sent.find((s) => s.url === laptop.sub.endpoint).body, laptop.ua, laptop.auth).toString())).toMatchObject({ title: 'Trip', url: '#/kit?section=notify' })

    expect((await call('jordan', 'POST', '/api/push/unsubscribe', { endpoint: laptop.sub.endpoint }))[1].devices.map((d) => d.endpoint)).toEqual([jordan.sub.endpoint])
    await push.flush()
    const saved = JSON.parse(readFileSync(join(dir, 'push.json'), 'utf8'))
    expect(Object.keys(saved).sort()).toEqual(['jordan', 'sam'])
    expect(saved.jordan.devices[0].keys).toEqual(jordan.sub.keys)
  })

  it('keeps the newest five devices', async () => {
    for (let n = 10; n < 16; n++) await call('riley', 'POST', '/api/push/subscribe', { subscription: browser('web.push.apple.com', n).sub })
    expect((await call('riley', 'GET', '/api/push'))[1].devices.map((d) => d.endpoint.match(/device-(\d+)/)[1])).toEqual(['11', '12', '13', '14', '15'])
  })

  it('gives a browser to whoever turned notifications on there last', async () => {
    // Alex's session ran out on a shared laptop without signing out, then Kim turned them on there.
    const shared = browser('web.push.apple.com', 20), phone = browser('fcm.googleapis.com', 21)
    await call('alex', 'POST', '/api/push/subscribe', { subscription: shared.sub })
    await call('alex', 'POST', '/api/push/subscribe', { subscription: phone.sub })
    await call('kim', 'POST', '/api/push/subscribe', { subscription: shared.sub })
    expect((await call('alex', 'GET', '/api/push'))[1].devices.map((d) => d.endpoint)).toEqual([phone.sub.endpoint])
    expect((await call('kim', 'GET', '/api/push'))[1].devices.map((d) => d.endpoint)).toEqual([shared.sub.endpoint])
  })

  it('drops a device the test finds gone', async () => {
    await call('mia', 'POST', '/api/push/subscribe', { subscription: browser('fcm.googleapis.com', 9).sub })
    expect((await call('mia', 'POST', '/api/push/test'))[1]).toMatchObject({ sent: 0 })
    await push.flush()
    expect((await call('mia', 'GET', '/api/push'))[1].devices).toEqual([])
  })

  it('refuses bad requests', async () => {
    expect((await call('jordan', 'POST', '/api/push/subscribe', { subscription: { ...jordan.sub, endpoint: 'https://example.com/hook' } }))[0]).toBe(400)
    expect((await call('jordan', 'POST', '/api/push/subscribe', { subscription: jordan.sub }, 'text/plain'))[0]).toBe(415)
    expect((await call('jordan', 'POST', '/api/push/subscribe', { subscription: jordan.sub, pad: 'x'.repeat(9000) }))[0]).toBe(413)
    expect((await call('jordan', 'PUT', '/api/push/prefs', { plan: 'no' }))[0]).toBe(400)
    expect((await call('jordan', 'PUT', '/api/push/prefs', { weather: true }))[0]).toBe(400)
    expect((await call('jordan', 'POST', '/api/push/unsubscribe', {}))[0]).toBe(400)
    expect((await call('jordan', 'GET', '/api/push/subscribe'))[0]).toBe(405)
    expect((await call('jordan', 'POST', '/api/push'))[0]).toBe(405)
    expect((await call('jordan', 'GET', '/api/push/nope'))[0]).toBe(404) // not ours: the server answers
  })
})
