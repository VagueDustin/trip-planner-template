import { expect, test, type Page } from '@playwright/test'
import { signIn } from './auth'

// Days no other test changes, so parallel runs never see each other's edits: Seoul and Honolulu days
// for the group plan (their ideas can't be on the Tokyo days other tests look at) and a Tokyo day
// for one friend's own plan.
const SEOUL_DAY = '2027-11-15'
const SEOUL_DAY_2 = '2027-11-16'
const HONOLULU_DAY = '2027-10-28' // Sam's trip starts Oct 30
const TOKYO_DAY = '2027-11-05'

async function signOut(page: Page) {
  await page.goto('/#/kit')
  await page.getByRole('button', { name: 'Sign out' }).click()
  await expect(page).toHaveURL(/\/login$/)
}

const saved = (page: Page) => page.waitForResponse((r) => r.url().endsWith('/api/state') && r.request().method() === 'PUT' && r.ok())
const stop = (page: Page, title: string) => page.locator('.tl-card').filter({ has: page.getByText(title, { exact: true }) })

/** Add plan > Your plan on the day on screen. */
async function addOwnPlan(page: Page, title: string, start: string) {
  await page.locator('.plan-tools').getByRole('button', { name: 'Add plan' }).click()
  const form = page.getByRole('dialog', { name: 'Add plan' })
  await form.getByLabel('Title').fill(title)
  await form.locator('#plan-time').fill(start)
  await Promise.all([saved(page), form.getByRole('button', { name: 'Add plan' }).click()])
  await expect(stop(page, title)).toContainText('Pinned by you')
}

test('a friend adds an idea to the group plan; the owner sees who added it and can take it back', async ({ page }) => {
  await signIn(page, 'viewer')
  await page.goto(`/#/day/${SEOUL_DAY}`)
  const idea = page.locator('.day-side .cards .card').first()
  const title = (await idea.locator('.card-title').innerText()).trim()
  await idea.click()
  const pick = page.getByRole('dialog').getByRole('region', { name: 'Plan for' })
  await pick.getByRole('button', { name: 'Group plan' }).click()
  await pick.getByLabel('Day', { exact: true }).selectOption(SEOUL_DAY)
  await Promise.all([
    page.waitForResponse((r) => r.url().endsWith('/api/group') && r.ok()),
    pick.getByRole('button', { name: 'Add to the group plan' }).click(),
  ])
  await expect(pick).toContainText('In the group plan for')
  await page.keyboard.press('Escape')
  await expect(stop(page, title)).toContainText('Added by you')
  await signOut(page)

  await signIn(page, 'owner')
  await page.goto(`/#/day/${SEOUL_DAY}`)
  await expect(stop(page, title)).toContainText('Added by Viewer')
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/group?id=') && r.request().method() === 'DELETE' && r.ok()),
    stop(page, title).getByRole('button', { name: /^Take back/ }).click(),
  ])
  await expect(stop(page, title)).toHaveCount(0)
})

test("a friend's own plan can leave the group's and come back; others see it but can't change it", async ({ page }) => {
  await signIn(page, 'friend')
  await page.goto(`/#/day/${TOKYO_DAY}`)
  const line = page.locator('.lens-line')
  await expect(line).toHaveText('Following the group plan')
  const skip = () => Promise.all([saved(page), page.getByRole('button', { name: /^Skip / }).first().click()])

  const skipped = (await page.locator('.tl-card .card-title').first().innerText()).trim()
  await skip()
  await expect(stop(page, skipped)).toHaveCount(0)
  await expect(line).toContainText('Your own plan this day: 1 change')
  await expect(page.getByRole('button', { name: /^Your plan/ })).toContainText('own plan (1 change)')
  // A plan of your own is a change too, and going back takes it off the day.
  await addOwnPlan(page, 'Dinner with Kenji', '19:00')
  await expect(line).toContainText('Your own plan this day: 2 changes')
  await Promise.all([saved(page), line.getByRole('button', { name: 'Back to the group plan' }).click()])
  await expect(line).toHaveText('Following the group plan')
  await expect(stop(page, skipped)).toHaveCount(1)
  await expect(stop(page, 'Dinner with Kenji')).toHaveCount(0)

  await skip()
  await signOut(page)
  await signIn(page, 'owner')
  await page.goto(`/#/day/${TOKYO_DAY}`)
  const theirs = page.getByRole('group', { name: 'Whose plan' }).getByRole('button', { name: /^Friend's plan/ })
  await expect(theirs).toContainText('own plan (1 change)')
  await theirs.click()
  await expect(theirs).toHaveAttribute('aria-pressed', 'true')
  await expect(line).toHaveText("View only: this is Friend's own plan.")
  await expect(page.locator('.tl-card').first()).toBeVisible()
  await expect(page.getByRole('button', { name: /^(Swap|Skip) / })).toHaveCount(0)
})

test('a plan of your own moves to the group plan with Suggest to the group', async ({ page }) => {
  await signIn(page, 'viewer')
  await page.goto(`/#/day/${SEOUL_DAY_2}`)
  await addOwnPlan(page, 'Soju with Minji', '20:00')
  await Promise.all([
    page.waitForResponse((r) => r.url().endsWith('/api/group') && r.ok()),
    saved(page), // your own copy goes
    stop(page, 'Soju with Minji').getByRole('button', { name: /^Suggest / }).click(),
  ])
  await expect(stop(page, 'Soju with Minji')).toHaveCount(1) // moved, not copied
  await expect(stop(page, 'Soju with Minji')).toContainText('Added by you')
  await signOut(page)

  await signIn(page, 'owner')
  await page.goto(`/#/day/${SEOUL_DAY_2}`)
  await expect(stop(page, 'Soju with Minji')).toContainText('Added by Viewer')
})

test("someone who isn't on the trip that day: the live home keeps the bar, and their Plan for shows the group's pin", async ({ page }) => {
  await signIn(page, 'owner')
  await page.goto(`/?now=${HONOLULU_DAY}T10:00`)
  const bar = page.getByRole('group', { name: 'Whose plan' })
  const sam = bar.getByRole('button', { name: /^Sam's plan/ })
  await expect(sam).toContainText('not on the trip')
  await sam.click()
  await expect(page).toHaveURL(new RegExp(`#/day/${HONOLULU_DAY}$`))
  await expect(sam).toHaveAttribute('aria-pressed', 'true')

  // The group plan gets a Honolulu idea; Sam opens it.
  await bar.getByRole('button', { name: /^Group plan/ }).click()
  await page.locator('.day-side .cards .card').first().click()
  const pick = page.getByRole('dialog').getByRole('region', { name: 'Plan for' })
  await pick.getByLabel('Day', { exact: true }).selectOption(HONOLULU_DAY)
  await Promise.all([saved(page), pick.getByRole('button', { name: 'Plan it' }).click()])
  const id = await page.evaluate((day) => Object.entries(JSON.parse(localStorage.getItem('plan-overrides')!).pin)
    .find(([, p]) => (p as { date: string }).date === day)![0], HONOLULU_DAY)
  await page.keyboard.press('Escape')
  await signOut(page)

  await signIn(page, 'sam')
  await page.goto(`/#/item/${id}`)
  const theirs = page.getByRole('dialog').getByRole('region', { name: 'Add to the group plan' })
  await expect(theirs).toContainText('In the group plan for')
  await expect(theirs.getByRole('button', { name: /^(Move|Plan it)$/ })).toHaveCount(0)
})

test("the forecast follows whose plan is on screen (Sam's has no Honolulu days, the group's does)", async ({ page }) => {
  await signIn(page, 'owner')
  // Fresh forecasts on this device, so nothing is fetched, and Sam's plan on screen when the app starts.
  await page.evaluate((day) => {
    const wx = (days = {}) => JSON.stringify({ at: Date.now(), days })
    localStorage.setItem('wx:honolulu', wx({ [day]: { code: 0, tmax: 30, tmin: 22, pop: 5 } }))
    localStorage.setItem('wx:tokyo', wx())
    localStorage.setItem('wx:seoul', wx())
    localStorage.setItem('lens', JSON.stringify('sam'))
  }, HONOLULU_DAY)
  await page.goto(`/#/day/${HONOLULU_DAY}`)
  await page.reload()
  const bar = page.getByRole('group', { name: 'Whose plan' })
  await expect(bar.getByRole('button', { name: /^Sam's plan/ })).toHaveAttribute('aria-pressed', 'true')
  await bar.getByRole('button', { name: /^Group plan/ }).click()
  await expect(page.locator('.day-meta .wx')).toContainText('86°/72°F')
})
