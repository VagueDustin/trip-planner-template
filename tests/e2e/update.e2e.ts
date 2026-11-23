import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { signIn } from './auth'

// The app's own service worker runs here (playwright.config.ts blocks it for the other tests). A deploy
// is a new dist/sw.js on disk, which the server reads on every request: the browser's own update
// checks don't go through Playwright's routing, so faking one there isn't seen. One test at a time,
// since they share the file.
test.use({ serviceWorkers: 'allow' })
test.describe.configure({ mode: 'serial' })

const SW = resolve('dist/sw.js')
let built = ''
test.beforeAll(() => { built = readFileSync(SW, 'utf8') })
test.afterEach(() => writeFileSync(SW, built))
const deploy = (body: string) => writeFileSync(SW, body)

// null while Update reloads the page, so a poll just tries again.
const state = (page: Page) => page.evaluate(async () => {
  const reg = await navigator.serviceWorker.getRegistration()
  return { active: reg?.active?.state ?? null, waiting: !!reg?.waiting, controlled: !!navigator.serviceWorker.controller,
    precached: (await caches.keys()).some((k) => k.startsWith('workbox-precache')) }
}).catch(() => null)
const update = (page: Page) => page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())!.update() })

test('Update moves to a new version, even where a content blocker stops push scripts', async ({ page, context }) => {
  // Content blockers (uBlock Origin is built into Helium) drop web-push scripts by name: a service
  // worker that needs one installs as an empty shell that ignores Update and waits forever.
  await context.route(/push-sw/, (r) => r.abort('blockedbyclient'))
  await signIn(page)
  await expect.poll(() => state(page), { timeout: 20000 }).toMatchObject({ active: 'activated', precached: true })
  await page.reload()
  await expect.poll(() => state(page)).toMatchObject({ controlled: true, waiting: false })

  deploy(`${built}\n// the next version\n`)
  await update(page)
  const banner = page.locator('.update')
  await expect(banner).toContainText('New version ready', { timeout: 20000 })
  await banner.getByRole('button', { name: 'Update' }).click()
  // The new worker takes over and the page reloads on it: no banner, nothing left waiting.
  await expect.poll(() => state(page), { timeout: 20000 }).toMatchObject({ active: 'activated', waiting: false, controlled: true, precached: true })
  await expect(banner).toHaveCount(0)
})

// What the old generated sw.js did: its setup ran just after the script's first run and started by
// importing push-sw.js, so a blocked (or, now, missing) import left a worker with no routes, no
// precache and no Update handler.
const OLD_SW = `Promise.resolve().then(() => {
  importScripts('push-sw.js')
  self.addEventListener('message', (e) => { if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting() })
})`

test('a browser stuck on the old worker gets the new version with one Update', async ({ page, context }) => {
  await context.route(/push-sw/, (r) => r.abort('blockedbyclient'))
  // As on the live site before the fix: an old worker in charge that does nothing (nothing precached),
  // and the next old one waiting, ignoring Update.
  deploy(`${OLD_SW}\n// old\n`)
  await signIn(page)
  await expect.poll(() => state(page), { timeout: 20000 }).toMatchObject({ active: 'activated', precached: false })
  await page.reload() // now in its hands, so the next one has to wait
  await expect.poll(() => state(page)).toMatchObject({ controlled: true })
  deploy(`${OLD_SW}\n// old again\n`)
  await update(page)
  await expect.poll(() => state(page)).toMatchObject({ waiting: true })

  deploy(built) // the fix
  await page.reload()
  // The banner shows straight away for the old waiting worker; Update goes to the fixed one instead.
  const banner = page.locator('.update')
  await banner.getByRole('button', { name: 'Update' }).click({ timeout: 20000 })
  await expect.poll(() => state(page), { timeout: 20000 }).toMatchObject({ active: 'activated', waiting: false, controlled: true, precached: true })
  await expect(banner).toHaveCount(0)
})

test('Update also reloads a hard-refreshed page, which no service worker controls', async ({ page, context }) => {
  await signIn(page)
  await expect.poll(() => state(page), { timeout: 20000 }).toMatchObject({ active: 'activated', precached: true })
  // Another tab (or the home-screen app) keeps the current version in use, so a new one has to wait.
  const other = await context.newPage()
  await other.goto('/')
  await expect.poll(() => state(other)).toMatchObject({ controlled: true })

  deploy(`${built}\n// the next version\n`)
  const cdp = await context.newCDPSession(page)
  await cdp.send('Page.reload', { ignoreCache: true }) // Ctrl+Shift+R: loads without the service worker
  await page.locator('main.main').waitFor()
  expect(await state(page)).toMatchObject({ controlled: false })
  const banner = page.locator('.update')
  await expect(banner).toContainText('New version ready', { timeout: 20000 })
  await banner.getByRole('button', { name: 'Update' }).click()
  await expect.poll(() => state(page), { timeout: 20000 }).toMatchObject({ active: 'activated', waiting: false, controlled: true })
  await expect(banner).toHaveCount(0)
})
