import { expect, type Page } from '@playwright/test'
import { USERS } from './seed.mjs'

export async function signIn(page: Page, who: keyof typeof USERS = 'owner') {
  await page.goto('/login')
  await page.getByLabel('Username').fill(who)
  await page.getByLabel('Password').fill(USERS[who])
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page).toHaveURL((u) => u.pathname === '/')
  await page.locator('main.main').waitFor() // the app is up before the test moves on
}
