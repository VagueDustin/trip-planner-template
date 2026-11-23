// Fresh server data for the e2e run: one owner, three viewers (friends), no state. Test-only passwords.
// `sam` has her own trip in the code (data/trip.ts: from Oct 30), so she isn't there for Honolulu.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const USERS = { owner: 'owner-test-pass', viewer: 'viewer-test-pass', friend: 'friend-test-pass', sam: 'sam-test-pass' }

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { hashPassword } = await import('../../server/util.mjs')
  const dir = process.env.DATA
  if (!dir) throw new Error('Set DATA')
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const since = new Date(Date.now() - 60e3).toISOString()
  const users = {}
  for (const [name, password] of Object.entries(USERS)) users[name] = { role: name === 'owner' ? 'owner' : 'viewer', hash: await hashPassword(password), since }
  writeFileSync(join(dir, 'users.json'), JSON.stringify(users))
}
