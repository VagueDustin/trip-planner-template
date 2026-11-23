import { useEffect, useRef } from 'preact/hooks'
import { useApp } from '../ctx'
import { CITY, DAYS, FLIGHTS, type TripDay } from '../data/trip'
import { WxChip } from '../components/WxChip'
import { TripCalendarButton } from '../components/ExternalLinks'
import { TripTbd } from '../components/TripEditor'
import { tagColor } from '../lib/tags'
import { currentDay, fmtDate, fmtMin, to12h } from '../lib/time'
import '../styles/today.css'

/** Consecutive days in the same city, in trip order. */
export function cityRuns(days: TripDay[]): TripDay[][] {
  const runs: TripDay[][] = []
  for (const d of days) {
    const last = runs[runs.length - 1]
    if (last && last[0].city === d.city) last.push(d)
    else runs.push([d])
  }
  return runs
}

const wd = (date: string) => new Date(date + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short' })
const md = (date: string) => fmtDate(date).replace(/^\w+, /, '')
/** "Oct 30 to Nov 11", or the one date of a one-day run. */
export const dateRange = (days: TripDay[]) => (days.length > 1 ? `${md(days[0].date)} to ${md(days.at(-1)!.date)}` : md(days[0].date))

/** The whole trip as a compact calendar grouped by city: a list on phones, a grid of day cards on laptops. */
export function DaysView() {
  const { plans, now, wide, weather, lens } = useApp()
  const today = currentDay(now)?.day.date
  const todayRef = useRef<HTMLAnchorElement>(null)
  const RUNS = cityRuns(DAYS)
  useEffect(() => { todayRef.current?.scrollIntoView({ block: 'center' }) }, [])

  return (
    <div class={wide ? 'days day-wide' : 'days'}>
      <span class="eyebrow">{lens.label}</span>
      <div class="page-head">
        <h1 class="page-title">All days</h1>
        <span class="muted">{dateRange(DAYS)} · {DAYS.length} days</span>
      </div>
      <TripTbd name={lens.name} link />
      {FLIGHTS.length > 0 && <TripCalendarButton />}
      {RUNS.map((run) => (
        <section class="dcal-city" style={{ '--city': `var(--city-${run[0].city})` }}>
          <h2 class="section">{CITY[run[0].city].name} <small>{dateRange(run)} · {run.length} {run.length === 1 ? 'day' : 'days'}</small></h2>
          <div class="dcal">
            {run.map((d) => {
              const items = plans.get(d.date)!.entries.filter((e) => e.kind === 'item')
              const cls = ['dcard', d.date === today && 'today', today && d.date < today && 'past'].filter(Boolean).join(' ')
              return (
                <a class={cls} href={d.date === today ? '#/' : `#/day/${d.date}`} ref={d.date === today ? todayRef : undefined}>
                  <span class="dc-date">
                    <span class="dc-wd">{wd(d.date)}</span>
                    <span class="dc-num num">{Number(d.date.slice(8))}</span>
                    <span class="dc-mon">{fmtDate(d.date).split(' ')[1]}</span>
                  </span>
                  <span class="dc-body">
                    {(d.date === today || d.note || weather.has(d.date)) && (
                      <span class="dc-top">
                        <span class="dc-note">{d.date === today && <span class="live-pill">Today</span>}{d.note && to12h(d.note)}</span>
                        <WxChip date={d.date} />
                      </span>
                    )}
                    <span class="dc-picks">
                      {items.length ? items.slice(0, 4).map((e) => (
                        <span class="pick" style={{ '--c': tagColor(e.item!.tags[0]) }}>{e.fixed && <b class="num">{fmtMin(e.start)} </b>}{e.label}</span>
                      )) : <span class="muted">Free day</span>}
                      {items.length > 4 && <span class="pick more">+{items.length - 4}</span>}
                    </span>
                  </span>
                </a>
              )
            })}
          </div>
        </section>
      ))}
    </div>
  )
}
