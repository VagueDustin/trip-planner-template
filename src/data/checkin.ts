import PLAN from '@trip/plan.json'
import { clockAt } from '../lib/time'
import { AIRPORT_TZ, type Flight } from './trip'

/**
 * Online check-in for each booked flight (plan.json `checkIn`, by Flight.id): how long before
 * take-off it opens, where to do it, and a link. The timeline shows a row when it opens, the flight
 * cards say where, and the server sends a push then (server/server.mjs).
 */
export interface CheckIn { hours: number; where: string; url: string }

export const CHECK_IN: Record<string, CheckIn> = PLAN.checkIn ?? {}

/** When online check-in opens (ms since epoch), or null when we know nothing about this flight's. */
export const checkInOpens = (f: Flight) => (CHECK_IN[f.id] ? Date.parse(f.depart) - CHECK_IN[f.id].hours * 3600e3 : null)

/** "Check-in opens Thu, Oct 28, 11:30 AM" in the departure airport's time, "Check-in is open" once it is; null once the flight has left. */
export function checkInWhen(f: Flight, now = Date.now()) {
  const at = checkInOpens(f)
  if (at === null || now >= Date.parse(f.depart)) return null
  if (now >= at) return 'Check-in is open'
  const tz = AIRPORT_TZ[f.from]
  const day = new Date(at).toLocaleDateString('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric' })
  return `Check-in opens ${day}, ${clockAt(at, tz)}`
}
