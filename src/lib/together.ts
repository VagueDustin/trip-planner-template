// Whose plan is on screen, planned once for the app (app.tsx).
// A friend's plan is the group plan on the days they spend with the group, and their own elsewhere.
import type { Trip } from '../data/trip'
import type { Item } from '../data/types'
import type { Bases } from './base'
import { changesOn, layer } from './edits'
import { distanceM } from './geo'
import { dayStays, planTrip, type DayPlan, type Overrides, type Prefs } from './plan'
import type { Wx } from './weather'

/** One side of a plan: the trip, the ideas (with that side's custom plans) and the forecast for its days. */
export interface Side { trip: Trip; items: Item[]; weather: Map<string, Wx> }

/**
 * The group plan, or (with `own`) a friend's plan on top of it. A day the friend shares with the
 * group (same date and city) is the group's day as it is, with the friend's own flights, when they
 * changed nothing there (changesOn, as their lens bar counts it, and no pin of theirs taking one of
 * its ideas to another day), are free for the whole of it and sleep where the group does. Their
 * other days (ones they changed, land late or leave early on, sleep elsewhere, and days the group
 * isn't there, like Jordan's in Tokyo after the group leaves) are planned on their own trip, around the group's
 * days so nothing the group does with them comes round again. The group plan never sees the friend's
 * own ideas, so it is the same plan the group lens shows. A friend who entered no stay in a city
 * stays where the group does.
 */
export function planFor(prefs: Prefs, bases: Bases, group: Side & { ov: Overrides }, own?: Side & { mine?: Overrides | null }): Map<string, DayPlan> {
  const planned = planTrip(group.items, prefs, group.weather, group.ov, bases, group.trip.stays, { days: group.trip.days, flights: group.trip.flights })
  if (!own) return planned
  const mine = own.mine ?? {}
  const given = new Map<string, DayPlan>()
  const cities = new Set(own.trip.stays.map((s) => s.city))
  const stays = [...own.trip.stays, ...group.trip.stays.filter((s) => !cities.has(s.city) && !s.ownOnly)]
  // Within 300 m: the same hotel from another map link.
  const same = (a?: { lat: number; lon: number }, b?: { lat: number; lon: number }) => (!a || !b ? a === b : distanceM(a.lat, a.lon, b.lat, b.lon) <= 300)
  for (const day of own.trip.days) {
    const g = planned.get(day.date)
    // A stop skipped once its time had come only comes off the group's day (planTrip), so it doesn't make the day their own.
    if (!g || g.day.city !== day.city || changesOn({ ...mine, passed: undefined }, day.date, group.ov)) continue
    if (g.entries.some((e) => e.item && mine.pin?.[e.item.id] && mine.pin[e.item.id].date !== day.date)) continue
    // Free for the whole of the group's day (HH:MM, zero-padded, so strings compare), or planned on their own.
    if (day.free[0] > g.day.free[0] || day.free[1] < g.day.free[1]) continue
    // Waking or sleeping somewhere else: the day starts or ends at their own stay, so it's planned on its own.
    const ours = dayStays(stays, bases, day, own.trip.flights), theirs = dayStays(group.trip.stays, bases, g.day, group.trip.flights)
    if (!same(ours.wake, theirs.wake) || !same(ours.sleep, theirs.sleep)) continue
    given.set(day.date, g)
  }
  return planTrip(own.items, prefs, own.weather, layer(group.ov, mine), bases, stays, { days: own.trip.days, flights: own.trip.flights, given })
}
