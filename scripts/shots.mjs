#!/usr/bin/env node
// Design review screenshots: each route at phone and laptop size, in dark and light, from a private
// dev server (no login, owner mode). Read the PNGs afterwards to check the layout.
//   node scripts/shots.mjs [--full] [--out=dir] [--only=phone|laptop] [route ...]
//   node scripts/shots.mjs "/?now=2027-11-01T20:05" "/?now=2027-11-01T20:05#/explore"
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from '@playwright/test'
import { createServer } from 'vite'

const args = process.argv.slice(2)
const flag = (name) => args.find((a) => a.startsWith(`--${name}`))?.split('=')[1] ?? (args.includes(`--${name}`) ? true : undefined)
const out = flag('out') || 'node_modules/.cache/shots'
const only = flag('only')
const routes = args.filter((a) => !a.startsWith('--'))
const ROUTES = routes.length ? routes : [
  '/?now=2027-10-24T10:00', // before the trip
  '/?now=2027-11-01T20:05', // a live Tokyo evening
  '/?now=2027-11-01T20:05#/explore',
  '/?now=2027-11-01T20:05#/ask',
  '/?now=2027-11-01T20:05#/kit',
]
const SIZES = { phone: { width: 390, height: 844 }, laptop: { width: 1366, height: 860 } }

mkdirSync(out, { recursive: true })
const server = await createServer({ server: { port: 0, strictPort: false }, logLevel: 'error' })
await server.listen()
const base = server.resolvedUrls.local[0].replace(/\/$/, '')
const browser = await chromium.launch()
const slug = (r) => r.replace(/^\//, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'home'
try {
  for (const [size, viewport] of Object.entries(SIZES)) {
    if (only && only !== size) continue
    for (const colorScheme of ['dark', 'light']) {
      const ctx = await browser.newContext({ viewport, colorScheme, serviceWorkers: 'block', deviceScaleFactor: 1 })
      const page = await ctx.newPage()
      page.on('pageerror', (e) => console.error(`[${size} ${colorScheme}] page error:`, e.message))
      for (const r of ROUTES) {
        await page.goto(base + r)
        await page.waitForLoadState('networkidle').catch(() => {})
        await page.waitForTimeout(600)
        const file = join(out, `${slug(r)}-${size}-${colorScheme}.png`)
        await page.screenshot({ path: file, fullPage: !!flag('full') })
        console.log(file)
      }
      await ctx.close()
    }
  }
} finally {
  await browser.close()
  await server.close()
}
