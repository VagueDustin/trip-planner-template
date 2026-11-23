#!/usr/bin/env node
// Check a trip folder end to end: the research data, the trip-wide rules and a full build.
//   npm run check-trip                      your trip in trip/ (the example when there is none)
//   npm run check-trip -- examples/starter  another trip folder
// Exits 1 at the first step that fails, with that step's output above.
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'

const dir = process.argv[2] ?? (existsSync('trip/trip.json') ? 'trip' : 'examples/asia')
if (!existsSync(`${dir}/trip.json`)) { console.error(`No trip.json in ${dir}`); process.exit(1) }
const env = { ...process.env, TRIP_DIR: dir }
const steps = [
  ['research data', 'node scripts/validate-data.mjs'],
  ['trip rules', 'npx vitest run src/trip.smoke.test.ts'],
  ['build', 'npx vite build'],
]
for (const [name, cmd] of steps) {
  console.log(`\n== ${name}: ${cmd}`)
  // One command line through the shell, so npx resolves on Windows too.
  if (spawnSync(cmd, { stdio: 'inherit', env, shell: true }).status !== 0) { console.error(`\n${dir}: "${name}" failed`); process.exit(1) }
}
console.log(`\n${dir}: all checks passed`)
