// Passwords and JSON files: plain Node, no trip code, so users.mjs and the e2e seed run without the
// server bundle (server.mjs imports the app's TypeScript and only runs bundled or under vitest).
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { promisify } from 'node:util'

const scryptAsync = promisify(scrypt)
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }
export const ROLES = ['owner', 'viewer']
export const NAME = /^[a-z0-9][a-z0-9._-]{0,31}$/

export async function hashPassword(password) {
  const salt = randomBytes(16)
  const key = await scryptAsync(password.normalize('NFC'), salt, 32, SCRYPT)
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64url')}$${key.toString('base64url')}`
}

export async function verifyPassword(password, stored) {
  const [alg, N, r, p, salt, key] = String(stored).split('$')
  const want = Buffer.from(key ?? '', 'base64url')
  if (alg !== 'scrypt' || want.length < 16) return false
  try {
    const got = await scryptAsync(password.normalize('NFC'), Buffer.from(salt, 'base64url'), want.length, { N: +N, r: +r, p: +p, maxmem: SCRYPT.maxmem })
    return timingSafeEqual(got, want)
  } catch { return false }
}

export async function readJson(file, fallback) {
  try { return JSON.parse(await readFile(file, 'utf8')) } catch (e) {
    if (e.code === 'ENOENT') return fallback
    throw new Error(`${file}: ${e.message}`) // never start on a damaged file and overwrite it
  }
}

/**
 * readJson for files the server can rebuild: one that isn't valid JSON (or fails `ok`) is moved
 * aside to <file>.<time>.bad, never overwritten, and undefined is returned so the site still starts.
 */
export async function readJsonOrSetAside(file, fallback, ok = () => true) {
  let value
  try { value = JSON.parse(await readFile(file, 'utf8')) } catch (e) {
    if (e.code === 'ENOENT') return fallback
    if (!(e instanceof SyntaxError)) throw new Error(`${file}: ${e.message}`)
  }
  if (value !== undefined && ok(value)) return value
  const bad = `${file}.${Date.now()}.bad`
  await rename(file, bad)
  console.error(`!!! ${file} is damaged; moved it to ${bad}`)
  return undefined
}

/** Write to a temp file and rename, so a crash mid-write never leaves half a file. */
export async function writeJson(file, value) {
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  await writeFile(tmp, JSON.stringify(value, null, 1), { mode: 0o600 }) // holds password hashes and session ids
  await rename(tmp, file)
}

export const isMap = (v) => !!v && typeof v === 'object' && !Array.isArray(v)

/** `calls` per window for each key: limited(key, n) counts n and returns 0 when they may go on, else the seconds until they may. */
export function rateLimit(calls, windowMs) {
  const seen = new Map()
  return (key, n = 1, now = Date.now()) => {
    let r = seen.get(key)
    if (!r || now - r.start >= windowMs) seen.set(key, (r = { start: now, n: 0 }))
    r.n += n
    return r.n > calls ? Math.max(1, Math.ceil((r.start + windowMs - now) / 1000)) : 0
  }
}
