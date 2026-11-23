import { useApp } from '../ctx'
import { AIRPORT_CITY, AIRPORT_TZ, CITY, CITY_LANG, DAYS, displayName, FLIGHTS, GROUP, isPlaceholder, TRIP, tripFor, type Car, type Flight, type Stay, type TripDay } from '../data/trip'
import { DayStrip } from '../components/DayStrip'
import { Icon } from '../components/Icon'
import { ItemCard } from '../components/ItemCard'
import { AIRPORT_NAME, meOf, TripTbd } from '../components/TripEditor'
import { bookingList, useBookings, type Booking } from '../lib/bookings'
import { ownerName } from '../lib/lens'
import type { DayPlan } from '../lib/plan'
import { addDays, clockAt, fmtDate, instant } from '../lib/time'
import { BeforeYouFly } from './KitView'
import { cityRuns, dateRange } from './DaysView'
import { CheckInLine } from './DayView'
import { CHECK_IN } from '../data/checkin'
import '../styles/today.css'

/** Whole calendar days from today (on this device) to a date (YYYY-MM-DD). */
export function calendarDaysUntil(now: Date, date: string) {
  return Math.round((Date.parse(date + 'T00:00:00Z') - Date.parse(now.toLocaleDateString('en-CA') + 'T00:00:00Z')) / 86400000)
}

/** The local date a flight leaves on, at its airport. */
export const departDate = (f: Flight) => new Date(f.depart).toLocaleDateString('en-CA', { timeZone: AIRPORT_TZ[f.from] })

/** Whose flights are on screen: the owner's for the group plan and for anyone whose trip falls back to it, else the lens's person. */
export const flightsOwner = (flights: Flight[], lensName: string) => (flights === tripFor(GROUP).flights ? ownerName() : lensName)

/**
 * Where `now` stands on a trip: the flight home and whether it's under way, whether the trip is over
 * (that flight has landed, or the last day is done for someone who stays on, like Sam), and the days
 * to the first flight, or to the first day for someone whose flights aren't in yet.
 */
export function tripClock(now: Date, flights: Flight[], days: TripDay[]) {
  const legs = [...flights].sort((a, b) => Date.parse(a.depart) - Date.parse(b.depart))
  const first = legs.at(0), last = legs.at(-1), lastDay = days.at(-1)!
  const home = last && AIRPORT_CITY[last.from] && !AIRPORT_CITY[last.to] ? last : undefined
  const end = home ? Date.parse(home.arrive) : instant(lastDay.date, lastDay.free[1], lastDay.city).getTime()
  const t = now.getTime()
  // A placeholder (Sam's TBD) still starts the countdown, but its made-up times get no boarding pass.
  return { passes: legs.filter((f) => !isPlaceholder(f)), home, first, flyingHome: !!home && t >= Date.parse(home.depart) && t < end, after: t >= end,
    daysLeft: calendarDaysUntil(now, first ? departDate(first) : days[0].date) }
}

/** The first day each idea is planned on. */
export function firstPlanned(plans: Map<string, DayPlan>): Map<string, string> {
  const out = new Map<string, string>()
  for (const [date, p] of plans) for (const e of p.entries) if (e.item && !out.has(e.item.id)) out.set(e.item.id, date)
  return out
}

/** Required bookings not yet made that you need within `days`: planned by then, or the last chance to go is by then. */
export function bookSoon(list: Booking[], planned: Map<string, string>, today: string, days = 7) {
  const limit = addDays(today, days)
  return list.filter((b) => !b.booked && b.item.booking === 'required' && (planned.get(b.item.id) ?? b.last) <= limit)
}

const airport = (code: string) => AIRPORT_NAME[code] ?? code
const day = (iso: string, code: string) => new Date(iso).toLocaleDateString('en-US', { timeZone: AIRPORT_TZ[code], weekday: 'short', month: 'short', day: 'numeric' })
const time = (iso: string, code: string) => clockAt(iso, AIRPORT_TZ[code])
const length = (f: Flight) => {
  const m = (Date.parse(f.arrive) - Date.parse(f.depart)) / 60000
  return `${Math.floor(m / 60)}h ${m % 60}m`
}

function Pass({ f, flown }: { f: Flight; flown: boolean }) {
  return (
    <li class={flown ? 'pass flown' : 'pass'}>
      <div class="pass-main">
        <div class="pass-top"><span class="eyebrow">{f.airline}</span><span class="pass-code num">{f.code}</span></div>
        <div class="pass-route">
          <span class="pass-ap"><b class="num">{f.from}</b><span>{airport(f.from)}</span></span>
          <span class="pass-line" aria-label={`flight time ${length(f)}`}><Icon name="plane" size={18} /><small class="num">{length(f)}</small></span>
          <span class="pass-ap to"><b class="num">{f.to}</b><span>{airport(f.to)}</span></span>
        </div>
        <div class="pass-times">
          <span>{day(f.depart, f.from)} <b class="num">{time(f.depart, f.from)}</b></span>
          <span>{day(f.arrive, f.to)} <b class="num">{time(f.arrive, f.to)}</b></span>
        </div>
      </div>
      {(f.note || f.confirmation || CHECK_IN[f.id]) && (
        <div class="pass-stub">
          {f.note && <span>{f.note}</span>}
          {f.confirmation && <span>Confirmation <b class="num">{f.confirmation}</b></span>}
          {!flown && <CheckInLine f={f} />}
        </div>
      )}
    </li>
  )
}

/** A rental car as a pass: when to pick it up and drop it off, where, and for the owner the confirmation. */
function CarPass({ c, over }: { c: Car; over: boolean }) {
  return (
    <li class={over ? 'pass flown' : 'pass'}>
      <div class="pass-main">
        <div class="pass-top"><span class="eyebrow">{c.company} · {CITY[c.city].name}</span></div>
        <strong class="pass-stay">{c.car}</strong>
        <div class="pass-times">
          <span>Pick up {day(c.pickup, c.airport)} <b class="num">{time(c.pickup, c.airport)}</b></span>
          <span>Return {day(c.dropoff, c.airport)} <b class="num">{time(c.dropoff, c.airport)}</b></span>
        </div>
      </div>
      <div class="pass-stub">
        <span>{c.place}, {c.address}</span>
        {c.phone && <span class="num">{c.phone}</span>}
        {c.note && <span>{c.note}</span>}
        {c.confirmation && <span>Confirmation <b class="num">{c.confirmation}</b></span>}
      </div>
    </li>
  )
}

/** A stay as a pass like the flights: the dates, the address for a taxi and, for those it's shared with, the confirmation. */
function StayPass({ s, over }: { s: Stay; over: boolean }) {
  const nights = Math.round((Date.parse(s.check_out) - Date.parse(s.check_in)) / 864e5)
  return (
    <li class={over ? 'pass flown' : 'pass'}>
      <div class="pass-main">
        <div class="pass-top"><span class="eyebrow">{CITY[s.city].name} · {nights} {nights === 1 ? 'night' : 'nights'}</span></div>
        <strong class="pass-stay">{s.name ?? s.label}</strong>
        <div class="pass-times">
          <span>Check in <b>{fmtDate(s.check_in)}</b></span>
          <span>Check out <b>{fmtDate(s.check_out)}</b></span>
        </div>
      </div>
      {(s.address_local || s.phone || s.confirmation) && (
        <div class="pass-stub">
          {s.address_local && <span lang={CITY_LANG[s.city]}>{s.address_local}</span>}
          {s.phone && <span class="num">{s.phone}</span>}
          {s.confirmation && <span>Confirmation <b class="num">{s.confirmation}</b></span>}
        </div>
      )}
    </li>
  )
}

/** Shown before the trip starts and after it ends, in place of the live day. Follows whose plan is on screen. */
export function PreTrip() {
  const { now, canEdit, user, items, plans, wide, lens } = useApp()
  const [marks] = useBookings()
  const RUNS = cityRuns(DAYS)
  const { passes, home, first, flyingHome, after, daysLeft } = tripClock(now, FLIGHTS, DAYS)
  const who = flightsOwner(FLIGHTS, lens.name)
  const yours = who === meOf(canEdit, user)
  const flies = yours ? 'You fly' : `${displayName(who)} flies`
  const today = now.toLocaleDateString('en-CA')
  const stays = [...TRIP.stays].sort((a, b) => a.check_in.localeCompare(b.check_in))
  const cars = TRIP.cars ?? []

  // Only the cities on this trip: Jordan and Riley have nothing to book in Honolulu.
  const toBook = bookingList(items.filter((i) => RUNS.some((r) => r[0].city === i.city)), marks).filter((b) => b.item.booking === 'required' && !b.booked)
  const planned = firstPlanned(plans)
  const soon = bookSoon(toBook, planned, now.toLocaleDateString('en-CA'))

  return (
    <div class={wide ? 'pretrip day-wide' : 'pretrip'}>
      <section class="countdown cut">
        <div class="eyebrow">{after ? 'Trip complete' : flyingHome ? `${home!.code} to ${airport(home!.to)}` : lens.mine ? 'Countdown' : lens.label}</div>
        <h1>{after ? 'Welcome home' : flyingHome ? 'Heading home'
          : daysLeft === 0 ? (first ? `${flies} today` : 'Day 1 is today') : daysLeft === 1 ? (first ? `${flies} tomorrow` : 'Day 1 is tomorrow')
          : <><span class="cd-num num">{daysLeft}</span> days to go</>}</h1>
        {!after && !flyingHome && first && (
          <p class="cd-first"><Icon name="plane" size={16} />{isPlaceholder(first) ? <>Flight from {airport(first.from)} {day(first.depart, first.from)}, details to come</>
            : <>{first.code} leaves {airport(first.from)} {day(first.depart, first.from)}, <b class="num">{time(first.depart, first.from)}</b></>}</p>
        )}
        <div class="cd-cities">
          {RUNS.map((run) => (
            <span class="cd-city" style={{ '--city': `var(--city-${run[0].city})` }}>{CITY[run[0].city].name} <b class="num">{run.length}</b></span>
          ))}
          <span class="muted">{dateRange(DAYS)}, {DAYS[0].date.slice(0, 4)}</span>
        </div>
        <div class="actions">
          <a class="btn primary" href={`#/day/${DAYS[0].date}`}>Preview day 1</a>
          <a class="btn" href="#/days">All days</a>
          <a class="btn" href="#/kit">Travel kit</a>
        </div>
      </section>

      <DayStrip />

      <div class="pt-cols">
        <section>
          <h2 class="section">{yours ? 'Your flights' : `${displayName(who)}'s flights`}</h2>
          <TripTbd name={lens.name} link />
          {/* .flights is how the e2e login test checks who sees the confirmation codes */}
          {passes.length > 0 && <ul class="passes flights">{passes.map((f) => <Pass f={f} flown={now.getTime() >= Date.parse(f.arrive)} />)}</ul>}
          {stays.length > 0 && <>
            <h2 class="section">{yours ? 'Your stays' : `${displayName(who)}'s stays`}</h2>
            <ul class="passes stays">{stays.map((s) => <StayPass s={s} over={s.check_out < today} />)}</ul>
          </>}
          {cars.length > 0 && <>
            <h2 class="section">{yours ? 'Your car' : `${displayName(who)}'s car`}</h2>
            <ul class="passes stays">{cars.map((c) => <CarPass c={c} over={now.getTime() >= Date.parse(c.dropoff)} />)}</ul>
          </>}
        </section>

        {!after && !flyingHome && (
          <div>
            <section>
              <h2 class="section">Book soon <small>{soon.length} of {toBook.length} still to book</small></h2>
              {soon.length
                ? <div class="cards">{soon.map((b) => <ItemCard item={b.item} aside={planned.has(b.item.id) ? fmtDate(planned.get(b.item.id)!) : `by ${fmtDate(b.last)}`} />)}</div>
                : <p class="empty">Nothing required in the next week.</p>}
              <a class="btn wide" href="#/kit?section=bookings"><Icon name="ticket" size={18} />All bookings{toBook.length > soon.length ? ` (${toBook.length - soon.length} more later)` : ''}</a>
            </section>
            <BeforeYouFly />
          </div>
        )}
      </div>
    </div>
  )
}
