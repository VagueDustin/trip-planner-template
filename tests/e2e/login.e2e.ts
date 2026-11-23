import { expect, test } from '@playwright/test'
import { signIn } from './auth'

const LIVE = '/?now=2027-11-01T20:05'
const BEFORE = '/?now=2027-10-25T09:00' // pre-trip page with the flight list

test('signed out, the app sends you to sign in, and a wrong password says so', async ({ page }) => {
  await page.goto('/')
  await expect(page).toHaveURL(/\/login$/)
  await page.getByLabel('Username').fill('owner')
  await page.getByLabel('Password').fill('not the password')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page.getByRole('alert')).toHaveText('Wrong username or password.')
})

test('owner edits reach a read-only viewer; confirmation codes stay with the owner', async ({ page }) => {
  await signIn(page, 'owner')
  await page.goto(BEFORE)
  await expect(page.locator('.flights')).toContainText('TEST01')

  await page.goto('/#/kit')
  const box = page.getByRole('checkbox', { name: /^Booked: / }).first()
  const label = (await box.getAttribute('aria-label'))!
  await Promise.all([
    page.waitForResponse((r) => r.url().endsWith('/api/state') && r.request().method() === 'PUT' && r.ok()),
    box.check(),
  ])
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/login$/)

  await signIn(page, 'viewer')
  await page.goto('/#/kit')
  const same = page.getByRole('checkbox', { name: label, exact: true })
  await expect(same).toBeChecked()
  await expect(same).toBeDisabled()
  await expect(page.getByText('can change your own plan')).toBeVisible()

  // A friend changes their own plan (Swap, day options) but only looks at the group plan.
  await page.goto(LIVE)
  await expect(page.locator('.tl-card').first()).toBeVisible()
  await expect(page.getByRole('button', { name: /^Swap / }).first()).toBeVisible()
  await expect(page.getByRole('button', { name: /^Day options/ })).toBeVisible()
  await page.getByRole('group', { name: 'Whose plan' }).getByRole('button', { name: /^Group plan/ }).click()
  await expect(page.locator('.tl-card').first()).toBeVisible()
  await expect(page.getByRole('button', { name: /^Swap / })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /^Day options/ })).toHaveCount(0)

  await page.goto(BEFORE)
  await expect(page.locator('.flights')).toBeVisible()
  await expect(page.locator('.flights')).not.toContainText('TEST0')
})

test("friends say they're in and suggest ideas; the owner sees both", async ({ page }) => {
  await signIn(page, 'viewer')
  await page.goto(LIVE)
  await page.locator('.tl-card').first().click()
  const sheet = page.getByRole('dialog')
  const title = await sheet.getByRole('heading', { level: 2 }).first().innerText()
  await Promise.all([
    page.waitForResponse((r) => r.url().endsWith('/api/rsvp') && r.ok()),
    sheet.getByRole('button', { name: "I'm in" }).click(),
  ])
  await expect(sheet.getByRole('button', { name: "I'm in" })).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Escape')

  await page.getByLabel('Your suggestion').fill('Karaoke after dinner?')
  await Promise.all([
    page.waitForResponse((r) => r.url().endsWith('/api/suggest') && r.ok()),
    page.getByRole('button', { name: 'Send' }).click(),
  ])
  await page.goto('/#/kit')
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/login$/)

  await signIn(page, 'owner')
  await page.goto(LIVE)
  await expect(page.locator('.sugg-text', { hasText: 'Karaoke after dinner?' })).toBeVisible()
  await expect(page.locator('.tl-card', { hasText: title }).first()).toContainText('viewer')
})
