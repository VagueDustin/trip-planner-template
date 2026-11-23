import RAW from '@trip/trip.json'
import type { City } from './types'

// Everything about the trip itself (who, where, when) is in trip.json, described in
// docs/trip-config.md. This module gives it types and the helpers the rest of the app reads.

/** A rough train fare table: distance bands tried in order, or a base fare plus distance steps. */
export type FareConf =
  | { cur: string; bands: [number, number][][] }
  | { cur: string; base: number; baseKm: number; maxKm?: number; steps: { to?: number; every: number; add: number }[] }

export interface CityConf {
  name: string
  offsetMin: number // from UTC; pick places without daylight saving during the trip, or the nearest fixed offset
  lat: number
  lon: number
  tz?: string // IANA name, for the assistant's web searches
  currency?: string // ISO code, when it isn't home's
  callingCode?: string // for tap-to-call numbers in the Kit
  country: string // stays and flights count across a country: on an Osaka day you still sleep at the Kyoto hotel
  lang?: string // the language of local names and addresses, for the `lang` attribute and "show a taxi driver"
  langName?: string
  byCar?: boolean // you drive here (a rental); everywhere else it's trains and walking
  lastTrains?: boolean // show the last-trains row on late days
  rail?: string // its rail network file, rail/<rail>.json (scripts/build-rail.mjs)
  maps?: 'naver' // where Google Maps has no walking directions (Korea), link to Naver Map and KakaoMap too
  /** Staying out of town: the last train back, shown on days that go more than `km` from the stay. */
  lastTrainHome?: { at: string; to: string; km: number }
  fare?: FareConf
}

interface AirportConf { name: string; tz: string; city?: City; inMin?: number; outMin?: number }

export interface Flight {
  id: string
  code: string
  airline: string
  from: string
  to: string
  depart: string // ISO with offset
  arrive: string
  confirmation?: string // owner only, filled in from the server (lib/sync.ts)
  note?: string
}

/**
 * Each trip day with the city you're in and the window you're free to explore (local HH:MM,
 * may run past 24:00). Free windows leave time for airports and getting into town.
 */
export interface TripDay {
  date: string
  city: City
  free: [string, string]
  note?: string
}

/** A dated stay (hotel, apartment): the planner measures that day's trips from it. */
export interface Stay {
  id?: string // a booked stay's key for its confirmation code in server/private.json
  city: City
  lat: number
  lon: number
  label: string // short, for "Leave <label>": "Hotel", "Apartment"
  name?: string
  name_local?: string
  address_local?: string // in the local language, to show a taxi driver
  phone?: string
  check_in: string // YYYY-MM-DD
  check_out: string
  ownOnly?: boolean // friends with no stay entered don't follow the group here (a hotel only some of the group share)
  confirmation?: string // filled in from the server (lib/sync.ts) for the people it's shared with
}

/** A stay kept out of the app's code (server/private.json): the server sends it only to the people whose trips it's on. */
export interface PrivateStay extends Stay { trips: string[] }
/** What the server shares from server/private.json with whoever is signed in (all of it for the owner). */
export interface Private { confirmations?: Record<string, string>; stays?: PrivateStay[] }

/** A rental car, picked up and dropped off at the same airport. */
export interface Car {
  id: string // its key for the confirmation code in server/private.json
  city: City
  airport: string // where you pick it up and drop it off, for its time zone and name
  company: string
  car: string
  pickup: string // ISO with offset
  dropoff: string
  place: string
  address: string
  phone?: string
  note?: string
  confirmation?: string // filled in from the server for the owner
}

/** One person's trip: flights and, when known, stays. Days come from the flights unless written out. */
export interface Trip {
  flights: Flight[]
  days: TripDay[]
  stays: Stay[]
  cars?: Car[]
  /** What's still unknown, shown as a nudge ("Add your flights"); absent once the trip is complete. */
  tbd?: string
}

/** What a person enters in the app (Kit > Your trip), saved on the server as trips[name]. */
export interface TripInput { flights?: Flight[]; stays?: Stay[] }

type Base = { lat: number; lon: number; label: string; name?: string; name_local?: string; address_local?: string; phone?: string }
/** A day, or a run of full days in one city. */
type DayConf = TripDay | { from: string; to: string; city: City }
interface TravelerConf {
  name: string
  flights: Flight[]
  days?: string // a daySets name; without it the days come from the flights
  follows?: string // the daySets name whose cities they follow once they enter flights of their own
  stays?: (string | (Partial<Stay> & { id: string }))[] // ids in `stays`, or an id with fields changed (an earlier check-out)
  cars?: Car[]
  end?: string // the last day when no flight home is known (someone who lives there)
  tbd?: string
}
interface Conf {
  name: string
  title: string
  tagline: string
  description: string
  owner: string
  home: string // "at home in <home>"
  homeTz: string
  history?: { label: string }
  fallbackRates?: { date: string } & Record<string, number | string>
  homeCurrency: string
  countries: Record<string, string>
  cities: Record<City, CityConf>
  airports: Record<string, AirportConf>
  defaultBases?: Record<City, Base>
  stays?: Record<string, Omit<Stay, 'id'>>
  daySets?: Record<string, DayConf[]>
  groupDays?: string
  travelers: Record<string, TravelerConf>
}

export const CONF = RAW as unknown as Conf

const pluck = <T, V>(o: Record<string, T>, f: (v: T) => V | undefined) =>
  Object.fromEntries(Object.entries(o).flatMap(([k, v]) => { const x = f(v); return x === undefined ? [] : [[k, x]] })) as Record<string, V>

/** The app's name, and the time zone and currency of home (for "at home it's ..." and price conversions). */
export const TRIP_NAME = CONF.name, TRIP_TITLE = CONF.title, TRIP_TAGLINE = CONF.tagline
export const HOME_TZ = CONF.homeTz, HOME_NAME = CONF.home
/** What an earlier trip's photo history is called on badges ("Been 2022"); empty when there is none. */
export const HISTORY_LABEL = CONF.history?.label ?? ''
/** "Hawaii, Japan or Korea". */
export const countryList = () => placeList([...new Set(Object.values(COUNTRY))].map((c) => CONF.countries[c] ?? c))

export const CITY: Record<City, CityConf> = CONF.cities
export const CITIES = Object.keys(CITY) as City[]
/** The language of a city's local names and addresses (a stay's, for a taxi), for the `lang` attribute. */
export const CITY_LANG: Partial<Record<City, string>> = pluck(CITY, (c) => c.lang)
/** The local language of a city, for a stay's name and address fields. */
export const localLang = (c: City) => (CITY[c]?.lang ? { lang: CITY[c].lang!, name: CITY[c].langName ?? CITY[c].lang! } : undefined)
/** The country each city is in. */
export const COUNTRY: Record<City, string> = pluck(CITY, (c) => c.country)

/** Airports on the trip and the city they serve; home airports map to nothing. */
export const AIRPORT_CITY: Record<string, City> = pluck(CONF.airports, (a) => a.city)
export const AIRPORT_TZ: Record<string, string> = pluck(CONF.airports, (a) => a.tz)
export const AIRPORT_NAME: Record<string, string> = pluck(CONF.airports, (a) => a.name)
/** Minutes from landing until you're free in town, and before take-off to set off for the airport. */
export const AIRPORT_IN_MIN: Record<string, number> = pluck(CONF.airports, (a) => a.inMin)
export const TO_AIRPORT_MIN: Record<string, number> = pluck(CONF.airports, (a) => a.outMin)

/**
 * Where a stay can be: one choice per country, named for the country when it has several cities
 * ("Japan" stays are saved under its first city, wherever they are) and for the city when it has one.
 */
export const PLACES: { city: City; label: string }[] = [...new Set(Object.values(COUNTRY))].map((c) => {
  const cities = CITIES.filter((k) => COUNTRY[k] === c)
  return { city: cities[0], label: cities.length > 1 ? CONF.countries[c] ?? c : CITY[cities[0]].name }
})
/** "Honolulu, Japan or Korea". */
export const placeList = (names = PLACES.map((p) => p.label)) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}` : names[0] ?? '')

const range = (from: string, to: string, city: City): TripDay[] => {
  const out: TripDay[] = []
  for (let d = new Date(from + 'T00:00:00Z'); d <= new Date(to + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1))
    out.push({ date: d.toISOString().slice(0, 10), city, free: ['08:00', '26:00'] })
  return out
}
const DAY_SETS: Record<string, TripDay[]> = Object.fromEntries(Object.entries(CONF.daySets ?? {})
  .map(([k, rows]) => [k, rows.flatMap((d) => ('from' in d ? range(d.from, d.to, d.city) : [d]))]))

/** The owner's username: their trip is the group plan everyone else's is based on. */
export const GROUP = CONF.owner

/** A stand-in flight (code TBD): it sets which days the trip has, but its times are made up, so no timeline row, banner or airport reminder shows it. */
export const isPlaceholder = (f: Flight) => f.code === 'TBD'

interface Known { name: string; flights: Flight[]; days?: TripDay[]; stays?: Stay[]; cars?: Car[]; end?: string; tbd?: string
  /** Whose days they follow once they enter flights. */
  follows?: TripDay[] }

const stayOf = (s: string | (Partial<Stay> & { id: string })): Stay =>
  (typeof s === 'string' ? { id: s, ...CONF.stays![s] } : { ...CONF.stays![s.id], ...s })

/** Who is on the trip, by username. Anyone else signed in sees the group's trip. */
export const TRAVELERS: Record<string, Known> = Object.fromEntries(Object.entries(CONF.travelers).map(([user, t]) => [user, {
  name: t.name, flights: t.flights, stays: (t.stays ?? []).map(stayOf),
  ...(t.days ? { days: DAY_SETS[t.days] } : {}), ...(t.follows ? { follows: DAY_SETS[t.follows] } : {}),
  ...(t.cars ? { cars: t.cars } : {}), ...(t.end ? { end: t.end } : {}), ...(t.tbd ? { tbd: t.tbd } : {}),
}]))

let PRIVATE_STAYS: PrivateStay[] = []
/** Bumped whenever the server's share changes, so trips built before it (lib/lens.ts) are built again. */
export let privateRev = 0
/** Take in what the server shares with whoever is signed in (lib/sync.ts): codes for the stays above, and stays of their own. */
export function setPrivate(p?: Private) {
  PRIVATE_STAYS = (p?.stays ?? []).filter((s) => Array.isArray(s.trips))
  for (const s of Object.values(TRAVELERS).flatMap((t) => [...t.stays ?? [], ...t.cars ?? []])) if (s.id) s.confirmation = p?.confirmations?.[s.id]
  privateRev++
}

export const displayName = (name: string) => TRAVELERS[name]?.name ?? (name ? name[0].toUpperCase() + name.slice(1) : '')

const pad = (n: number) => String(n).padStart(2, '0')
/** Local date and minutes after midnight at a trip airport (its city's fixed offset). */
function at(iso: string, airport: string): { date: string; min: number } {
  const t = new Date(Date.parse(iso) + CITY[AIRPORT_CITY[airport]].offsetMin * 60000)
  return { date: t.toISOString().slice(0, 10), min: t.getUTCHours() * 60 + t.getUTCMinutes() }
}
const hhmm = (min: number) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`
const addDay = (date: string, n: number) => new Date(Date.parse(date + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10)
const ceil30 = (min: number) => Math.ceil(min / 30) * 30
const floor30 = (min: number) => Math.floor(min / 30) * 30
const MAX_DAYS = 120
const monthStart = (date: string, add: number) => { const d = new Date(date.slice(0, 7) + '-01T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + add); return d }
const monthName = (d: Date) => d.toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', year: 'numeric' })
/** Flights people enter must fall in the months around the group's trip (checkTrip): from the month before it to four months after. */
const tripWindow = (): [Date, Date] => {
  const days = TRAVELERS[GROUP].days ?? deriveDays(TRAVELERS[GROUP].flights, TRAVELERS[GROUP].end)
  const first = days[0]?.date ?? new Date().toISOString().slice(0, 10)
  return [monthStart(first, -1), monthStart(days.at(-1)?.date ?? first, 5)]
}

/**
 * Trip days from a person's flights: from landing in a trip city to the flight home
 * (or `end` when there is none, for someone who lives there). A day you land starts after the
 * ride into town; a day you fly out ends when you leave for the airport; a day you fly between two
 * trip cities belongs to where you have more of it free (leaving at 17:00, the day stays where it started).
 */
export function deriveDays(flights: Flight[], end?: string): TripDay[] {
  const legs = [...flights].sort((a, b) => Date.parse(a.depart) - Date.parse(b.depart))
  const inbound = legs.filter((f) => AIRPORT_CITY[f.to])
  if (!inbound.length) return []
  const first = at(inbound[0].arrive, inbound[0].to).date
  const home = legs.findLast((f) => AIRPORT_CITY[f.from] && !AIRPORT_CITY[f.to])
  const last = home && Date.parse(home.depart) > Date.parse(inbound[0].arrive) ? at(home.depart, home.from).date : end ?? at(inbound.at(-1)!.arrive, inbound.at(-1)!.to).date
  const days: TripDay[] = []
  // Capped, so a far-off date already saved can't make every trip computation build years of days.
  for (let date = first; date <= last && days.length < MAX_DAYS; date = addDay(date, 1)) {
    const lands = legs.find((f) => AIRPORT_CITY[f.to] && at(f.arrive, f.to).date === date)
    const leaves = legs.find((f) => AIRPORT_CITY[f.from] && !(lands && f === lands) && at(f.depart, f.from).date === date &&
      (!lands || Date.parse(f.depart) > Date.parse(lands.arrive)))
    const before = legs.filter((f) => AIRPORT_CITY[f.to] && at(f.arrive, f.to).date < date).at(-1)
    // Flying between two trip cities in one day: more of it free before the flight than before midnight after it makes it the departure city's day.
    const hopDep = lands && AIRPORT_CITY[lands.from] && at(lands.depart, lands.from).date === date ? floor30(at(lands.depart, lands.from).min - (TO_AIRPORT_MIN[lands.from] ?? 180)) : null
    const hopArr = lands ? ceil30(at(lands.arrive, lands.to).min + (AIRPORT_IN_MIN[lands.to] ?? 90)) : 0
    const staysForMorning = hopDep !== null && hopDep - 8 * 60 > 24 * 60 - hopArr
    const city = staysForMorning ? AIRPORT_CITY[lands!.from] : lands ? AIRPORT_CITY[lands.to] : leaves ? AIRPORT_CITY[leaves.from] : AIRPORT_CITY[before?.to ?? inbound[0].to]
    let from = 8 * 60, to = 26 * 60
    const note: string[] = []
    if (staysForMorning) {
      to = hopDep!
      // A stand-in's time is made up, so it isn't stated.
      note.push(lands!.code && lands!.code !== 'TBD' ? `${lands!.code} departs ${lands!.from} ${hhmm(at(lands!.depart, lands!.from).min)}` : 'Flight out, details to come')
    } else if (lands) {
      const a = at(lands.arrive, lands.to).min
      from = Math.max(from, ceil30(a + (AIRPORT_IN_MIN[lands.to] ?? 90)))
      note.push(`Land ${lands.to} ${hhmm(a)}${lands.code && lands.code !== 'TBD' ? ` (${lands.code})` : ''}`)
    }
    if (leaves) {
      const d = at(leaves.depart, leaves.from).min
      to = Math.min(to, floor30(d - (TO_AIRPORT_MIN[leaves.from] ?? 180)))
      note.push(`${leaves.code && leaves.code !== 'TBD' ? leaves.code : 'Flight'} departs ${leaves.from} ${hhmm(d)}`)
    }
    // An early flight: the hours before leaving for the airport (sunrise on Oahu), never before 06:00.
    if (to - from < 60) from = Math.max(6 * 60, to - 150)
    if (to < from) to = from // a day you only pass through still gets a page, with nothing planned
    days.push({ date, city, free: [hhmm(from), hhmm(to)], ...(note.length ? { note: note.join('. ') } : {}) })
  }
  return days
}

const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d)?(Z|[+-]\d\d:\d\d)$/
const YMD = /^\d{4}-\d\d-\d\d$/
const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined)

/**
 * Check flights and stays someone entered (Kit > Your trip, the server's PUT /api/trip): returns a
 * clean copy with only known fields, or a readable error.
 */
export function checkTrip(raw: unknown): { trip: TripInput } | { error: string } {
  const r = (raw ?? {}) as Record<string, unknown>
  const flights: Flight[] = [], stays: Stay[] = []
  if (r.flights !== undefined && !Array.isArray(r.flights)) return { error: 'flights must be a list' }
  if (r.stays !== undefined && !Array.isArray(r.stays)) return { error: 'stays must be a list' }
  for (const [i, f] of ((r.flights as Record<string, unknown>[] | undefined) ?? []).slice(0, 10).entries()) {
    const from = String(f?.from ?? '').toUpperCase(), to = String(f?.to ?? '').toUpperCase()
    const depart = String(f?.depart ?? ''), arrive = String(f?.arrive ?? '')
    const n = `Flight ${i + 1}`
    if (!AIRPORT_TZ[from] || !AIRPORT_TZ[to]) return { error: `${n}: pick airports from the list (${Object.keys(AIRPORT_TZ).join(', ')}).` }
    if (from === to) return { error: `${n} leaves from and lands at the same airport.` }
    if (!ISO.test(depart) || !ISO.test(arrive) || isNaN(Date.parse(depart)) || isNaN(Date.parse(arrive))) return { error: `${n} needs a departure and arrival date and time.` }
    const mins = (Date.parse(arrive) - Date.parse(depart)) / 60000
    if (mins <= 0 || mins > 24 * 60) return { error: `${n} lands before it leaves, or takes over a day: check the dates and times.` }
    const [open, close] = tripWindow()
    if (Date.parse(depart) < +open || Date.parse(arrive) >= +close)
      return { error: `${n} is not around the trip (${monthName(open)} to ${monthName(new Date(+close - 864e5))}): check the dates.` }
    flights.push({ id: text(f.id, 40)?.replace(/[^a-z0-9-]/gi, '') || `f${i + 1}`, code: text(f.code, 12) ?? 'Flight',
      airline: text(f.airline, 60) ?? '', from, to, depart, arrive, ...(text(f.note, 120) ? { note: text(f.note, 120) } : {}) })
  }
  for (const [i, s] of ((r.stays as Record<string, unknown>[] | undefined) ?? []).slice(0, 10).entries()) {
    const n = `Stay ${i + 1}`
    const city = s?.city as City, lat = Number(s?.lat), lon = Number(s?.lon)
    if (!Object.hasOwn(CITY, city)) return { error: `${n}: pick ${placeList()}.` }
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return { error: `${n} needs a location (paste a Google Maps link).` }
    const check_in = String(s.check_in ?? ''), check_out = String(s.check_out ?? '')
    if (!YMD.test(check_in) || !YMD.test(check_out) || check_out < check_in) return { error: `${n} needs check-in and check-out dates, in order.` }
    stays.push({ city, lat, lon, label: text(s.label, 40) ?? 'Hotel', check_in, check_out,
      ...Object.fromEntries((['name', 'name_local', 'address_local', 'phone'] as const).map((k) => [k, text(s[k], k === 'address_local' ? 200 : 80)]).filter(([, v]) => v)) })
  }
  return { trip: { flights, stays } }
}

/** Where people stay before anything is entered in the app (lib/base.ts): a friend's place, say. */
export const DEFAULT_BASES: Partial<Record<City, { lat: number; lon: number; label: string; name?: string; name_local?: string; address_local?: string; phone?: string }>> = CONF.defaultBases ?? {}

const latest = (stays: Stay[]) => stays.sort((a, b) => b.check_in.localeCompare(a.check_in))[0]
// A stay counts across its country: the Kyoto apartment is where you sleep on an Osaka day too.
const inCountry = (s: Stay, city: City) => COUNTRY[s.city] === COUNTRY[city]
/** The stay you wake up in on a date: on a move day, the one you check out of. */
export const stayLastNight = (stays: Stay[] | undefined, date: string, city: City): Stay | undefined =>
  latest((stays ?? []).filter((s) => inCountry(s, city) && s.check_in < date && date <= s.check_out))
/** The stay you sleep in that night: on a move day, the one you check in to. */
export const stayTonight = (stays: Stay[] | undefined, date: string, city: City): Stay | undefined =>
  latest((stays ?? []).filter((s) => inCountry(s, city) && s.check_in <= date && date < s.check_out))

/** The stay that covers a date (later stays win on a changeover day), if any. */
export const stayOn = (stays: Stay[] | undefined, date: string, city: City): Stay | undefined =>
  stays?.filter((s) => inCountry(s, city) && s.check_in <= date && date <= s.check_out).sort((a, b) => b.check_in.localeCompare(a.check_in))[0]

const GROUP_DAYS = DAY_SETS[CONF.groupDays ?? ''] ?? TRAVELERS[GROUP].days ?? []
const fullDay = (d: TripDay) => d.free[0] === '08:00' && d.free[1] === '26:00'
const km = (a: City, b: City) => Math.hypot(CITY[a].lat - CITY[b].lat, (CITY[a].lon - CITY[b].lon) * Math.cos(CITY[a].lat * Math.PI / 180)) * 111

/**
 * Flights only say which country someone is in; the group's days say which city there (Kyoto or Osaka).
 * Someone who entered a stay of their own for a night is off on their own that day.
 */
function withGroupCities(days: TripDay[], own: Stay[] = [], group: TripDay[] = GROUP_DAYS): TripDay[] {
  return days.map((d) => {
    // A stay of their own that night decides the city: whichever in that country is nearest it.
    const mine = own.find((s) => s.check_in <= d.date && d.date < s.check_out && COUNTRY[s.city] === COUNTRY[d.city])
    if (mine) return { ...d, city: nearestCity(mine) }
    const g = group.find((x) => x.date === d.date)
    if (!g || g.city === d.city || COUNTRY[g.city] !== COUNTRY[d.city]) return d
    // A flight day keeps its airport's city, unless the group is in the next city over (flying out of Osaka on a Kyoto day).
    if (!fullDay(d)) return km(d.city, g.city) > 100 ? d : { ...d, city: g.city }
    // A full day is the group's, but not one the owner's flight cuts short: someone who stays on only shares the city.
    return g.free[1] === '26:00' ? g : { ...d, city: g.city }
  })
}

/** The city in a stay's country nearest it ('Japan' stays are saved as Tokyo, wherever they are). */
const nearestCity = (s: Stay) => (Object.keys(CITY) as City[]).filter((c) => COUNTRY[c] === COUNTRY[s.city])
  .sort((a, b) => Math.hypot(CITY[a].lat - s.lat, CITY[a].lon - s.lon) - Math.hypot(CITY[b].lat - s.lat, CITY[b].lon - s.lon))[0]

/**
 * A person's trip: what they entered in the app (flights, stays) over what's known in code, and
 * the group's trip for anyone not listed. The owner's flights and days are always the code's.
 */
export function tripFor(name: string, entered?: TripInput | null): Trip {
  const known = TRAVELERS[name] ?? TRAVELERS[GROUP]
  const own = Object.hasOwn(TRAVELERS, name)
  const shared = PRIVATE_STAYS.filter((s) => s.trips.includes(own ? name : GROUP)).map(({ trips: _, ...s }) => s)
  const stays = [...(entered?.stays ?? []), ...(known.stays ?? []), ...shared]
  if (name !== GROUP && entered?.flights?.length) {
    // In time order however they were typed in: currentDay and the assistant read the first and the last that left.
    // Stand-ins stay until a real flight leaves the same country (Sam entering only his flight to Haneda still flies home from Kansai).
    const fromCountry = (f: Flight) => AIRPORT_CITY[f.from] && COUNTRY[AIRPORT_CITY[f.from]]
    const kept = known.flights.filter((f) => isPlaceholder(f) && !entered.flights!.some((e) => fromCountry(e) === fromCountry(f)))
    const flights = [...entered.flights, ...kept].sort((a, b) => Date.parse(a.depart) - Date.parse(b.depart))
    // No flight home entered yet: keep the days known for them (Jordan's to Nov 8) rather than one day.
    const days = withGroupCities(deriveDays(flights, known.end ?? known.days?.at(-1)?.date), entered.stays, known.follows)
    if (days.length) return { flights, days, stays }
  }
  return { flights: known.flights, days: known.days ?? withGroupCities(deriveDays(known.flights, known.end), [], known.follows), stays, ...(own && known.cars ? { cars: known.cars } : {}),
    ...(own && known.tbd ? { tbd: known.tbd } : {}) }
}

// The trip being looked at (lib/lens.ts switches it): every module reads these live bindings, so
// one switch moves the whole app to that person's days and flights.
export let TRIP: Trip = tripFor(GROUP)
export let DAYS: TripDay[] = TRIP.days
export let FLIGHTS: Flight[] = TRIP.flights
/** The year in the idea catalog's dates, and the city most of the trip is in (the one shown when you're not on a trip day). */
export const TRIP_YEAR = TRIP.days[0]?.date.slice(0, 4) ?? ''
export const MAIN_CITY: City = CITIES.map((c) => [c, TRIP.days.filter((d) => d.city === c).length] as const).sort((a, b) => b[1] - a[1])[0][0]

/** Show someone's trip. Returns true when it changed what DAYS or FLIGHTS hold. */
export function setTrip(trip: Trip): boolean {
  const changed = trip.days !== DAYS || trip.flights !== FLIGHTS
  DAYS = trip.days; FLIGHTS = trip.flights; TRIP = trip
  return changed
}

/** Cities you get around by car (a rental); everywhere else it's trains and walking. */
export const BY_CAR: City[] = CITIES.filter((c) => CITY[c].byCar)

/**
 * Staying out of town: the last train back there, which leaves well before the city's own last trains.
 * It shows on days that go more than `km` from the stay.
 */
export const LAST_TRAIN_HOME: Partial<Record<City, { at: string; to: string; km: number }>> = pluck(CITY, (c) => c.lastTrainHome)

export const dayIndex = (date: string) => DAYS.findIndex((d) => d.date === date)
