// Which trip the app is built around: the folder holding trip.json, plan.json, tastes.json, research/ and
// the optional kit/, rail/, gmaps.json, visited.json and points.json (docs/trip-config.md).
// TRIP_DIR wins; tests always use the example they are written against; otherwise your own trip in
// trip/ when it exists, and the example until then.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const EXAMPLE = 'examples/asia'
const root = (p) => fileURLToPath(new URL(p, import.meta.url))
export const TRIP_DIR = root(process.env.TRIP_DIR || (process.env.VITEST ? EXAMPLE : existsSync(root('trip/trip.json')) ? 'trip' : EXAMPLE))
if (!existsSync(join(TRIP_DIR, 'trip.json'))) throw new Error(`No trip.json in ${TRIP_DIR}: set TRIP_DIR to a trip folder (see AGENTS.md).`)
/** A JSON file of the trip, parsed. */
export const readTrip = (name) => JSON.parse(readFileSync(join(TRIP_DIR, name), 'utf8'))
