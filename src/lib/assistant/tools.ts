import type { App } from '../../ctx'
import { CITY, DAYS, displayName, type TripDay, GROUP } from '../../data/trip'
import type { City, Item } from '../../data/types'
import { readBases } from '../base'
import { bookingList, readMarks } from '../bookings'
import { addCustom, buildCustom, readCustom, removeCustom, restoreCustom, updateCustom, type CustomInput } from '../custom'
import { diffOverrides, restoreOverrides, type Touched } from '../edits'
import { distanceM } from '../geo'
import { availableOn } from '../hours'
import { loadJournal } from '../journal'
import { ownerName, team, tripOf } from '../lens'
import { openState } from '../opennow'
import { effectiveOverrides, getOverrides, groupOverrides, pinItem, setOverrides, setPace, skipItem, unpinItem } from '../overrides'
import { baseScore, paceOn, SLOT_LABEL, type Overrides, type Pace, type Slot } from '../plan'
import { addToGroup, readActivity, readChat, readSuggestions, removeFromGroup, sendChat, setGoing, suggest, type ChatPin, type Rsvp } from '../social'
import { begun, clock12, currentDay, fmt12, fmtDate, toMin } from '../time'
import { compactDates } from './catalog'
import { whoIsWhere, wxText, type Fix } from './context'

// The client tools of the assistant protocol, run in the browser. Inputs come from the model (and so
// indirectly from web pages it read): every field is checked here. Changes never run on their own:
// prepareChange() describes the change for a confirm card and apply() runs it after the tap. The
// owner's change the group plan; a friend's change their own plan (overrides.ts and custom.ts send
// a friend's edits there), add to the group plan or suggest to Alex (social.ts).

export interface ToolEnv {
  app: App
  rsvp: Rsvp
  locate: () => Promise<Fix>
}
type Input = Record<string, unknown>

export const OWNER_TOOLS = new Set(['plan_item', 'unplan_item', 'add_custom_plan', 'update_custom_plan', 'remove_custom_plan',
  'set_star', 'skip_item', 'set_pace'])
export const FRIEND_TOOLS = new Set(['add_to_my_plan', 'add_my_own_plan', 'remove_from_my_plan', 'add_to_group_plan', 'suggest_to_group'])
/** Calls that wait for a tap on a confirm card: plan changes, and "I'm in" (friends see the names). */
export const CONFIRM_TOOLS = new Set([...OWNER_TOOLS, ...FRIEND_TOOLS, 'set_going', 'post_to_chat'])
export const VIEWER_REFUSAL = `Only ${displayName(GROUP)} changes the group plan directly. You can change your own plan, add to the group plan, or suggest it to ${displayName(GROUP)}.`

export const TOOL_STATUS: Record<string, string> = {
  search_ideas: 'Looking through the ideas', get_items: 'Reading the details', get_day_plan: 'Checking your plan',
  get_location: 'Finding your location', get_app_state: 'Checking the app',
}

let lastFix: Fix | null = null
/** The position from the last get_location this session (for the context block). */
export const knownFix = () => lastFix

/** The device position, or a readable error (permission off, no fix within `timeout`). */
export function locate(timeout = 12000): Promise<Fix> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error("This device can't share its location."))
    navigator.geolocation.getCurrentPosition(
      (p) => resolve(lastFix = { lat: p.coords.latitude, lon: p.coords.longitude }),
      (e) => reject(new Error(e.code === 1 ? 'Location is turned off for this site.' : "Couldn't get a location fix in time.")), // 1 = denied
      { enableHighAccuracy: false, maximumAge: 120000, timeout })
  })
}

// ---------- input checks ----------
const str = (v: unknown, max = 500) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined)
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 10) : [])
const CITIES = Object.keys(CITY) as City[]

function itemOf(env: ToolEnv, v: unknown): Item {
  const id = str(v, 120)
  const it = id && env.app.byId.get(id)
  if (!it) throw new Error(`No idea with id "${id ?? ''}". Use an id from the catalog.`)
  return it
}
/** The group's trip days, and the days of the plan your changes go to (the group's for the owner). */
const groupDays = () => tripOf(ownerName()).days
const myDays = (env: ToolEnv) => (env.app.canEdit ? groupDays() : tripOf(env.app.user).days)

function tripDay(v: unknown, days: TripDay[] = DAYS): TripDay {
  const d = str(v, 10)
  const day = days.find((x) => x.date === d)
  if (!day) throw new Error(`"${d ?? ''}" is not a trip day (${days[0]?.date ?? '?'} to ${days.at(-1)?.date ?? '?'}).`)
  return day
}
const tripDate = (v: unknown, days?: TripDay[]) => tripDay(v, days).date

/** An idea, a day and a slot to pin it to; the planner ignores a pin in another city than the day's. */
function pinOf(env: ToolEnv, inp: Input, days: TripDay[]) {
  const it = itemOf(env, inp.id), day = tripDay(inp.date, days)
  const slot = Object.keys(SLOT_LABEL).find((s) => s === inp.slot) as Slot | undefined
  if (!slot) throw new Error(`slot must be one of ${Object.keys(SLOT_LABEL).join(', ')}.`)
  if (it.city !== day.city) throw new Error(`${it.title} is in ${CITY[it.city].name}, but ${fmtDate(day.date)} is a ${CITY[day.city].name} day.`)
  return { it, date: day.date, slot }
}

/** Skip an idea on a day as the timeline's Skip does: once its stop there has begun, the rest of the day stays put. */
function skipOn(env: ToolEnv, date: string, id: string) {
  const e = env.app.plans.get(date)?.entries.find((x) => x.item?.id === id)
  skipItem(date, id, !!e && begun(date, e.start, env.app.now))
}

/** One of your own plans by id, even while someone else's plan is on screen (byId follows the lens). */
const ownCustom = (v: unknown) => readCustom().find((c) => c.id === v)

/** One of the plans your edits change (custom.ts readCustom): the group's for the owner, your own for a friend. */
function customOf(env: ToolEnv, v: unknown): Item {
  const it = ownCustom(v)
  if (!it) throw new Error(`${itemOf(env, v).title} is not one of your own plans.`)
  return it
}

const round = (n: number, d = 3) => Math.round(n * 10 ** d) / 10 ** d
const json = (v: unknown) => JSON.stringify(v)
// "25:30" is 1:30 AM the next morning: say so, as the card is the only check before the change runs.
const clock = (t: string) => `${clock12(t)}${toMin(t) >= 1440 ? ' (after midnight)' : ''}`
const when = (date: string, start?: string | null, end?: string | null) =>
  `${fmtDate(date)}${start ? `, ${clock(start)}${end ? `-${clock(end)}` : ''}` : ''}`
const span = (start: number, end: number) => (end > start ? `${fmt12(start)}-${fmt12(end)}` : fmt12(start))

// ---------- read-only tools (everyone) ----------
function haystack(i: Item) {
  return [i.title, i.title_local, i.area, i.summary, i.tips, i.tags.join(' ')].filter(Boolean).join(' ').toLowerCase()
}

async function searchIdeas(inp: Input, env: ToolEnv) {
  const { items, now, starred, done } = env.app
  const words = (str(inp.query, 200) ?? '').toLowerCase().split(/\s+/).filter(Boolean)
  const city = CITIES.find((c) => c === inp.city)
  const tags = strs(inp.tags)
  const date = str(inp.date, 10)
  if (date && !/^\d{4}-\d\d-\d\d$/.test(date)) throw new Error('date must look like 2027-11-04.')
  const fix = inp.near_me === true ? await env.locate() : null
  const limit = Math.min(Math.max(Math.round(num(inp.limit) ?? 8), 1), 20)
  const prefs = { starred, done }
  const rows = items
    .filter((i) => (!i.advice || words.length) && (!city || i.city === city) && (!tags.length || tags.some((t) => i.tags.includes(t))) &&
      (!date || availableOn(i, date)) && words.every((w) => haystack(i).includes(w)))
    .map((i) => ({ i, open: openState(i, now), m: fix && i.lat !== null && i.lon !== null ? distanceM(fix.lat, fix.lon, i.lat, i.lon) : null }))
    .filter((r) => inp.open_now !== true || r.open !== 'no')
    // Infinity - Infinity is NaN, so ideas without a distance fall back to best match.
    .sort((a, b) => (a.m ?? Infinity) - (b.m ?? Infinity) || baseScore(b.i, prefs) - baseScore(a.i, prefs))
  return json({
    count: rows.length,
    results: rows.slice(0, limit).map(({ i, open, m }) => ({
      id: i.id, title: i.title, city: i.city, area: i.area ?? undefined, tags: i.tags, price: i.price ?? undefined,
      hours: i.hours ?? undefined, dates: compactDates(i) || undefined, open,
      distance_m: m === null ? undefined : Math.round(m), starred: starred.has(i.id) || undefined, done: done.has(i.id) || undefined,
    })),
    ...(rows.length ? {} : { note: 'No match. Try fewer words, or drop a filter.' }),
  })
}

const NO_FORECAST = 'no forecast yet (forecasts reach 16 days ahead)'
/** Who added an idea or plan to the plan on screen, when it was a friend. */
const addedBy = (i: Item | undefined, ov: Overrides) => {
  const by = i && (i.by ?? ov.pin?.[i.id]?.by)
  return by ? displayName(by) : undefined
}

/** The first day an idea is on the plan on screen, pinned or the planner's own pick, and that entry. */
function plannedOn(plans: App['plans'], id: string) {
  for (const [date, p] of plans) {
    const e = p.entries.find((x) => x.item?.id === id)
    if (e) return { date, e }
  }
}

function getItems(inp: Input, env: ToolEnv) {
  const { byId, plans, visitedOn, starred, done, now, weather } = env.app
  const ids = strs(inp.ids)
  if (!ids.length) throw new Error('ids must list 1 to 10 idea ids.')
  const ov = effectiveOverrides()
  return json(ids.map((id) => {
    const i = byId.get(id) ?? ownCustom(id)
    if (!i) return { id, error: 'unknown id' }
    const { sources, ...rest } = i
    const on = plannedOn(plans, id), wx = on && weather.get(on.date)
    return { ...rest, sources: sources?.slice(0, 3), open_now: openState(i, now), visited_before: visitedOn.get(id),
      starred: starred.has(id), done: done.has(id), going: env.rsvp[id]?.length ? env.rsvp[id] : undefined,
      planned: on ? { date: on.date, slot: on.e.slot, added_by: addedBy(i, ov), weather: wx ? wxText(wx) : NO_FORECAST } : undefined }
  }))
}

function getDayPlan(inp: Input, env: ToolEnv) {
  const date = tripDate(inp.date)
  const plan = env.app.plans.get(date)
  if (!plan) throw new Error(`No plan for ${date} yet.`)
  const wx = env.app.weather.get(date)
  const ov = effectiveOverrides()
  const { sunrise, sunset } = plan.sun
  const people = whoIsWhere(date, env.app.user)
  return json({
    date, plan: env.app.lens.label, city: plan.day.city, travel: plan.day.note, free: `${clock12(plan.day.free[0])}-${clock12(plan.day.free[1])}`,
    pace: paceOn(ov, date), weather: wx ? wxText(wx) : NO_FORECAST,
    sunrise: fmt12(sunrise), sunset: fmt12(sunset), golden_hour: `${span(sunrise, sunrise + 60)} and ${span(sunset - 60, sunset)}`,
    people: people.length ? people : undefined,
    entries: plan.entries.filter((e) => e.kind !== 'sun').map((e) => ({
      time: span(e.start, e.end), title: e.item?.title ?? e.label, id: e.item?.id, slot: e.slot,
      pinned: e.pinned || undefined, fixed: e.fixed || undefined, added_by: addedBy(e.item, ov), why: e.why.length ? e.why : undefined,
      going: e.item && env.rsvp[e.item.id]?.length ? env.rsvp[e.item.id] : undefined,
    })),
    more: plan.more.slice(0, 8).map((i) => i.id),
  })
}

async function getLocation(env: ToolEnv) {
  const f = await env.locate()
  return json({ lat: round(f.lat), lon: round(f.lon) })
}

/** "tokyo 2027-10-30 to 2027-11-12" for each run of days in one city. */
function cityRuns(days: TripDay[]) {
  const runs: TripDay[][] = []
  for (const d of days) runs.at(-1)?.[0].city === d.city ? runs.at(-1)!.push(d) : runs.push([d])
  return runs.map((r) => `${r[0].city} ${r[0].date} to ${r.at(-1)!.date}`)
}

/**
 * Everything else the app holds that the other tools don't: suggestions to Alex (a friend sees
 * only their own, as on Today), recent changes, who's in, everyone's trip, stays, bookings and the
 * journal. No confirmation codes or booking notes.
 */
function getAppState(env: ToolEnv) {
  const { app } = env, me = app.user || 'me'
  const title = (id?: string) => (id ? app.byId.get(id)?.title ?? id : undefined)
  return json({
    suggestions_to_alex: readSuggestions().filter((s) => app.canEdit || s.by === me)
      .map((s) => ({ by: displayName(s.by), at: s.at, text: s.text, idea: s.itemId, idea_title: title(s.itemId), date: s.date })),
    group_chat: readChat().slice(-30).map((m) => ({ by: displayName(m.by), at: m.at, text: m.text, pin: m.pin, via_claude: !!m.via })),
    recent_changes: readActivity().slice(-30).map((a) => ({ by: displayName(a.by), at: a.at, text: a.text, date: a.date })),
    going: Object.entries(env.rsvp).filter(([, n]) => n.length).map(([id, names]) => ({ id, title: title(id), names: names.map(displayName) })),
    people: team().map(({ name, role }) => {
      const t = tripOf(name)
      return { name: displayName(name), role, cities: cityRuns(t.days),
        flights: t.flights.map((f) => `${f.code} ${f.airline}: ${f.from} ${f.depart} to ${f.to} ${f.arrive}${f.note ? ` (${f.note})` : ''}`),
        stays: t.stays.map((s) => ({ city: s.city, name: s.name ?? s.label, address: s.address_local, check_in: s.check_in, check_out: s.check_out })),
        cars: t.cars?.map((c) => ({ company: c.company, car: c.car, pickup: c.pickup, dropoff: c.dropoff, where: `${c.place}, ${c.address}` })),
        still_unknown: t.tbd }
    }),
    stays_by_city: Object.entries(readBases()).map(([city, b]) => ({ city, name: b!.name ?? b!.label, address: b!.address_local, check_in: b!.check_in, check_out: b!.check_out })),
    bookings: bookingList(app.items, readMarks(), currentDay(app.now)?.day.date ?? '').slice(0, 30)
      .map((b) => ({ id: b.item.id, title: b.item.title, need: b.item.booking, window: `${b.first} to ${b.last}`, booked: b.booked })),
    done: [...app.done],
    journal: loadJournal().slice(-20).map((j) => ({ at: j.at, title: j.title, note: j.note, rating: j.rating, idea: j.itemId })),
  })
}

/** Run a read-only tool; resolves to the compact JSON result or throws a readable error. */
export async function runTool(name: string, input: Input, env: ToolEnv): Promise<string> {
  switch (name) {
    case 'search_ideas': return searchIdeas(input, env)
    case 'get_items': return getItems(input, env)
    case 'get_day_plan': return getDayPlan(input, env)
    case 'get_location': return getLocation(env)
    case 'get_app_state': return getAppState(env)
    default: throw new Error(`Unknown tool ${name}.`)
  }
}

// ---------- changes (plan tools and "I'm in"): confirm first, then apply ----------
export { diffOverrides, restoreOverrides } // undo by key; the toasts' Undo uses them too
/** Enough to take a change back later; plain data so it survives a reload with the thread. */
export interface Undo {
  ov?: Touched
  removeCustom?: string
  restoreCustom?: Item
  star?: { id: string; on: boolean }
  going?: { id: string; on: boolean }
  group?: string // something you added to the group plan: take it back
}
export interface Applied { result: string; chip: string; undo?: Undo }
export interface Change { label: string; apply: (env: ToolEnv) => Applied | Promise<Applied> }

function customInput(inp: Input, base?: Item, slot?: Slot): CustomInput {
  const pick = <T>(v: T | undefined, fallback: T) => (v === undefined ? fallback : v)
  const d = base?.dates[0]
  const slotIn = Object.keys(SLOT_LABEL).find((s) => s === inp.slot) as Slot | undefined
  const tags = strs(inp.tags)
  return {
    title: pick(str(inp.title, 120), base?.title ?? ''),
    date: pick(str(inp.date, 10), d?.date ?? ''),
    start: pick(str(inp.start, 5), d?.start ?? null),
    end: pick(str(inp.end, 5), d?.end ?? null),
    slot: pick(slotIn, slot),
    area: pick(str(inp.area, 80), base?.area ?? null),
    lat: pick(num(inp.lat), base?.lat ?? null),
    lon: pick(num(inp.lon), base?.lon ?? null),
    url: pick(str(inp.url, 500), base?.url ?? null),
    note: pick(str(inp.note, 500), base?.summary ?? null),
    tags: tags.length ? tags : base?.tags,
  }
}

const safeUrl = (ci: CustomInput) => {
  if (ci.url && !/^https?:\/\//i.test(ci.url)) throw new Error('url must start with https://')
  return ci
}

/** Check a change and describe it for the confirm card; throws a readable error when it can't run. */
export function prepareChange(name: string, inp: Input, env: ToolEnv): Change {
  switch (name) {
    case 'set_going': {
      const it = itemOf(env, inp.id)
      if (typeof inp.going !== 'boolean') throw new Error('going must be true or false.')
      const going = inp.going
      return { label: going ? `Say you're in for ${it.title}?` : `Take back your "I'm in" for ${it.title}?`, apply: async (e) => {
        const was = (e.rsvp[it.id] ?? []).includes(e.app.user || 'me')
        await setGoing(it.id, e.app.user, going)
        return { result: json({ ok: true, id: it.id, going }), chip: going ? `You're in for ${it.title}` : `No longer in for ${it.title}`,
          undo: was === going ? undefined : { going: { id: it.id, on: was } } }
      } }
    }
    case 'plan_item':
    case 'add_to_my_plan': { // the same pin: the owner's lands in the group plan, a friend's in their own
      const { it, date, slot } = pinOf(env, inp, myDays(env))
      const where = `${fmtDate(date)}, ${SLOT_LABEL[slot].toLowerCase()}`
      const mine = name === 'add_to_my_plan'
      return { label: mine ? `Add ${it.title} to your plan for ${where}?` : `Plan ${it.title} for ${where}?`, apply: () => {
        pinItem(it.id, date, slot)
        return { result: json({ ok: true, id: it.id, date, slot }), chip: mine ? `Added ${it.title} to your plan for ${fmtDate(date)}` : `Planned ${it.title} for ${fmtDate(date)}` }
      } }
    }
    case 'remove_from_my_plan': {
      if (ownCustom(inp.id)) return prepareChange('remove_custom_plan', inp, env) // one of your own: delete it
      const it = itemOf(env, inp.id), date = tripDate(inp.date, myDays(env))
      // Anything else (your pin, the group's pick) comes off that day of your plan only.
      return { label: `Take ${it.title} off your plan on ${fmtDate(date)}?`, apply: (e) => {
        skipOn(e, date, it.id)
        return { result: json({ ok: true, id: it.id, date }), chip: `Took ${it.title} off your plan on ${fmtDate(date)}` }
      } }
    }
    case 'add_to_group_plan': {
      if (inp.id !== undefined) {
        const { it, date, slot } = pinOf(env, inp, groupDays())
        const pin = groupOverrides().pin?.[it.id]
        if (pin) throw new Error(`${it.title} is already in the group plan on ${fmtDate(pin.date)}.`)
        return { label: `Add ${it.title} to the group plan for ${fmtDate(date)}, ${SLOT_LABEL[slot].toLowerCase()}?`, apply: async () => {
          await addToGroup({ itemId: it.id, date, slot }) // needs a connection; throws a readable error
          return { result: json({ ok: true, id: it.id, date, slot }), chip: `Added ${it.title} to the group plan`, undo: { group: it.id } }
        } }
      }
      const ci = safeUrl(customInput(inp))
      buildCustom(ci, undefined, groupDays())
      return { label: `Add "${ci.title}" to the group plan on ${when(ci.date, ci.start, ci.end)}?`, apply: async () => {
        const id = await addToGroup({ plan: ci })
        return { result: json({ ok: true, id, title: ci.title, date: ci.date }), chip: `Added "${ci.title}" to the group plan`, undo: { group: id } }
      } }
    }
    case 'suggest_to_group': {
      const text = str(inp.text, 2000)
      if (!text) throw new Error('text must say what to suggest.')
      const it = inp.id === undefined ? undefined : itemOf(env, inp.id)
      const date = inp.date === undefined ? undefined : tripDate(inp.date, groupDays())
      const about = [it?.title, date && fmtDate(date)].filter(Boolean).join(', ')
      return { label: `Suggest to the group: "${text}"${about ? ` (${about})` : ''}?`, apply: async (e) => {
        await suggest(text, e.app.user, it?.id, date)
        return { result: json({ ok: true }), chip: `Suggested "${text.length > 60 ? `${text.slice(0, 59)}…` : text}"` }
      } }
    }
    case 'post_to_chat': {
      const text = str(inp.text, 2000)
      if (!text) throw new Error('text must say what to post.')
      const it = inp.id === undefined ? undefined : itemOf(env, inp.id)
      const lat = num(inp.lat), lon = num(inp.lon)
      const pin: ChatPin | undefined = it?.lat != null && it.lon != null ? { lat: it.lat, lon: it.lon, label: it.title.slice(0, 80) }
        : lat !== undefined && lon !== undefined && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? { lat, lon, label: str(inp.label, 80) } : undefined
      return { label: `Post to the group chat: "${text}"${pin ? ` with a pin at ${pin.label ?? 'that spot'}` : ''}?`, apply: async (e) => {
        await sendChat(text, e.app.user, pin, 'claude')
        return { result: json({ ok: true, pinned: !!pin }), chip: 'Posted to the group chat' }
      } }
    }
    case 'unplan_item': {
      const it = itemOf(env, inp.id)
      const pin = getOverrides().pin?.[it.id]
      if (!pin) throw new Error(`${it.title} is not pinned to a day.`)
      return { label: `Unpin ${it.title} from ${fmtDate(pin.date)}?`,
        apply: () => { unpinItem(it.id); return { result: json({ ok: true, id: it.id }), chip: `Unpinned ${it.title}` } } }
    }
    case 'skip_item': {
      const it = itemOf(env, inp.id), date = tripDate(inp.date, myDays(env))
      return { label: `Skip ${it.title} on ${fmtDate(date)}?`,
        apply: (e) => { skipOn(e, date, it.id); return { result: json({ ok: true, id: it.id, date }), chip: `Skipped ${it.title} on ${fmtDate(date)}` } } }
    }
    case 'set_pace': {
      const date = tripDate(inp.date, myDays(env))
      const pace = (['chill', 'normal', 'packed'] as Pace[]).find((p) => p === inp.pace)
      if (!pace) throw new Error('pace must be chill, normal or packed.')
      return { label: `Make ${fmtDate(date)} a ${pace} day?`,
        apply: () => { setPace(date, pace); return { result: json({ ok: true, date, pace }), chip: `${fmtDate(date)} is now ${pace}` } } }
    }
    case 'set_star': {
      const it = itemOf(env, inp.id)
      if (typeof inp.starred !== 'boolean') throw new Error('starred must be true or false.')
      const on = inp.starred
      return { label: `${on ? 'Star' : 'Unstar'} ${it.title}?`, apply: (e) => {
        const was = e.app.starred.has(it.id)
        if (was !== on) e.app.toggleStar(it.id)
        return { result: json({ ok: true, id: it.id, starred: on }), chip: `${on ? 'Starred' : 'Unstarred'} ${it.title}`, undo: { star: { id: it.id, on: was } } }
      } }
    }
    case 'add_custom_plan':
    case 'add_my_own_plan': {
      const ci = safeUrl(customInput(inp))
      // Validate now, so a bad call never shows a card; the city is that day's on your trip, whatever plan is on screen.
      ci.city = buildCustom(ci, undefined, myDays(env)).city
      const yours = name === 'add_my_own_plan' ? 'your plan on ' : ''
      return { label: `Add "${ci.title}" to ${yours}${when(ci.date, ci.start, ci.end)}?`, apply: () => {
        const item = addCustom(ci)
        return { result: json({ ok: true, id: item.id, title: item.title, date: ci.date, start: ci.start ?? undefined }),
          chip: `Added "${item.title}" to ${yours}${when(ci.date, ci.start)}`, undo: { removeCustom: item.id } }
      } }
    }
    case 'update_custom_plan': {
      const prev = customOf(env, inp.id)
      const ci = safeUrl(customInput(inp, prev, getOverrides().pin?.[prev.id]?.slot))
      ci.city = buildCustom(ci, prev.id, myDays(env)).city
      return { label: `Change "${prev.title}" to ${ci.title === prev.title ? '' : `"${ci.title}", `}${when(ci.date, ci.start, ci.end)}?`, apply: () => {
        const item = updateCustom(prev.id, ci)
        return { result: json({ ok: true, id: item.id, title: item.title, date: ci.date, start: ci.start ?? undefined }),
          chip: `Changed "${item.title}"`, undo: { restoreCustom: prev } }
      } }
    }
    case 'remove_custom_plan': {
      const it = customOf(env, inp.id)
      return { label: `Delete your plan "${it.title}"?`, apply: () => {
        const gone = removeCustom(it.id)
        return { result: json({ ok: true, id: it.id }), chip: `Deleted "${it.title}"`, undo: gone && { restoreCustom: gone } }
      } }
    }
    default: throw new Error(`Unknown tool ${name}.`)
  }
}

/** Apply a confirmed change and record what it touched, so Undo can take back exactly that. */
export async function applyChange(change: Change, env: ToolEnv): Promise<Applied> {
  const before = getOverrides()
  const done = await change.apply(env)
  const ov = diffOverrides(before, getOverrides())
  const undo = { ...done.undo, ...(Object.keys(ov).length ? { ov } : {}) }
  return { ...done, undo: Object.keys(undo).length ? undo : undefined } // nothing changed: no Undo button
}

export async function undoChange(u: Undo, env: ToolEnv) {
  if (u.going) await setGoing(u.going.id, env.app.user, u.going.on) // needs a connection; throws a readable error
  if (u.group) await removeFromGroup(u.group) // likewise
  if (u.removeCustom) removeCustom(u.removeCustom)
  if (u.restoreCustom) restoreCustom(u.restoreCustom) // its pin, if the change moved or dropped it, is in u.ov
  if (u.star && env.app.starred.has(u.star.id) !== u.star.on) env.app.toggleStar(u.star.id)
  if (u.ov) setOverrides(restoreOverrides(getOverrides(), u.ov))
}
