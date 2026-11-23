import { expect, test, type Page } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { hashPassword } from '../../server/util.mjs'
import { signIn } from './auth'

// A friend of their own: the tests run in parallel, and the viewer's Kit and days must not move to
// this trip under them. The server picks up users.json changes on the next request.
const PAT = 'pat-test-pass'
test.beforeAll(async () => {
  const file = join('node_modules/.cache/e2e-data', 'users.json') // DATA in playwright.config.ts
  const users = JSON.parse(readFileSync(file, 'utf8'))
  users.pat = { role: 'viewer', hash: await hashPassword(PAT), since: new Date(Date.now() - 60e3).toISOString() }
  writeFileSync(file, JSON.stringify(users))
})

async function signInPat(page: Page) {
  await page.goto('/login')
  await page.getByLabel('Username').fill('pat')
  await page.getByLabel('Password').fill(PAT)
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.locator('main.main').waitFor()
}

test('a friend enters their flights and stay, gets a taxi card for it, and the owner sees their trip', async ({ page }) => {
  await signInPat(page)
  await page.goto('/#/kit?section=trip')
  const form = page.getByRole('form', { name: 'Your trip' })

  await form.getByRole('button', { name: 'Add a flight' }).click()
  const out = form.getByRole('group', { name: 'Flight 1' })
  await out.getByLabel('Flight number').fill('JL61')
  await out.getByLabel('Airline').fill('JAL')
  await out.getByLabel('From', { exact: true }).selectOption('LAX')
  await out.getByLabel('To', { exact: true }).selectOption('HND')
  await out.getByLabel(/^Leaves/).fill('2027-10-29T11:00')
  await out.getByLabel(/^Lands/).fill('2027-10-30T15:00')
  await expect(out).toContainText('12h 0m in the air') // 11:00 in LA (still daylight time) to 15:00 next day in Tokyo

  await form.getByRole('button', { name: 'Add a flight' }).click()
  const back = form.getByRole('group', { name: 'Flight 2' })
  await expect(back.getByLabel('From', { exact: true })).toHaveValue('HND') // starts where the last one landed
  await back.getByLabel('Flight number').fill('JL62')
  await back.getByLabel('To', { exact: true }).selectOption('LAX')
  await back.getByLabel(/^Leaves/).fill('2027-11-17T17:00')
  await back.getByLabel(/^Lands/).fill('2027-11-17T10:00')
  await expect(form.locator('.trip-days')).toContainText('Tokyo Oct 30 to Nov 8, Kyoto Nov 9 to Nov 10, Osaka Nov 11 to Nov 12, Kyoto Nov 13, Tokyo Nov 14 to Nov 17')

  await form.getByRole('button', { name: 'Add a stay' }).click()
  const stay = form.getByRole('group', { name: 'Stay 1' })
  await stay.getByRole('button', { name: 'Japan' }).click()
  await stay.getByLabel('Name', { exact: true }).fill('Test Hotel Shinjuku')
  await stay.getByLabel('Name in Japanese').fill('テストホテル新宿')
  await stay.getByLabel(/^Address in Japanese/).fill('東京都新宿区歌舞伎町1-2-3')
  await stay.getByLabel('Check-in').fill('2027-10-30')
  await stay.getByLabel('Check-out').fill('2027-11-17')
  // Coordinates typed by hand wait until you leave the field: "35.6812, 1" is not a place in Tokyo.
  await stay.getByLabel('Google Maps link for stay 1').pressSequentially('35.6812, 139.7671')
  await expect(stay.locator('.trip-where')).toHaveText('not set')
  await stay.getByLabel('Google Maps link for stay 1').blur()
  await expect(stay.locator('.trip-where')).toHaveText('From the link')

  await Promise.all([
    page.waitForResponse((r) => r.url().endsWith('/api/trip') && r.request().method() === 'PUT' && r.ok()),
    form.getByRole('button', { name: 'Save trip' }).click(),
  ])
  await expect(page.getByText('Your trip is saved')).toBeVisible()

  // Kit's taxi card is the stay just entered (the owner has no Near me base in this run).
  await page.goto('/#/kit?section=transit')
  await page.reload()
  await page.getByRole('button', { name: /Show this to a taxi/ }).click()
  const card = page.getByRole('dialog', { name: 'Address of Test Hotel Shinjuku' })
  await expect(card).toContainText('東京都新宿区歌舞伎町1-2-3')
  await expect(card).toContainText('この住所までお願いします。')
  await card.click() // tap anywhere to close
  await expect(card).toHaveCount(0)

  await page.goto('/#/kit?section=account')
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/login$/)

  await signIn(page, 'owner')
  // shortcut: Kit opens after the first pull, since useStored (lib/social.ts) misses a pull that lands
  // between a render and its subscription; drop this wait once it re-reads on subscribing.
  await page.waitForFunction(() => localStorage.getItem('trips')?.includes('"pat"'))
  await page.goto('/#/kit?section=trip')
  await page.getByRole('group', { name: 'Whose trip' }).getByRole('button', { name: 'Pat' }).click()
  const theirs = page.getByRole('form', { name: "Pat's trip" })
  await expect(theirs.getByRole('group', { name: 'Flight 1' }).getByLabel('Flight number')).toHaveValue('JL61')
  await expect(theirs.getByRole('group', { name: 'Flight 2' }).getByLabel(/^Lands/)).toHaveValue('2027-11-17T10:00')
  await expect(theirs.getByRole('group', { name: 'Stay 1' }).getByLabel('Name', { exact: true })).toHaveValue('Test Hotel Shinjuku')
  await expect(theirs.locator('.trip-days')).toContainText("Pat's days")
})
