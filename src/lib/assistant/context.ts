import { AIRPORT_CITY, CITY, DAYS, FLIGHTS, GROUP, HOME_NAME, HOME_TZ, MAIN_CITY, dayIndex, displayName, isPlaceholder } from '../../data/trip'
import type { City } from '../../data/types'
import { readCustom } from '../custom'
import { changesOn } from '../edits'
import { layerOf, ownerName, team, tripOf, type Lens } from '../lens'
import { effectiveOverrides, getOverrides, groupOverrides } from '../overrides'
import { readSuggestions } from '../social'
import { TASTES } from '../tags'
import { paceOn, type DayPlan, type Entry } from '../plan'
import { clockAt, currentDay, fmt12, fmtDate, instant } from '../time'
import { toF, wxLabel, type Wx } from '../weather'

// The <context> block sent (never shown) with each question: where and when you are, who is asking,
// whose plan is on screen and who is with the group, and today's plan, so short questions like
// "what's next?" need no tool call. Times are 12-hour, temperatures °F, as the answers should be.

export interface Fix { lat: number; lon: number }
export interface Moment {
  now: Date
  user: string
  canEdit: boolean
  lens: Lens
  plans: Map<string, DayPlan>
  weather: Map<string, Wx>
  starred: Set<string>
}


/** Where you are (currentDay's answer: the Nov 13 evening is Korea), else the day's city. */
export function cityNow(now: Date, fallback: City): City {
  return currentDay(now)?.city ?? fallback
}
/** A flight leaving in the next 12 hours (a placeholder's made-up time is no reason to leave). */
const flightSoon = (now: Date) => FLIGHTS.find((f) => {
  const t = Date.parse(f.depart) - now.getTime()
  return !isPlaceholder(f) && t > 0 && t < 12 * 3600_000
})
/** When the trip on screen starts: its first flight, else its first day (friends whose flights aren't in yet). */
const tripStart = () => (FLIGHTS[0] ? Date.parse(FLIGHTS[0].depart) : instant(DAYS[0].date, '00:00', DAYS[0].city).getTime())

export const wxText = (w: Wx) => `${wxLabel(w.code)}, ${toF(w.tmin)}-${toF(w.tmax)} °F, rain ${w.pop}%`

export function entryLine(e: Entry) {
  const time = e.end > e.start ? `${fmt12(e.start)}-${fmt12(e.end)}` : fmt12(e.start)
  const by = e.item?.by ?? (e.item && effectiveOverrides().pin?.[e.item.id]?.by)
  const flags = [e.pinned && 'pinned', e.fixed && 'fixed time', e.item?.custom && 'custom plan', by && `added by ${displayName(by)}`].filter(Boolean).join(', ')
  return `- ${time} ${e.item?.title ?? e.label}${e.item ? ` [${e.item.id}]` : ''}${flags ? ` (${flags})` : ''}`
}

/**
 * Who is where on a trip day: the owner on the group plan, each friend with the group, on their own
 * plan for some of it, in another city, or not on a trip day (Hawaii is the owner alone).
 */
export function whoIsWhere(date: string, me: string): string[] {
  const owner = ownerName()
  const city = tripOf(owner).days.find((d) => d.date === date)?.city
  return team().map(({ name }) => {
    const who = `${displayName(name)}${name === me ? ' (you)' : ''}`
    const day = tripOf(name).days.find((d) => d.date === date)
    if (!day) return `${who}: no trip day`
    if (name === owner) return `${who}: the group plan`
    if (day.city !== city) return `${who}: in ${CITY[day.city].name}, not with the group`
    // Counted as the lens bar counts it (components/LensBar.tsx), so both say the same.
    const own = name === me ? getOverrides() : layerOf(name)['plan-overrides']
    return `${who}: ${changesOn(own, date, groupOverrides()) ? 'with the group, own plan for part of the day' : 'with the group'}`
  })
}

export function buildContext(m: Moment, fix: Fix | null): string {
  const out: string[] = []
  const cur = currentDay(m.now)
  if (cur) {
    const { day, minutes } = cur
    out.push(`Now: ${fmt12(minutes)}${minutes >= 1440 ? ' (after midnight)' : ''} on ${fmtDate(day.date, 'long')} (${day.date}) in ${CITY[cityNow(m.now, day.city)].name}. Trip day ${dayIndex(day.date) + 1} of ${DAYS.length}.`)
    if (day.note) out.push(`Travel today: ${day.note}`)
    const wx = m.weather.get(day.date)
    if (wx) out.push(`Weather today: ${wxText(wx)}`)
  } else {
    const home = `${m.now.toLocaleDateString('en-US', { timeZone: HOME_TZ, weekday: 'short', month: 'short', day: 'numeric' })}, ${clockAt(m.now, HOME_TZ)}`
    const f = FLIGHTS[0], first = DAYS[0]
    const start = `${m.lens.label} starts ${fmtDate(first.date, 'long')} in ${CITY[first.city].name}${f && f.code !== 'TBD' ? ` with ${f.code} ${f.from} to ${f.to}` : ''}`
    out.push(`Now: ${home} ${m.canEdit ? `at home in ${HOME_NAME}` : `${HOME_NAME} time`}, ${m.now.getTime() < tripStart() ? `before the trip (${start})` : 'after the trip'}.`)
  }
  const name = m.user ? displayName(m.user) : 'me'
  out.push(m.canEdit ? `User: ${name} (owner: changes go to the group plan)`
    : `User: ${name} (friend: changes go to their own plan; they can add to the group plan and suggest things to ${displayName(GROUP)})`)
  out.push(`Plan on screen: ${m.lens.label}`)
  if (cur) {
    const people = whoIsWhere(cur.day.date, m.user)
    if (people.length) out.push(`Who's where today: ${people.join('; ')}`)
  }
  if (fix) out.push(`Location: ${fix.lat.toFixed(3)},${fix.lon.toFixed(3)} (shared this session)`)
  const plan = cur && m.plans.get(cur.day.date)
  if (plan) {
    const pace = paceOn(effectiveOverrides(), plan.day.date)
    out.push(`Today's plan${pace && pace !== 'normal' ? ` (${pace} pace)` : ''}:`, ...plan.entries.filter((e) => e.kind !== 'sun').map(entryLine))
  }
  const open = readSuggestions().filter((s) => m.canEdit || s.by === (m.user || 'me')).length
  if (open) out.push(`${m.canEdit ? 'Suggestions from friends' : `Your suggestions to ${displayName(GROUP)}`}: ${open} open (get_app_state has them)`)
  if (m.starred.size) out.push(`Starred: ${[...m.starred].sort().join(', ')}`)
  const mine = readCustom()
  if (mine.length) out.push(`Your own custom plans: ${mine.map((i) => `${i.id} (${i.dates[0]?.date ?? ''})`).join(', ')}`)
  return `<context>\n${out.join('\n')}\n</context>`
}

/** Suggested questions for this moment: before the trip, a live day by time of day and city, rain, owner or friend. */
export function suggestPrompts(now: Date, canEdit: boolean, weather: Map<string, Wx>): string[] {
  // A no-break space between the 7 and the PM, so a prompt chip never wraps the time.
  const cur = currentDay(now)
  if (!cur) {
    if (now.getTime() >= tripStart()) return ['What were the highlights of the trip?', 'Which ideas did I never get to?']
    const cities = [...new Set(DAYS.map((d) => CITY[d.city].name))]
    // The month most of the trip is in.
    const months = DAYS.map((d) => new Date(d.date + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long' }))
    const month = [...new Set(months)].sort((a, b) => months.filter((m) => m === b).length - months.filter((m) => m === a).length)[0]
    return [
      'What do I still need to book before I fly?',
      TASTES.favourite ? `Any ${TASTES.favourite.label} events while I'm in ${CITY[MAIN_CITY].name}?` : `What's on while I'm in ${CITY[MAIN_CITY].name}?`,
      `What should I pack for ${cities.length > 1 ? `${cities.slice(0, -1).join(', ')} and ${cities.at(-1)}` : cities[0]} in ${month}?`,
      `Add a dinner to ${canEdit ? 'the' : 'my'} plan on ${fmtDate(DAYS[Math.min(1, DAYS.length - 1)].date)}`,
      "How do I get from the airport to where I'm staying?",
    ]
  }
  const { day, minutes } = cur
  const t = minutes % 1440
  const city = cityNow(now, day.city)
  const wet = (weather.get(day.date)?.pop ?? 0) >= 60
  const out: string[] = []
  const flight = flightSoon(now)
  if (flight) {
    const to = AIRPORT_CITY[flight.to]
    out.push('When should I leave for the airport?', t < 11 * 60 ? 'Where can I get breakfast near me?' : "What's good near me right now?",
      to && to !== city ? `What should I know arriving in ${CITY[to].name}?` : 'Anything I should do before flying home?')
    return [...out, "What's on the plan tomorrow?"]
  }
  if (minutes >= 1440 || t >= 22 * 60) out.push("What's still open near me?", 'When is the last train home?')
  else if (t < 11 * 60) out.push('Where can I get breakfast near me?')
  else if (t < 17 * 60) out.push("What's good near me right now?")
  else out.push('Where should I eat tonight near me?')
  if (wet) out.push(`Indoor ideas for a rainy day in ${CITY[city].name}`)
  if (CITY[city].langName) out.push(`How do I say 'thank you' in ${CITY[city].langName}?`)
  else out.push('Where should I watch the sunset tonight?')
  out.push(canEdit ? 'Make tomorrow a chill day' : 'Add a lunch to my plan tomorrow')
  if (!canEdit) out.push("What's the group doing tonight? Can I join?")
  if (!wet && t < 16 * 60) out.push('Where should I take photos at golden hour today?')
  out.push("What's on the plan tomorrow?")
  return [...new Set(out)].slice(0, 6)
}
