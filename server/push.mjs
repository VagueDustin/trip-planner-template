// Web Push to people's phones (iOS 16.4+ home-screen app, Android, desktop) with node:crypto only:
// VAPID (RFC 8292) signs who we are, aes128gcm (RFC 8291) encrypts what we say. Keys are made on
// first start (DATA/vapid.json); subscriptions and what each person wants to hear about are kept
// per person in DATA/push.json. Changes are coalesced per person, so a burst of edits is one buzz.
import { createCipheriv, createECDH, createPrivateKey, ECDH, generateKeyPairSync, hkdfSync, randomBytes, sign } from 'node:crypto'
import { join } from 'node:path'
import { isMap, readJsonOrSetAside, writeJson } from './util.mjs'

export const KINDS = ['plan', 'requests', 'rsvp', 'chat', 'checkin']
const MAX_DEVICES = 5
const TTL = 12 * 3600 // a change older than half a day isn't news
const WAIT = 45e3, MAX_WAIT = 180e3 // wait this long for more changes, but never longer than that in all
const CHAT_WAIT = 3e3 // a chat message goes out almost at once (a quick burst is still one buzz)
// The push services browsers use (Apple, Google, Mozilla, Microsoft): the server never posts anywhere else.
const PUSH_HOST = /^(?:[a-z0-9-]+\.)*(?:push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)$|^(?:fcm|android)\.googleapis\.com$/
const B64URL = /^[A-Za-z0-9_-]+={0,2}$/

const hkdf = (ikm, salt, info, len) => Buffer.from(hkdfSync('sha256', ikm, salt, info, len))

/**
 * Encrypt one push message for a subscription (RFC 8291, aes128gcm, a single record). `salt` and
 * `ecdh` (the sender's key pair) are random unless given, which only the tests do.
 */
export function encrypt(payload, { p256dh, auth }, { salt = randomBytes(16), ecdh } = {}) {
  const ua = Buffer.from(p256dh, 'base64url')
  if (!ecdh) { ecdh = createECDH('prime256v1'); ecdh.generateKeys() }
  const as = ecdh.getPublicKey()
  const ikm = hkdf(ecdh.computeSecret(ua), Buffer.from(auth, 'base64url'), Buffer.concat([Buffer.from('WebPush: info\0'), ua, as]), 32)
  const cek = hkdf(ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16)
  const nonce = hkdf(ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12)
  const c = createCipheriv('aes-128-gcm', cek, nonce)
  const body = Buffer.concat([c.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), c.final(), c.getAuthTag()])
  const head = Buffer.alloc(21)
  salt.copy(head)
  head.writeUInt32BE(4096, 16) // record size
  head[20] = as.length
  return Buffer.concat([head, as, body])
}

/** The Authorization header for one push service (RFC 8292): a JWT under 24 h old, as Apple requires. */
export function vapidAuth(endpoint, { key, publicKey }, subject, now = Date.now()) {
  const part = (v) => Buffer.from(JSON.stringify(v)).toString('base64url')
  const unsigned = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + TTL, sub: subject })}`
  const sig = sign('sha256', Buffer.from(unsigned), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')
  return `vapid t=${unsigned}.${sig}, k=${publicKey}`
}

/** A browser's PushSubscription as this server keeps it, or null when it isn't one we can use. */
export function checkSubscription(s) {
  if (!isMap(s) || typeof s.endpoint !== 'string' || s.endpoint.length > 1024 || !isMap(s.keys)) return null
  let u
  try { u = new URL(s.endpoint) } catch { return null }
  if (u.protocol !== 'https:' || u.port || u.username || u.password || !PUSH_HOST.test(u.hostname)) return null
  const { p256dh, auth } = s.keys
  if (typeof p256dh !== 'string' || typeof auth !== 'string' || !B64URL.test(p256dh) || !B64URL.test(auth)) return null
  const pk = Buffer.from(p256dh, 'base64url')
  if (pk.length !== 65 || pk[0] !== 4 || Buffer.from(auth, 'base64url').length !== 16) return null
  try { ECDH.convertKey(pk, 'prime256v1') } catch { return null } // not a point on the curve
  return { endpoint: s.endpoint, keys: { p256dh, auth } }
}

/** One notification for a batch of changes: the first one, and how many more. */
export function summary(list) {
  const [first] = list, more = list.length - 1
  const same = (k) => list.every((m) => m[k] === first[k])
  return {
    title: same('title') ? first.title : 'Trip plan',
    body: `${first.body}${more ? ` and ${more} more ${same('kind') && first.kind === 'chat' ? 'message' : 'change'}${more > 1 ? 's' : ''}` : ''}`.slice(0, 400),
    url: same('url') ? first.url : '#/',
    tag: same('tag') ? first.tag : 'trip',
  }
}

const prefsOf = (u) => ({ plan: true, requests: true, rsvp: true, chat: true, checkin: true, ...(isMap(u?.prefs) ? u.prefs : {}) })
const isJwk = (v) => { try { return isMap(v) && !!createPrivateKey({ key: v, format: 'jwk' }) } catch { return false } }

export function createPush({ dataDir, env = process.env, fetch = globalThis.fetch }) {
  const vapidFile = join(dataDir, 'vapid.json'), subsFile = join(dataDir, 'push.json')
  const subject = env.PUSH_SUBJECT || 'mailto:admin@example.com'

  const ready = (async () => {
    let jwk = await readJsonOrSetAside(vapidFile, undefined, isJwk)
    const subs = new Map(Object.entries((await readJsonOrSetAside(subsFile, {}, isMap)) ?? {}))
    if (!jwk) {
      jwk = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' })
      await writeJson(vapidFile, jwk)
      // Subscriptions were made with the old key, and push services refuse them now.
      if (subs.size) { subs.clear(); await writeJson(subsFile, {}) }
    }
    const publicKey = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]).toString('base64url')
    return { subs, vapid: { key: createPrivateKey({ key: jwk, format: 'jwk' }), publicKey } }
  })()
  ready.catch((e) => console.error('push:', e.message)) // handle() answers 500 until it's fixed

  let saveQ = Promise.resolve()
  const save = (subs) => (saveQ = saveQ.then(() => writeJson(subsFile, Object.fromEntries(subs))).catch((e) => console.error('push.json:', e.message)))

  /** Send one notification to all of a person's devices now; returns how many took it. */
  async function sendTo(name, msg) {
    const { subs, vapid } = await ready
    const devices = subs.get(name)?.devices ?? []
    const payload = JSON.stringify(msg)
    const codes = await Promise.all(devices.map(async (d) => {
      try {
        const r = await fetch(d.endpoint, {
          method: 'POST',
          headers: { TTL: String(TTL), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', Authorization: vapidAuth(d.endpoint, vapid, subject) },
          body: encrypt(payload, d.keys),
          signal: AbortSignal.timeout(15e3),
        })
        r.body?.cancel().catch(() => {})
        return r.status
      } catch (e) { return e.name === 'TimeoutError' ? 'timeout' : 'error' }
    }))
    // 404 and 410: the subscription is gone (app removed, permission taken back).
    const gone = new Set(devices.filter((_, i) => codes[i] === 404 || codes[i] === 410))
    const u = subs.get(name)
    if (gone.size && u) { subs.set(name, { ...u, devices: u.devices.filter((d) => !gone.has(d)) }); save(subs) }
    // Counts and status codes only: endpoints and keys are as good as a password to that device.
    console.log(`push: ${name}: ${codes.join(' ') || 'no devices'}${gone.size ? `, removed ${gone.size}` : ''}`)
    return codes.filter((c) => c >= 200 && c < 300).length
  }

  // Per person: the changes waiting to go out, when the first came, and the timer that sends them.
  const pending = new Map()
  const inflight = new Set()
  function deliver(name) {
    const p = pending.get(name)
    if (!p) return
    pending.delete(name)
    clearTimeout(p.timer)
    const run = (async () => {
      const { subs } = await ready
      const u = subs.get(name), prefs = prefsOf(u)
      const items = p.items.filter((m) => prefs[m.kind] !== false)
      if (u?.devices?.length && items.length) await sendTo(name, summary(items))
    })().catch((e) => console.error('push:', e.message)).finally(() => inflight.delete(run))
    inflight.add(run)
  }

  /** Tell these people about a change ({ title, body, url, tag, kind }), batched with what follows it. */
  function notify(names, msg) {
    const now = Date.now()
    for (const name of names) {
      const p = pending.get(name) ?? { items: [], first: now }
      p.items.push(msg)
      clearTimeout(p.timer)
      p.timer = setTimeout(() => deliver(name), Math.max(0, Math.min(msg.kind === 'chat' || p.items.some((m) => m.kind === 'chat') ? CHAT_WAIT : WAIT, p.first + MAX_WAIT - now)))
      p.timer.unref?.()
      pending.set(name, p)
    }
  }

  /**
   * A one-off reminder (check-in opening) to one person, sent at most once per `key`: the keys sent
   * are kept with their devices, so a restart doesn't buzz them again. True once it has gone out.
   */
  const reminding = new Set()
  async function remind(name, key, msg) {
    const { subs } = await ready
    const u = subs.get(name)
    if (!u?.devices?.length || u.sent?.includes(key) || prefsOf(u)[msg.kind] === false || reminding.has(name + key)) return false
    reminding.add(name + key)
    // In `inflight`, so shutdown (flush) waits for the send and the saved key: no second buzz after a restart.
    const run = (async () => {
      if (!(await sendTo(name, msg))) return false // tried again on the next tick
      const now = subs.get(name)
      subs.set(name, { ...now, sent: [...(now.sent ?? []), key].slice(-50) })
      save(subs)
      return true
    })().finally(() => { reminding.delete(name + key); inflight.delete(run) })
    inflight.add(run)
    return run
  }

  async function body(req) {
    if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) throw Object.assign(new Error('json only'), { status: 415 })
    const chunks = []
    let size = 0
    for await (const c of req) { if ((size += c.length) > 8192) throw Object.assign(new Error('too large'), { status: 413 }); chunks.push(c) }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { throw Object.assign(new Error('bad body'), { status: 400 }) }
  }

  /** Handle /api/push* for the signed-in user; false when this path isn't ours. */
  async function handle(req, res, user, url) {
    const what = url.pathname === '/api/push' ? '' : url.pathname.slice('/api/push/'.length)
    const METHOD = { '': 'GET', subscribe: 'POST', unsubscribe: 'POST', prefs: 'PUT', test: 'POST' }
    if (!Object.hasOwn(METHOD, what)) return false
    const send = (status, v) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(v)); return true }
    if (req.method !== METHOD[what]) return send(405, { error: 'method' })
    const { subs, vapid } = await ready
    const me = () => subs.get(user.name) ?? { devices: [] }
    const view = () => ({ publicKey: vapid.publicKey, devices: me().devices.map(({ endpoint, at }) => ({ endpoint, at })), prefs: prefsOf(me()) })
    if (what === '') return send(200, view())
    let b
    try { b = what === 'test' ? {} : await body(req) } catch (e) { return send(e.status, { error: e.message }) }

    if (what === 'subscribe') {
      const s = checkSubscription(b?.subscription)
      if (!s) return send(400, { error: 'bad-subscription', message: "This browser's push address isn't one the trip can send to." })
      // One browser is one person's: when someone else turns it on there, whoever had it stops hearing there.
      for (const [n, u] of subs) if (n !== user.name && u?.devices?.some((d) => d.endpoint === s.endpoint)) subs.set(n, { ...u, devices: u.devices.filter((d) => d.endpoint !== s.endpoint) })
      // Newest five: a phone you replaced drops off on its own.
      const devices = [...me().devices.filter((d) => d.endpoint !== s.endpoint), { ...s, at: new Date().toISOString() }].slice(-MAX_DEVICES)
      subs.set(user.name, { ...me(), devices })
    } else if (what === 'unsubscribe') {
      if (typeof b?.endpoint !== 'string') return send(400, { error: 'bad-endpoint' })
      if (!me().devices.some((d) => d.endpoint === b.endpoint)) return send(200, view())
      subs.set(user.name, { ...me(), devices: me().devices.filter((d) => d.endpoint !== b.endpoint) })
    } else if (what === 'prefs') {
      if (!isMap(b) || !Object.entries(b).every(([k, v]) => KINDS.includes(k) && typeof v === 'boolean')) return send(400, { error: 'bad-prefs' })
      subs.set(user.name, { ...me(), prefs: { ...prefsOf(me()), ...b } })
    } else {
      if (!me().devices.length) return send(409, { error: 'no-devices', message: 'Turn on notifications on this device first.' })
      const sent = await sendTo(user.name, { title: 'Trip', body: 'Test notification: this is how plan changes will show up.', url: '#/kit?section=notify', tag: 'test' })
      return send(200, { ...view(), sent })
    }
    save(subs)
    return send(200, view())
  }

  return {
    handle,
    notify,
    remind,
    /** Send everything still waiting now (shutdown) and wait for it, and for the file, to finish. */
    async flush() {
      await ready.catch(() => {})
      for (const name of [...pending.keys()]) deliver(name)
      await Promise.all([...inflight])
      await saveQ
    },
  }
}
