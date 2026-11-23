import { HOTEL_STOPS } from '../data/hotel'
import { LOUNGES } from '../data/lounges'
import { LEFT_OUT, PACE, PICKS } from '../data/picks'
import { AIRPORT_CITY, AIRPORT_TZ, BY_CAR, CITIES, CITY, COUNTRY, DAYS, displayName, FLIGHTS, isPlaceholder, LAST_TRAIN_HOME, stayLastNight, stayOn, stayTonight, type Flight, type Stay, type TripDay } from '../data/trip'
import type { City, Item } from '../data/types'
import type { Base, Bases } from './base'
import { trainFare, type Fare } from './fares'
import { TASTES, WEIGHTS } from './tags'
import { distanceM } from './geo'
import { assumedHours, availableOn, hoursOn, timesOn, type Range } from './hours'
import { addDays, clockAt, fmt12, localParts, sunTimes, toMin, weekday } from './time'
import { isStale, weatherBoost, type Wx } from './weather'

export type Slot = 'sunrise' | 'breakfast' | 'morning' | 'lunch' | 'afternoon' | 'snack' | 'sunset' | 'dinner' | 'evening' | 'night'
export type Pace = 'chill' | 'normal' | 'packed'

export const SLOT_LABEL: Record<Slot, string> = { sunrise: 'Sunrise', breakfast: 'Breakfast', morning: 'Morning', lunch: 'Lunch', afternoon: 'Afternoon',
  snack: 'Snack', sunset: 'Golden hour', dinner: 'Dinner', evening: 'Evening', night: 'Night' }

export interface Entry {
  key: string
  kind: 'item' | 'flight' | 'sun' | 'note'
  start: number // minutes after local midnight, can pass 1440
  end: number
  label: string
  item?: Item
  slot?: Slot
  fixed?: boolean // has a real scheduled time (event or flight)
  pinned?: boolean // you put it here with "Plan for..."
  by?: string // a friend who added this pin to the group plan (their username)
  why: string[] // short reasons shown under the card
  clock?: { start: string; end: string } // times to show instead, in another zone (the Seattle lounge on a Honolulu day)
  url?: string // a note that links out (where to check in)
  leg?: Leg // how you get here from the stop before (the first stop: from where you woke up; the Back row: home)
}

/** One hop between stops: a rough door-to-door time, how, and for a train the IC fare (lib/fares.ts). */
export interface Leg { min: number; mode: 'walk' | 'train' | 'car' | 'taxi'; km?: number; fare?: Fare }

export interface DayPlan {
  day: TripDay
  entries: Entry[]
  more: Item[] // everything else doable that day, best first
  sun: { sunrise: number; sunset: number }
}

export interface Prefs {
  starred: Set<string>
  done: Set<string>
}

/** Your edits to the plan (kept on this device by overrides.ts). They win; the rest is planned around them. */
export interface Overrides {
  swap?: Record<string, number> // "date|slot" -> times you tapped Swap
  skip?: Record<string, string[]> // date -> ids you skipped that day
  // date -> ids you skipped once their time had come: the day is planned as it was, then they come
  // off, so nothing is put into time that has already gone and the stops around them stay put
  passed?: Record<string, string[]>
  pin?: Record<string, { date: string; slot: Slot; by?: string }> // id -> the day and slot you chose; `by` a friend who added it to the group plan
  pace?: Record<string, Pace> // date -> pace, normal when unset
}

/** A day's pace: yours from the app, else the one set for that day in data/picks.ts, else normal. */
export const paceOn = (ov: Overrides, date: string): Pace => ov.pace?.[date] ?? PACE[date] ?? 'normal'

export { WEIGHTS }

// Lunch and dinner go to restaurants (ideas whose first tag is food). Eating the same kind of food
// (ramen, sushi) as at another meal that day, and again the day before, each cost a little, so
// favourites come round every other day or so instead of at every meal.
const isFood = (it: Item) => it.tags[0] === 'food'
const isMeal = (slot?: Slot) => slot === 'lunch' || slot === 'dinner'
const SAME_FOOD = 3
// Breakfast and the afternoon snack take only places tagged for them, and those go nowhere else.
const FOOD_SLOTS = new Set<Slot>(['breakfast', 'lunch', 'snack', 'dinner'])
// Chill keeps these; the snack is one of the picks it may drop.
const MEALS = new Set<Slot>(['breakfast', 'lunch', 'dinner'])

/** Can this idea fill this slot at all: restaurants only meals (or night, for late ones), breakfast and snack places only theirs. */
export function fitsSlot(it: Item, slot: Slot) {
  if (!isFood(it)) return !FOOD_SLOTS.has(slot)
  if (it.tags.includes('breakfast')) return slot === 'breakfast'
  if (it.tags.includes('snack')) return slot === 'snack'
  return isMeal(slot) || (slot === 'night' && it.best_time === 'night')
}

// A theme (maid cafes, karaoke) is one kind of night: planned on at most two days of the trip,
// the second only when it clearly beats the alternatives, and never twice in one day.
const THEME_DAYS = 2
const THEME_AGAIN = 5

// Golden hour lasts about an hour after sunrise and before sunset.
const GOLDEN_MIN = 60

// Short hops: each km from the previous pick costs a little so nearby ideas win close calls.
// Capped at 10 km (3 points, less than a star or a one-off event) so one far pick can't swamp a day.
const HOP_PER_KM = 0.3
const HOP_CAP_KM = 10
const SAME_AREA_BONUS = 1
const CHILL_PICKS = 3

// Tokyo's last trains leave around 00:00-00:30 depending on line and station
// (jrpass.com/blog/what-time-do-trains-stop-in-tokyo); Seoul Metro runs to about 01:00 on weekdays
// but only to midnight at weekends (Korea JoongAng Daily, 2022). 23:40 leaves time to reach a platform.
const LAST_TRAIN_AT = 23 * 60 + 40
const TAXI_AFTER = 50 // minutes after the last trains
const FIRST_TRAINS_AT = 29 * 60 // 5 AM: Tokyo's first trains run from about 4:50, Seoul Metro's from about 5:30
const LAST_TRAIN_CITIES: City[] = CITIES.filter((c) => CITY[c].lastTrains)
// Only worth a row when getting to the first stop takes a while (a day in Seoul from Pyeongtaek).
export const TAXI_HOME = 'Taxi home'
const EVENING_DAY_TRIP = 15 * 60
// The stay is the point and day trips cost a lunch: the planner picks one only when the three days
// before had none and none is pinned in the three days after (pins and dated events still go in, and count).
const DAY_TRIP_GAP = 3

const FITS: Record<Slot, (string | null | undefined)[]> = {
  sunrise: ['sunrise'],
  breakfast: ['morning', 'sunrise', 'any', null, undefined],
  morning: ['morning', 'sunrise', 'any', null, undefined],
  lunch: ['morning', 'afternoon', 'any', null, undefined],
  afternoon: ['afternoon', 'morning', 'any', null, undefined],
  snack: ['afternoon', 'morning', 'any', 'evening', 'sunset', null, undefined],
  sunset: ['sunset'],
  dinner: ['evening', 'night', 'afternoon', 'any', null, undefined],
  evening: ['evening'],
  night: ['night', 'evening'],
}

export const isDayTrip = (it: Item) => it.tags.includes('day-trip') || (it.duration_min ?? 0) >= 300

// A favourite (tastes.json): anything about it is worth a star.
const FAVOURITE = TASTES.favourite ? new RegExp(TASTES.favourite.pattern, 'i') : null
export const isFavourite = (it: Item) => !!FAVOURITE && FAVOURITE.test(`${it.title} ${it.title_local ?? ''}`)

export function baseScore(it: Item, prefs: Prefs): number {
  const tagScore = it.tags.reduce((s, t) => s + (WEIGHTS[t] ?? 0.5), 0)
  return Math.min(tagScore, 7) + (it.confidence === 'verified' ? 1 : it.confidence === 'unverified' ? -1.5 : 0) +
    (prefs.starred.has(it.id) ? 4 : 0) + (isFavourite(it) ? 4 : 0)
}

// Sunrise starts half an hour early for the blue hour; it only exists on days you're free by then.
// Slots are filled in this order, so dinner takes 18:30 and the evening pick follows it; the snack
// goes in last, into whatever gap the afternoon and golden hour leave.
const slotTimes = ({ sunrise, sunset }: Sun): Record<Slot, number> => ({ sunrise: sunrise - 30, breakfast: 510, morning: 570, lunch: 720, afternoon: 780,
  snack: 900, sunset: sunset - GOLDEN_MIN, dinner: 1110, evening: 1110, night: 1260 })
const SNACK_WINDOW = 150 // the snack can start up to 2.5 h after 15:00, and ends an hour before dinner

type Sun = { sunrise: number; sunset: number }

function slotStarts(day: TripDay, sun: Sun): [Slot, number][] {
  const [from, to] = day.free.map(toMin)
  const raw = Object.entries(slotTimes(sun)) as [Slot, number][]
  // A slot you arrive more than 90 minutes into is gone (no "morning" pick at 13:00), and
  // golden hour is gone if you only get free within 30 minutes of sunset.
  return raw.filter(([, m]) => from <= m + 90)
    .map(([s, m]) => [s, Math.max(m, from)] as [Slot, number])
    .filter(([s, m]) => m + 60 <= to && (s !== 'sunset' || m <= sun.sunset - 30) && (s !== 'sunrise' || m <= sun.sunrise))
}

/** The slots you can still plan into on a trip day (none before landing or after leaving). */
export function slotsOn(date: string): Slot[] {
  const day = DAYS.find((d) => d.date === date)
  if (!day) return []
  const c = CITY[day.city]
  return slotStarts(day, sunTimes(date, c.lat, c.lon, c.offsetMin)).map(([s]) => s)
}

/**
 * When you can be there on a date, earliest first: a dated item's listed times, else that weekday's
 * hours (two windows for split lunch and dinner hours), else the same guess as Near me
 * (lib/opennow.ts). Empty when it's shut that day.
 */
export function windowsOn(it: Item, date: string): Range[] {
  const t = timesOn(it, date)
  if (t?.start != null) return [{ open: t.start, close: t.end ?? t.start + 240 }]
  const h = hoursOn(it.hours, weekday(date))
  if (h === 'closed') return []
  if (h?.ranges.length) return h.ranges.map((r) => (r.open === 0 && r.close >= 1440 ? { open: 0, close: Infinity } : r))
  return [assumedHours(it, date)]
}

/** The window open at minute `at` of the date, else the next one (the first, without `at`). Null when none is left. */
export const windowOn = (it: Item, date: string, at = -Infinity) => windowsOn(it, date).find((w) => w.close > at) ?? null

/** A visit is worth it with an hour inside (or the whole visit, when it is shorter). */
const minVisit = (it: Item) => Math.min(it.duration_min ?? 90, 60)

/** The window a useful visit starting at `start` fits in, if any. Up to 30 minutes early counts: you wait at the door. */
const openAt = (it: Item, date: string, start: number) =>
  windowsOn(it, date).find((w) => start >= w.open - 30 && start + minVisit(it) <= w.close)

/** Shown on a pin that can't happen when you put it (closed, or about to close). */
export const CLOSED_THEN = 'Closed at this time'

/**
 * A pin without a fixed time: from the slot's start, or opening time when that's later (for split
 * hours, the first window with a useful visit left), until closing time at the latest. When no
 * useful visit fits (or it runs past `to`), it stays at the slot's start and is flagged instead.
 * Your own plans have no hours, so they stay as they are.
 */
function pinnedVisit(it: Item, date: string, slotStart: number, to: number) {
  const len = it.duration_min ?? 90
  const windows = it.custom ? [{ open: 0, close: Infinity }] : availableOn(it, date) ? windowsOn(it, date) : []
  for (const w of windows) {
    const start = Math.max(slotStart, w.open), end = Math.min(start + len, w.close)
    if (end - start >= minVisit(it) && end <= to) return { start, end, shut: false }
  }
  return { start: slotStart, end: slotStart + len, shut: true }
}

/**
 * Where the planner would put `it` pinned in `slot` on a planned day (what Swap does), by the pin
 * loop's own rule, or null when it couldn't go there: no such slot that day, shut then, past the
 * day's end, or on top of something that stays put (a locked stop, a lounge, another pin).
 * `except` is the stop it replaces, which goes.
 */
export function pinPlace(plan: DayPlan, it: Item, slot: Slot, except?: string): { start: number; end: number } | null {
  const { day, sun } = plan
  const [from, to] = day.free.map(toMin)
  const kept = plan.entries.filter((e) => e.kind === 'item' && e.key !== except &&
    (e.pinned || !!e.item!.stay || !!e.item!.flight || !!e.item!.ride || CHOSEN.has(e.key)))
  const t = timesOn(it, day.date), len = it.duration_min ?? 90
  let v: { start: number; end: number; shut?: boolean } | undefined
  if (t?.start != null && fixedEnd(it, t.start, t.end) - t.start <= 240) v = { start: t.start, end: fixedEnd(it, t.start, t.end) }
  else {
    let at = new Map(slotStarts(day, sun)).get(slot)
    if (at === undefined) return null
    for (let moved = true; moved;) {
      moved = false
      for (const e of kept) if (e.start < at + len && e.end > at) { at = e.end + 15; moved = true }
    }
    v = pinnedVisit(it, day.date, at, to)
  }
  if (v.shut || v.start < from - 30 || v.start >= to || kept.some((e) => e.start < v!.end && e.end > v!.start)) return null
  return { start: v.start, end: v.end }
}

/**
 * A multi-day run or a recurring meetup only needs one visit, and a restaurant one meal (there are
 * plenty of others); their other dates stay in "Also happening today".
 */
const onceOnly = (it: Item) => isFood(it) || ((it.kind === 'event' || !!it.only_dates) && (it.dates.length > 1 || it.dates.some((d) => !!d.end_date)))

/** An event without an end time lasts as long as the idea says. */
const fixedEnd = (it: Item, start: number, end: number | null) => end ?? start + (it.duration_min ?? 120)

/** Outdoor ideas need daylight: hikes must finish by sunset, nature spots start before dusk. */
function daylightOk(it: Item, start: number, sunset: number) {
  if (it.best_time === 'evening' || it.best_time === 'night' || it.best_time === 'sunset') return true
  if (it.tags.includes('hiking') || it.tags.includes('day-trip')) return start + (it.duration_min ?? 120) <= sunset + 30
  if (it.tags.includes('nature')) return start <= sunset - 45
  return true
}

/** Dated bonus: a one-off or short run is a reason to go today; a whole-month run is not. */
function datedBonus(it: Item, date: string) {
  const e = it.dates.find((d) => d.date === date || (d.end_date && d.date <= date && date <= d.end_date))
  if (!e) return 0
  const days = e.end_date ? (Date.parse(e.end_date) - Date.parse(e.date)) / 86400000 + 1 : 1
  return days <= 3 ? 6 : 2
}

/** Anywhere with a position: an idea, or where you're staying. */
type Spot = Pick<Item, 'lat' | 'lon' | 'area'>
const spotOf = (b?: Pick<Base, 'lat' | 'lon'>): Spot | undefined => b && { lat: b.lat, lon: b.lon, area: null }

const hasCoords = (it: Spot) => it.lat !== null && it.lon !== null
/** Where you are when a stop is over: a train ride (data/rides.ts) ends at its arrival station. */
export const endOf = (it: Item): Item => (it.ride ? { ...it, lat: it.ride.lat, lon: it.ride.lon } : it)
const km = (a: Spot, b: Spot) => distanceM(a.lat!, a.lon!, b.lat!, b.lon!) / 1000
// "Shinjuku (Kabukicho)" and "Shinjuku" are the same area.
const areaKey = (it: Spot) => it.area?.split(/[\s(,/]/)[0].toLowerCase() || null
const sameArea = (a: Spot, b: Spot) => areaKey(a) !== null && areaKey(a) === areaKey(b)

// The first pick also pays for a long way from where you stay: a Seoul day from Pyeongtaek is 2 to 3 hours
// of travel, so it takes an event or a strong idea to beat something near home.
const HOME_PER_MIN = 0.04
const FAR_PER_MIN = 0.08
// Two fixed-time events further apart than this don't share a day; the better one stays.
const FAR_HOP_MIN = 60
const MAX_AWAY_M = 400_000 // past any day trip (Nikko, Izu, Busan from Seoul is about 330 km)
const RIDE_FROM_KM = 150 // past this from where you wake up, a stop isn't reached from there (Tokyo to Atami is about 90 km, to Kyoto 365)
const CHECK_IN = 15 * 60 // hotels on the trip let you in from 15:00
const LANDED_MAX_MIN = 45
const CHOSEN = new Set(PICKS.map((p) => p.id)) // on their own day only (data/picks.ts)

/** Score for going from `prev` to `it`; ideas without coordinates get no distance penalty. */
function hop(it: Spot, prev: Spot | undefined) {
  if (!prev) return 0
  const bonus = sameArea(it, prev) ? SAME_AREA_BONUS : 0
  // Past the cap, a long ride (Asan to Seoul, about 2.5 h) still costs by the minute.
  return hasCoords(it) && hasCoords(prev) ? bonus - HOP_PER_KM * Math.min(km(it, prev), HOP_CAP_KM) - FAR_PER_MIN * Math.max(0, travelMin(prev, it) - 45) : bonus
}

/** The longest hop you walk rather than ride or drive, in straight-line km. */
export const WALK_KM = 1.2

/**
 * Rough door-to-door minutes between two ideas: walking when close, otherwise trains (about
 * 15 minutes to get going plus 1.5 min per km, roughly 40 km/h), or where you drive (BY_CAR: the
 * rental on Oahu) about 6 minutes to get going and park plus 1.2 min per km in a straight line.
 * Unknown coordinates: a short hop.
 */
export function travelMin(a: Spot | undefined, b: Spot | undefined) {
  if (!a || !b || !hasCoords(a) || !hasCoords(b)) return 15
  const d = km(a, b)
  if (d <= WALK_KM) return Math.round((d * 1000) / 75)
  return driving(a) || driving(b) ? Math.round(6 + d * 1.2) : Math.round(15 + d * 1.5)
}
const driving = (s: Spot) => 'city' in s && BY_CAR.includes(s.city as City)

type Trip = (a: Item | undefined, b: Item | undefined) => number

/**
 * A hop of `min` minutes from a to b: a walk when close, the car where you drive, a taxi once the
 * trains have stopped (`taxi`), else a train with its rough IC fare.
 */
function legOf(a: Pick<Item, 'lat' | 'lon'>, b: Pick<Item, 'lat' | 'lon'>, min: number, city: City, taxi = false): Leg {
  const car = BY_CAR.includes(city)
  if (a.lat === null || a.lon === null || b.lat === null || b.lon === null) return { min, mode: car ? 'car' : taxi ? 'taxi' : 'train' }
  const d = distanceM(a.lat, a.lon, b.lat, b.lon) / 1000
  if (d <= WALK_KM) return { min, mode: 'walk', km: d }
  if (car || taxi) return { min, mode: car ? 'car' : 'taxi', km: d }
  const fare = trainFare(city, d)
  return { min, mode: 'train', km: d, ...(fare ? { fare } : {}) }
}

/**
 * The day's train fares added up, per currency, and the minutes spent getting from stop to stop;
 * `partial` when a train leg couldn't be priced (a stop without a position, a ride past the fare table).
 */
export function dayTravel(entries: Entry[]): { fare: Fare | null; min: number; partial: boolean } {
  const legs = entries.flatMap((e) => (e.leg ? [e.leg] : []))
  // A Shinkansen on a locked day (data/rides.ts) is a stop with its own fare, and counts too.
  const fares = [...legs.map((l) => l.fare), ...entries.map((e) => e.item?.ride?.fare)].filter((f): f is Fare => !!f)
  // A day is in one country, so one currency; a mix (never planned) shows nothing rather than a wrong sum.
  const cur = fares[0]?.cur
  const fare = cur && fares.every((f) => f.cur === cur) ? { cur, amount: fares.reduce((s, f) => s + f.amount, 0) } : null
  return { fare, min: legs.reduce((s, l) => s + l.min, 0), partial: legs.some((l) => l.mode === 'train' && !l.fare) }
}

/** Earliest start at or after `start` that leaves time to get here from the pick before, or (the first pick) not before `firstAt`. */
function earliestStart(entries: Entry[], it: Item, start: number, firstAt = 0, trip: Trip = travelMin) {
  // From the stop just before: a train ride (data/rides.ts) ends far from the stops before it.
  let prev: Entry | undefined
  for (const e of entries) if (e.kind === 'item' && e.item !== it && e.end <= start + 60 && (!prev || e.end > prev.end)) prev = e
  return prev ? Math.max(start, prev.end + trip(prev.item, it)) : Math.max(start, firstAt)
}

/** Is there time to get to `it` from what's before it, and from it to what comes after? */
function reachable(entries: Entry[], it: Item, start: number, end: number, trip: Trip = travelMin) {
  const { before, next } = neighbours(entries, it, start, end)
  return (!before || before.end + trip(before.item, it) <= start) && (!next || end + trip(it, next.item) <= next.start)
}

/** The stops just before `start` and just after `end`. The planner runs this for every idea in every slot, so one pass, no sorting. */
function neighbours(entries: Entry[], it: Item, start: number, end: number) {
  let before: Entry | undefined, next: Entry | undefined
  for (const e of entries) {
    if (e.kind !== 'item' || e.item === it) continue
    if (e.end <= start && (!before || e.end > before.end)) before = e
    if (e.start >= end && (!next || e.start < next.start)) next = e
  }
  return { before, next }
}

/** The pick you'd be coming from at `start`. */
const prevPick = (entries: Entry[], start: number) =>
  entries.filter((e) => e.kind === 'item' && e.start < start).sort((a, b) => b.start - a.start)[0]?.item

/** The pick you'd be going on to after `start`. */
const nextPick = (entries: Entry[], start: number) =>
  entries.filter((e) => e.kind === 'item' && e.start > start).sort((a, b) => a.start - b.start)[0]?.item

// A rough guess, so to the nearest 5 minutes.
const fmtTravel = (raw: number, min = Math.round(raw / 5) * 5) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`)

/**
 * The last-trains row: the city's own last trains, or, when you stay out of town (Sam's place in
 * Pyeongtaek) and the day goes far from it, the earlier last train home. None on a day near that stay.
 */
function lastTrainFor(city: City, stay: Spot | undefined, entries: Entry[]): { at: number; label: string } | null {
  if (!LAST_TRAIN_CITIES.includes(city)) return null
  const home = trainHome(city, stay)
  if (!home) return { at: LAST_TRAIN_AT, label: 'Last trains soon' }
  const far = entries.some((e) => e.kind === 'item' && hasCoords(e.item!) && km(e.item!, stay!) > home.km)
  return far ? { at: home.at, label: `Last trains to ${home.to} soon` } : null
}

/** The last train back to a stay out of town, or null when the stay is in the city (or unknown). */
function trainHome(city: City, stay?: Spot) {
  const home = LAST_TRAIN_HOME[city], c = CITY[city]
  if (!home || !stay || !hasCoords(stay) || km(stay, { lat: c.lat, lon: c.lon, area: null }) <= home.km) return null
  return { ...home, at: toMin(home.at) }
}

/**
 * Where a day starts and ends: the stay you woke up in and the one you sleep in. On a move day
 * (the Ginza apartment to the Kyoto apartment) you set off from the old one and finish at the new one; on the day you fly
 * out you end where your bags are; checking out to travel on (Jordan and Riley to Mt. Fuji), the day
 * has nowhere to end. A city with nothing booked uses its saved base.
 */
export function dayStays(stays: Stay[], bases: Bases, day: TripDay, flights: Flight[]) {
  const booked = stayOn(stays, day.date, day.city), stay = booked ?? bases[day.city]
  const flyingOut = flights.some((f) => AIRPORT_CITY[f.from] && COUNTRY[AIRPORT_CITY[f.from]] === COUNTRY[day.city] && localParts(new Date(f.depart), day.city).date === day.date)
  return { booked, stay, wake: stayLastNight(stays, day.date, day.city) ?? stay,
    sleep: stayTonight(stays, day.date, day.city) ?? (booked && !flyingOut ? undefined : stay) }
}

/** Departures and arrivals on this day, each in its own airport's local time; a placeholder's made-up times aren't shown. */
function flightEntries(day: TripDay, flights: Flight[]): Entry[] {
  const out: Entry[] = []
  for (const f of flights.filter((x) => !isPlaceholder(x))) {
    const depCity = AIRPORT_CITY[f.from], arrCity = AIRPORT_CITY[f.to]
    const dep = depCity && localParts(new Date(f.depart), depCity)
    const arr = arrCity && localParts(new Date(f.arrive), arrCity)
    if (dep && dep.date === day.date) out.push({ key: f.id + '-dep', kind: 'flight', start: dep.minutes, end: dep.minutes + 30, fixed: true,
      label: `${f.code} departs ${f.from} → ${f.to}`, why: [] })
    if (arr && arr.date === day.date) out.push({ key: f.id + '-arr', kind: 'flight', start: arr.minutes, end: arr.minutes + 30, fixed: true,
      label: `${f.code} lands at ${f.to}`, why: [] })
  }
  return out
}

/**
 * The free lounge before each of this day's departures (data/lounges.ts), from arriving to leaving
 * for the gate, unless you skipped it. A lounge at a home airport (Seattle) shows its own clock on the first day's page.
 */
function loungeEntries(day: TripDay, flights: Flight[], skipped: string[] = []): Entry[] {
  return LOUNGES.flatMap((l) => {
    const f = flights.find((x) => x.id === l.flight)
    if (skipped.includes(l.item.id)) return []
    // The flight's own day: its departure date at that airport (the day's city for Seattle).
    if (!f || localParts(new Date(l.arrive), AIRPORT_CITY[f.from] ?? day.city).date !== day.date) return []
    const [start, end] = [l.arrive, l.leave].map((t) => localParts(new Date(t), day.city).minutes)
    const away = !AIRPORT_CITY[f.from] && AIRPORT_TZ[f.from]
    return [{ key: 'lounge-' + l.flight, kind: 'item' as const, start, end, item: l.item, fixed: true, label: l.item.title,
      why: [`Before ${f.code}`], ...(away ? { clock: { start: `${clockAt(l.arrive, away)} ${f.from}`, end: clockAt(l.leave, away) } } : {}) }]
  })
}

// At the same minute the light comes first: golden hour, then the photo spot planned for it.
const byTime = (a: Entry, b: Entry) => a.start - b.start || +(b.kind === 'sun') - +(a.kind === 'sun')
const foodKinds = (entries: Entry[]) => new Set(entries.flatMap((e) => (e.item && isFood(e.item) && e.item.tags[1] ? [e.item.tags[1]] : [])))

/**
 * Whose trip to plan (the one on screen when left out) and days already planned for it: `given`,
 * the group plan's on days a friend shares with it (lib/together.ts). Those stay as they are, with
 * this trip's own flights, and the other days are planned around them, never with their ideas.
 */
export interface PlanOn { days?: TripDay[]; flights?: Flight[]; given?: Map<string, DayPlan> }

/** Build a plan for every trip day, spreading the best ideas so days don't repeat. */
export function planTrip(items: Item[], prefs: Prefs, weather: Map<string, Wx> = new Map(), ov: Overrides = {}, bases: Bases = {}, stays: Stay[] = [],
  { days = DAYS, flights = FLIGHTS, given = new Map() }: PlanOn = {}): Map<string, DayPlan> {
  const used = new Map<string, number>() // id -> days already planned
  const plans = new Map<string, DayPlan>()
  const pins = ov.pin ?? {}
  const byId = new Map(items.map((it) => [it.id, it]))
  // The days each theme and each day trip is on, your pins and the given days first, and the kinds
  // of food eaten the day before.
  const themed = new Map<string, Set<string>>()
  const markTheme = (theme: string, date: string) => themed.set(theme, (themed.get(theme) ?? new Set()).add(date))
  const tripDays: string[] = []
  for (const [id, p] of Object.entries(pins)) {
    const it = byId.get(id)
    if (!it || CHOSEN.has(id) || !days.some((d) => d.date === p.date && d.city === it.city) || ov.skip?.[p.date]?.includes(id)) continue
    if (it.theme) markTheme(it.theme, p.date)
    if (isDayTrip(it)) tripDays.push(p.date)
  }
  const taken = new Set<string>() // ideas on the given days
  for (const [date, p] of given) for (const e of p.entries) {
    if (!e.item || ov.passed?.[date]?.includes(e.item.id)) continue // skipped there once begun: later days may plan it
    taken.add(e.item.id)
    if (e.item.theme) markTheme(e.item.theme, date)
    if (isDayTrip(e.item)) tripDays.push(date)
  }
  let ateBefore = new Set<string>()

  for (const day of days) {
    const kept = given.get(day.date)
    if (kept) {
      // The day as the group has it; stops skipped once their time had come just come off, as on any other day.
      const passed = new Set(ov.passed?.[day.date])
      plans.set(day.date, { ...kept, day, entries: [...flightEntries(day, flights), ...loungeEntries(day, flights, [...ov.skip?.[day.date] ?? [], ...passed]),
        ...kept.entries.filter((e) => e.kind !== 'flight' && !e.key.startsWith('lounge-') && !(e.kind === 'item' && passed.has(e.key)))].sort(byTime) })
      ateBefore = foodKinds(kept.entries)
      continue
    }
    const c = CITY[day.city]
    const sun = sunTimes(day.date, c.lat, c.lon, c.offsetMin)
    const [from, to] = day.free.map(toMin)
    const skipped = new Set(ov.skip?.[day.date])
    const passed = new Set(ov.passed?.[day.date])
    const pace = paceOn(ov, day.date)
    // Where you sleep. Free windows start once you're there (landing days too), and on the day you
    // fly out you go back there for your bags before the airport. A hotel only lets you in from
    // check-in, so when you fly in on that day and are free before then, you set off from the
    // airport (with a rental car on Oahu): the first stop isn't timed or weighed from the hotel.
    const { booked, stay, wake: startStay, sleep: endStay } = dayStays(stays, bases, day, flights)
    const landed = flights.some((f) => !isPlaceholder(f) && AIRPORT_CITY[f.to] && COUNTRY[AIRPORT_CITY[f.to]] === COUNTRY[day.city] && localParts(new Date(f.arrive), day.city).date === day.date)
    const arriving = booked?.check_in === day.date && from < CHECK_IN && landed
    const home = spotOf(stay)
    const wake = spotOf(startStay), sleep = spotOf(endStay)
    // Pinned ideas only go on the day you chose them for, and the given days' ideas only there.
    // 'tokyo' is all of Japan: an idea far from where you stay only comes up on a night spent near it.
    const far = (it: Item) => hasCoords(it) && distanceM(it.lat!, it.lon!, home?.lat ?? c.lat, home?.lon ?? c.lon) > MAX_AWAY_M
    const pool = items.filter((it) => it.city === day.city && !it.advice && !it.flight && !it.stay && !CHOSEN.has(it.id) && !LEFT_OUT.has(it.id) && !prefs.done.has(it.id) && availableOn(it, day.date) &&
      !pins[it.id] && !skipped.has(it.id) && !taken.has(it.id) && !far(it))
    const forecast = weather.get(day.date)
    const wx = forecast && !isStale(forecast) ? forecast : undefined
    // Days its theme is on besides today.
    const themeDays = (it: Item) => [...(themed.get(it.theme!) ?? [])].filter((d) => d !== day.date).length
    // Each earlier day an idea was planned costs more than any bonus, so repeats only happen
    // when nothing else fits.
    const score = (it: Item) => baseScore(it, prefs) + datedBonus(it, day.date) - 8 * (used.get(it.id) ?? 0) +
      weatherBoost(it.tags, wx) - (it.theme && themeDays(it) ? THEME_AGAIN : 0)
    const swapped = (slot?: Slot) => (slot && ov.swap?.[`${day.date}|${slot}`]) || 0
    const recentTrip = tripDays.some((d) => d !== day.date && d >= addDays(day.date, -DAY_TRIP_GAP) && d <= addDays(day.date, DAY_TRIP_GAP))

    const entries: Entry[] = [...flightEntries(day, flights)]
    // Minutes from there; an idea without a position counts as the city centre.
    const place = (it: Spot): Spot => (hasCoords(it) ? it : { lat: c.lat, lon: c.lon, area: it.area })
    const farFromWake = (it: Item) => !!wake && hasCoords(wake) && km(wake, place(it)) > RIDE_FROM_KM
    // The day you move to another city (the Ginza apartment to the Kyoto apartment): stops at the far end aren't timed from where you woke up.
    // A long outing that comes back to the same bed (Busan from Pyeongtaek) still is.
    const moving = !!wake && !!sleep && hasCoords(wake) && hasCoords(sleep) && km(wake, sleep) > RIDE_FROM_KM
    const alreadyMoved = (it: Item) => moving && farFromWake(it)
    const homeMin = (it: Item) => (wake && !arriving && !alreadyMoved(it) ? travelMin(wake, place(it)) : 0)
    // The evening you fly in, stay near where you sleep (no trip back to Seoul from Pyeongtaek after landing).
    const nearEnough = (it: Item) => !landed || homeMin(it) <= LANDED_MAX_MIN
    const backMin = (it: Item) => (sleep ? travelMin(place(endOf(it)), sleep) : 0)
    // Between two picks, one without a position is still a short hop away, not the same spot.
    const trip: Trip = (a, b) => Math.max(travelMin(a && place(endOf(a)), b && place(b)), a && b && hasCoords(a) && hasCoords(b) ? 0 : 15)
    // Staying out of town, a far idea has to be over in time for the last train home.
    const train = trainHome(day.city, sleep)
    const missesTrain = (it: Item, at: number) => !!train && at > train.at && km(sleep!, place(it)) > train.km
    const picked = new Set<string>()
    const tagCount = new Map<string, number>()
    const ate = new Set<string>() // kinds of food today: a restaurant's second tag ("ramen")
    const sameFood = (it: Item) => {
      const kind = isFood(it) ? it.tags[1] : undefined
      return kind ? SAME_FOOD * (+ate.has(kind) + +ateBefore.has(kind)) : 0
    }
    const themeOk = (it: Item) => !it.theme || (themeDays(it) < THEME_DAYS && !entries.some((e) => e.item?.theme === it.theme))
    const take = (it: Item, start: number, slot?: Slot, fixed = false, endAt?: number, pinned = false) => {
      picked.add(it.id); used.set(it.id, (used.get(it.id) ?? 0) + 1)
      const primary = it.tags[0] ?? ''
      tagCount.set(primary, (tagCount.get(primary) ?? 0) + 1)
      if (isFood(it) && it.tags[1]) ate.add(it.tags[1])
      entries.push({ key: it.id, kind: 'item', item: it, start, end: endAt ?? start + (it.duration_min ?? 90), label: it.title, slot, fixed, pinned, why: [] })
    }

    // 0. What's included at your hotel (data/hotel.ts) while you stay there and the ideas already
    //    chosen for the day (data/picks.ts) go in at their times; then your pins: a short dated event
    //    at its real time, anything else in the slot you chose, inside its opening hours.
    const ours = new Set<string>() // kept like pins, whatever the pace
    for (const { item: it, meal } of HOTEL_STOPS) {
      const t = timesOn(it, day.date)
      if (!byId.has(it.id) || t?.start == null || skipped.has(it.id) || booked?.name !== it.stay) continue
      take(it, t.start, meal, true, fixedEnd(it, t.start, t.end))
      entries[entries.length - 1].why.push('At your hotel')
      ours.add(it.id)
    }
    for (const p of PICKS) {
      const it = byId.get(p.id)
      if (p.date !== day.date || !it || it.city !== day.city || skipped.has(it.id)) continue
      if (it.ride && farFromWake(it)) continue // a train from another city is only for whoever wakes up there (Jordan and Riley come from Mt. Fuji)
      take(it, toMin(p.start), p.meal, true, toMin(p.end))
      if (p.note) entries[entries.length - 1].why.push(p.note)
      ours.add(it.id)
    }
    let dayTrip = false
    const open = new Map(slotStarts(day, sun))
    for (const [id, p] of Object.entries(pins)) {
      const it = byId.get(id)
      // Someone's own plan can skip a group pin; a pin in another city (the group in Korea while
      // you're still in Tokyo) isn't yours that day.
      // A locked stop (data/picks.ts) stays on its own day, whatever a pin says.
      if (p.date !== day.date || !it || skipped.has(id) || it.city !== day.city || CHOSEN.has(id)) continue
      let slotStart = open.get(p.slot)
      const t = timesOn(it, day.date), len = it.duration_min ?? 90
      // Start after anything already there (a locked stop, another pin), as the slots do: a swapped-in
      // snack goes after the cosplay fest, not into it.
      for (let moved = slotStart !== undefined; moved;) {
        moved = false
        for (const e of entries) if (e.kind === 'item' && e.start < slotStart! + len && e.end > slotStart!) { slotStart = e.end + 15; moved = true }
      }
      const fixed = t?.start != null && fixedEnd(it, t.start, t.end) - t.start <= 240
      const v = fixed ? { start: t!.start!, end: fixedEnd(it, t!.start!, t!.end), shut: false }
        : slotStart === undefined ? undefined : pinnedVisit(it, day.date, slotStart, to)
      // A pin must start inside the day's free window (not after you leave for the airport); a plan of
      // yours that runs late (a show until 00:30) keeps its real end.
      if (!v || v.start < from - 30 || v.start >= to) continue
      if (isDayTrip(it)) dayTrip = true
      take(it, v.start, fixed ? undefined : p.slot, fixed, v.end, true)
      const e = entries[entries.length - 1]
      if (v.shut) e.why.push(CLOSED_THEN)
      if (p.by) e.by = p.by
    }

    // 1. Short events (up to 4 h) with a real start time go in at that time. All-day runs
    //    (festivals, exhibitions open 10-20) and windows much longer than the visit (a night garden
    //    open 17:30-21:00 for a 90-minute walk) compete for a slot in step 2 instead, so dinner still fits.
    const byScore = [...pool].sort((a, b) => score(b) - score(a))
    for (const it of byScore) {
      const t = timesOn(it, day.date)
      if (it.kind !== 'event' || t?.start == null || t.start < from - 30 || t.start >= to) continue
      const start = t.start, end = fixedEnd(it, start, t.end)
      // A booked entry time (Trial of Fears at 19:00) is a time to be there, not a window.
      const flexible = it.booking !== 'required' && end - start > (it.duration_min ?? end - start) + 60
      if (end - start > 240 || flexible || (isDayTrip(it) && dayTrip)) continue
      // A day trip that only starts in the evening (Nikko light-up, out-of-town fireworks) would take
      // the whole day without planning the trip there; it stays in Also happening for you to pin.
      if ((isDayTrip(it) && start >= EVENING_DAY_TRIP) || !nearEnough(it)) continue
      if ((used.has(it.id) && onceOnly(it)) || !themeOk(it)) continue
      if (entries.some((e) => e.kind === 'item' && e.start < end && e.end > start)) continue
      if (!reachable(entries, it, start, end, trip)) continue // e.g. Hakone until 14:50, then Shibuya at 16:00
      // The day's first stop has to be reachable from where you stay (Seoul at 19:00 is too soon from Pyeongtaek at 18:00).
      if (!entries.some((e) => e.kind === 'item' && e.end <= start) && from + homeMin(it) > start + 30) continue
      if (missesTrain(it, end)) continue
      // Not a long way from the stops either side of it (no Seoul to Suwon and back for two events).
      const { before, next } = neighbours(entries, it, start, end)
      if ((before && trip(before.item, it) > FAR_HOP_MIN) || (next && trip(it, next.item) > FAR_HOP_MIN)) continue
      if (isDayTrip(it)) dayTrip = true
      take(it, start, undefined, true, end)
    }

    // 2. Fill the open slots with the best fitting ideas, preferring short hops.
    const slotsToday = new Set(slotStarts(day, sun).map(([s]) => s))
    for (const [slot, nominal] of slotStarts(day, sun).sort(([a], [b]) => +(a === 'snack') - +(b === 'snack'))) {
      if (entries.some((e) => (e.pinned || ours.has(e.key)) && e.slot === slot)) continue
      const meal = isMeal(slot), food = FOOD_SLOTS.has(slot), snack = slot === 'snack'
      // If something already runs into this slot, start after it, as long as that's within 2 h. A meal
      // is short: dinner at 18:30 still fits before a 19:30 event.
      let start = nominal
      // Entries aren't in time order yet, so keep moving until nothing overlaps.
      for (let moved = true; moved;) {
        moved = false
        for (const e of entries) if (e.kind === 'item' && e.start < start + (food ? 30 : 90) && e.end > start) { start = e.end + 15; moved = true }
      }
      // A meal can also come earlier, to end in time for the next stop with a set time (dinner at 17:45
      // before a 19:00 event), but not before 11:00 or 17:00.
      const floor = Math.max(from, slot === 'lunch' ? 11 * 60 : 17 * 60)
      const block = meal ? entries.filter((e) => e.kind === 'item' && (e.fixed || e.pinned) && e.start > floor && e.end > nominal)
        .sort((a, b) => a.start - b.start)[0] : undefined
      const late = start > nominal + (snack ? SNACK_WINDOW : 120) || start + 60 > to
      if (late && !block) continue
      if ((slot === 'sunset' && start > sun.sunset - 20) || (slot === 'sunrise' && start > sun.sunrise)) continue // the light is gone
      if (dayTrip && !['breakfast', 'dinner', 'evening', 'night'].includes(slot)) continue
      // The snack fills last, so the first gap may be too tight to get on to the next stop: it also
      // tries just after each stop that ends in its window (after golden hour, say).
      // A long visit ends in time for the meal after it: mornings by 11:45, afternoons and golden hour by
      // 17:15 (early enough for dinner before an evening event). Hikes and day trips take the time they take.
      const mealBy = (it: Item) => (isDayTrip(it) || it.tags.includes('hiking') ? Infinity
        : slot === 'morning' && slotsToday.has('lunch') ? 11 * 60 + 45
        : (slot === 'afternoon' || slot === 'sunset') && slotsToday.has('dinner') ? Math.max(17 * 60 + 15, sun.sunset) : Infinity)
      const gaps = snack ? entries.filter((e) => e.kind === 'item' && e.end + 15 > start && e.end + 15 <= nominal + SNACK_WINDOW).map((e) => e.end + 15).sort((a, b) => a - b) : []
      // Where a visit could go: from the slot's start, then for a meal the latest start that still
      // reaches the stop after it. Start late enough to get there and not before it opens (or its
      // listed start); leave at closing time (or for that stop).
      const visits = (it: Item) => {
        const by = block ? block.start - trip(it, block.item) : Infinity
        const early = Math.max(floor, by - (it.duration_min ?? 90))
        const tries: [number, number][] = []
        if (!late) tries.push([start, mealBy(it)], ...gaps.map((g): [number, number] => [g, Infinity]))
        if (early < Math.min(start, nominal + 120)) tries.push([early, by])
        return tries.flatMap(([s, until]) => {
          const w = openAt(it, day.date, s)
          if (!w) return []
          const at = Math.max(earliestStart(entries, it, s, from + homeMin(it), trip), w.open)
          return [{ it, s, at, end: Math.min(at + (it.duration_min ?? 90), w.close, until) }]
        })
      }
      const open = pool
        .filter((it) => !picked.has(it.id) && !(used.has(it.id) && onceOnly(it)) && themeOk(it))
        // Meals are only restaurants, and restaurants only meals, or the night slot for late ones.
        .filter((it) => fitsSlot(it, slot) && nearEnough(it))
        .filter((it) => !isDayTrip(it) || (!dayTrip && !recentTrip && (slot === 'morning' || slot === 'sunrise') && to - start >= 480))
        .filter((it) => daylightOk(it, start, sun.sunset) && visits(it).length > 0)
      // An event open for a few hours (a night garden 17:30-21:00) fits whichever slot lands in its window.
      const short = (it: Item) => { const t = timesOn(it, day.date); return t?.start != null && t.end != null && t.end - t.start <= 240 }
      let fits = open.filter((it) => FITS[slot].includes(it.best_time) || (it.kind === 'event' && short(it)))
      // Packed fills every slot, with any open idea when none suits the hour.
      if (!fits.length && pace === 'packed') fits = open
      // Not more than an hour into the slot, with a useful visit still inside.
      const ok = ({ it, s, at, end }: ReturnType<typeof visits>[number]) => at <= s + 60 && at + 60 <= to && end - at >= minVisit(it) &&
        reachable(entries, it, at, end, trip) && end + backMin(it) <= to && !missesTrain(it, end) &&
        // the snack ends an hour before dinner, or it's no snack
        (!snack || !entries.some((e) => e.slot === 'dinner' && e.start >= end && e.start - end < 60)) &&
        // never run into another stop (an event you'd have to leave for, or golden hour after the snack)
        !entries.some((e) => e.kind === 'item' && e.start < end && e.end > at)
      const ranked = fits.flatMap((it) => visits(it).find(ok) ?? [])
        .map((c) => {
          const last = prevPick(entries, c.s), prev = last ? endOf(last) : arriving ? undefined : wake
          // A meal also wants to be near the stop after it, when one is already on the timeline (an event, a pin).
          const after = food ? nextPick(entries, c.s) : undefined
          return { ...c, score: score(c.it) - 1.5 * (tagCount.get(c.it.tags[0] ?? '') ?? 0) - sameFood(c.it) + hop(place(c.it), prev && place(prev)) +
            (after ? hop(place(c.it), place(after)) : 0) - (last ? 0 : HOME_PER_MIN * Math.max(0, homeMin(c.it) - 30)) }
        })
        .sort((a, b) => b.score - a.score)
      // Each Swap tap moves one further down the list, wrapping back to the best.
      const best = ranked.length ? ranked[swapped(slot) % ranked.length] : undefined
      if (!best) continue
      if (isDayTrip(best.it)) dayTrip = true
      take(best.it, best.at, slot, false, best.end)
    }

    // Chill keeps the few best picks besides meals (the snack is a pick); ones you pinned or swapped always stay.
    if (pace === 'chill') {
      const mine = (e: Entry) => e.pinned || ours.has(e.key) || swapped(e.slot) > 0
      const picks = entries.filter((e) => e.kind === 'item' && !(e.slot && MEALS.has(e.slot)))
      const drop = picks.filter((e) => !mine(e)).sort((a, b) => score(b.item!) - score(a.item!))
        .slice(Math.max(0, CHILL_PICKS - picks.filter(mine).length))
      for (const e of drop) {
        entries.splice(entries.indexOf(e), 1); picked.delete(e.key)
        const n = used.get(e.key)! - 1
        if (n) used.set(e.key, n); else used.delete(e.key)
      }
    }

    // Skipped once their time had come: planned above like the rest, so every other stop is where it
    // was, and only now taken off. Nothing moves into their time; later days may plan them again.
    for (const e of entries.filter((x) => x.kind === 'item' && passed.has(x.key))) {
      entries.splice(entries.indexOf(e), 1)
      const n = (used.get(e.key) ?? 1) - 1
      if (n) used.set(e.key, n); else used.delete(e.key)
    }

    for (const e of entries) if (e.item?.theme) markTheme(e.item.theme, day.date)
    ateBefore = ate

    entries.push({ key: 'sunrise', kind: 'sun', start: sun.sunrise, end: sun.sunrise, label: 'Sunrise', why: [] },
      { key: 'golden-am', kind: 'sun', start: sun.sunrise, end: sun.sunrise + GOLDEN_MIN, label: `Golden hour until ${fmt12(sun.sunrise + GOLDEN_MIN)}`, why: [] },
      { key: 'golden-pm', kind: 'sun', start: sun.sunset - GOLDEN_MIN, end: sun.sunset, label: `Golden hour until ${fmt12(sun.sunset)}`, why: [] },
      { key: 'sunset', kind: 'sun', start: sun.sunset, end: sun.sunset, label: 'Sunset', why: [] })
    const lastTrain = lastTrainFor(day.city, sleep, entries)
    // Once the trains have stopped (about 00:30 in Tokyo) and until they start again, the way on is a taxi.
    const taxiAt = (at: number) => !!lastTrain && at > lastTrain.at + TAXI_AFTER && at < FIRST_TRAINS_AT
    // Not when you're out all night (a club until the first trains).
    if (lastTrain && to > lastTrain.at && !entries.some((e) => e.kind === 'item' && e.start < lastTrain.at && e.end >= 28 * 60))
      entries.push({ key: 'last-train', kind: 'note', start: lastTrain.at, end: lastTrain.at, label: lastTrain.label, why: [] })
    const first = entries.filter((e) => e.kind === 'item').sort((a, b) => a.start - b.start)[0]
    const about = (min: number) => (min >= 5 ? ` (about ${fmtTravel(min)})` : '')
    // Not on a landing morning before check-in: you set off from the airport then.
    if (first && startStay && !arriving && !alreadyMoved(first.item!) && !(first.item!.stay && first.item!.stay === startStay.name)) { // not when the day begins at the hotel (breakfast)
      const toFirst = homeMin(first.item!)
      entries.push({ key: 'home-leave', kind: 'note', start: first.start - toFirst, end: first.start, label: `Leave ${startStay.label}${about(toFirst)}`, why: [],
        leg: legOf(startStay, first.item!, toFirst, day.city) })
    }
    const lastStop = entries.filter((e) => e.kind === 'item').sort((a, b) => b.end - a.end)[0]
    if (lastStop && endStay && !(lastStop.item!.stay && lastStop.item!.stay === endStay.name)) { // not when it ends there (dinner at the hotel)
      const back = backMin(lastStop.item!), moved = !startStay || endStay.lat !== startStay.lat || endStay.lon !== startStay.lon
      entries.push({ key: 'home-back', kind: 'note', start: lastStop.end, end: lastStop.end + back,
        label: `${moved ? `To ${endStay.name ?? endStay.label}` : `Back to ${endStay.label}`}${about(back)}`, why: [], leg: legOf(endOf(lastStop.item!), endStay, back, day.city, taxiAt(lastStop.end)) })
    }
    entries.sort(byTime)

    // Reasons read off the finished timeline, so "from previous" means the card above.
    let prev: Item | undefined, prevEnd = 0
    for (const e of entries) {
      if (e.kind !== 'item') continue
      const it = e.item!
      if (e.pinned) e.why.unshift(e.by ? `Added by ${displayName(e.by)}` : 'Pinned by you')
      if (!it.stay && !it.ride && datedBonus(it, day.date)) e.why.push('Event today')
      if (prefs.starred.has(it.id)) e.why.push('Starred')
      if (isFavourite(it)) e.why.push(TASTES.favourite!.label)
      if (weatherBoost(it.tags, wx) > 0) e.why.push(wx!.pop >= 60 ? 'Indoors, rain due' : 'Clear skies')
      // How you get here from the card above (its distance shows on that line, not in the reasons).
      if (prev) e.leg = legOf(endOf(prev), it, trip(prev, it), day.city, taxiAt(prevEnd))
      if (prev && !(hasCoords(it) && hasCoords(prev)) && sameArea(it, prev)) e.why.push('Same area')
      if (taxiAt(e.end)) e.why.push(TAXI_HOME)
      prev = it; prevEnd = e.end
    }

    if (entries.some((e) => e.kind === 'item' && isDayTrip(e.item!))) tripDays.push(day.date)
    // Added last, outside the free hours, so the picks and their reasons ignore them.
    entries.push(...loungeEntries(day, flights, [...skipped, ...passed]))
    entries.sort(byTime)
    const more = pool.filter((it) => !picked.has(it.id) && !passed.has(it.id))
      .sort((a, b) => datedBonus(b, day.date) - datedBonus(a, day.date) || score(b) - score(a))
    plans.set(day.date, { day, entries, more, sun })
  }
  return plans
}
