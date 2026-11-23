import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { signIn } from './auth'

// A Tokyo evening mid-trip, local to that day's city.
const LIVE = '/?now=2027-11-01T20:05'

test.beforeEach(({ page }) => signIn(page))

const tab = (page: Page, label: string) => page.getByRole('navigation', { name: 'Sections' }).getByRole('link', { name: label })

test('tabs navigate between every section', async ({ page }) => {
  await page.goto(LIVE)
  for (const [label, hash, check] of [
    ['Explore', '#/explore', page.getByRole('heading', { level: 1, name: 'Explore' })],
    ['Ask', '#/ask', page.getByRole('heading', { level: 1, name: 'Ask' })],
    ['Map', '#/map', page.locator('.main-map .mapwrap')],
    ['Kit', '#/kit', page.getByRole('heading', { level: 1, name: 'Travel kit' })],
    ['Today', '#/', page.locator('.day-head h1')],
  ] as const) {
    await tab(page, label).click()
    await expect(page).toHaveURL(new RegExp(`${hash.replace('/', '\\/')}$`))
    await expect(tab(page, label)).toHaveAttribute('aria-current', 'page')
    await expect(check).toBeVisible()
  }
  // All days lives under Today, and the 2022 history under Kit.
  for (const [hash, label, name] of [['#/days', 'Today', 'All days'], ['#/been', 'Kit', "Where you've been"]] as const) {
    await page.goto('/' + hash)
    await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
    await expect(tab(page, label)).toHaveAttribute('aria-current', 'page')
  }
})

test('a live day shows the Now/Next card and no NaN', async ({ page }) => {
  await page.goto(LIVE)
  await expect(page.locator('.day-head h1')).toHaveText(/Nov 1/)
  const card = page.locator('.nextup')
  await expect(card).toBeVisible()
  await expect(page.locator('.day-clock')).toContainText('8:05 PM')
  await expect(card.locator('.eyebrow').first()).toHaveText(/^(Now|Next)/)
  await expect(page.locator('.tl-now')).toHaveCount(1)
  expect(await page.locator('body').innerText()).not.toContain('NaN')
})

test('an item sheet opens and closes with Escape', async ({ page }) => {
  await page.goto(LIVE)
  await page.locator('.tl-card').first().click()
  const sheet = page.getByRole('dialog')
  await expect(sheet).toBeVisible()
  await expect(sheet.getByRole('link', { name: 'Google Maps' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
})

test('Explore search filters the list', async ({ page }) => {
  // Explore opens on the city you're in, so pin it: CI also runs while the real clock is in Seoul.
  await page.goto('/#/explore?city=tokyo')
  const search = page.getByRole('searchbox', { name: 'Search' })
  await search.fill('shibuya sky')
  await expect(page.locator('.card', { hasText: 'SHIBUYA SKY' })).toBeVisible()
  await search.fill('zzqqxx no such place')
  await expect(page.getByText('Nothing matches')).toBeVisible()
})

test('Explore lists dated events as an agenda, and Near me edits the stay', async ({ page }) => {
  await page.goto(LIVE + '#/explore?mode=events')
  await expect(page.getByRole('region', { name: 'Running now' })).toBeVisible()
  const when = await page.locator('.ag-when .num').allInnerTexts()
  expect(when.some((t) => / [AP]M$/.test(t)) && !when.some((t) => /^\d\d?:\d\d$/.test(t))).toBe(true)
  await page.goto(LIVE + '#/nearby?base=edit')
  await expect(page.getByRole('button', { name: 'Save stay' })).toBeVisible()
})

test('the Been page shows this trip, and no earlier one until its photo history is added', async ({ page }) => {
  await page.goto('/#/been')
  await expect(page.getByRole('heading', { level: 1, name: "Where you've been" })).toBeVisible()
  await expect(page.getByRole('heading', { level: 2, name: /This trip/ })).toBeVisible()
  await expect(page.locator('#y-before')).toBeHidden() // visited.json is an empty list in the template
})

test('the map container gets a canvas', async ({ page }) => {
  await page.goto(LIVE + '#/map')
  await expect(page.locator('.main-map canvas.maplibregl-canvas')).toBeAttached({ timeout: 20000 })
})

test('a Seoul item links to Naver and Kakao maps and saves an .ics', async ({ page }) => {
  await page.goto('/#/explore')
  await page.getByRole('group', { name: 'City' }).getByRole('button', { name: /Seoul/ }).click()
  await page.getByRole('searchbox', { name: 'Search' }).fill('lantern walk')
  await page.locator('.card', { hasText: 'lantern walk' }).click()
  const sheet = page.getByRole('dialog')
  await expect(sheet.getByRole('link', { name: 'Naver Map' })).toHaveAttribute('href', /^https:\/\/map\.naver\.com\/p\/directions\/-\/126\.\d+,37\.\d+,/)
  await expect(sheet.getByRole('link', { name: 'KakaoMap' })).toHaveAttribute('href', /^https:\/\/map\.kakao\.com\/link\/to\/.+,37\.\d+,126\.\d+$/)
  const [download] = await Promise.all([page.waitForEvent('download'), sheet.getByRole('button', { name: 'Add to calendar' }).click()])
  expect(download.suggestedFilename()).toBe('seoul-example-lantern-walk.ics')
  const ics = readFileSync((await download.path())!, 'utf8')
  expect(ics).toMatch(/^BEGIN:VCALENDAR\r\n/)
  expect(ics).toContain('DTSTART;VALUE=DATE:20271114')
})

test('Days exports every flight to a calendar file', async ({ page }) => {
  await page.goto('/#/days')
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: /Add flights/ }).click()])
  const ics = readFileSync((await download.path())!, 'utf8')
  expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(4)
  expect(ics).toContain('SUMMARY:XX202 HNL to NRT')
})

test('Kit switches the display theme, and the assistant explains how to turn it on', async ({ page }) => {
  await page.goto('/#/kit?section=display')
  const theme = page.getByRole('group', { name: 'Theme' })
  await theme.getByRole('button', { name: /Light/ }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await theme.getByRole('button', { name: /Dark/ }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await theme.getByRole('button', { name: /Auto/ }).click()
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', /./)

  await page.goto('/#/ask') // the e2e server has no API key
  await expect(page.getByRole('heading', { name: 'Turn on the assistant' })).toBeVisible()
  await expect(page.getByText('node server/users.mjs assistant-key')).toBeVisible()
})

test('on a laptop the tabs become a left rail and a live day gets two panes', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 860 })
  await page.goto(LIVE)
  const rail = await page.getByRole('navigation', { name: 'Sections' }).boundingBox()
  expect(rail!.x).toBe(0)
  expect(rail!.height).toBeGreaterThan(700) // down the whole left side, not a bar along the bottom
  await expect(page.locator('.day-wide .day-side')).toBeVisible()
})
