import { useLayoutEffect, useMemo, useRef } from 'preact/hooks'
import { useApp } from '../ctx'
import { CITY, DAYS, type TripDay } from '../data/trip'
import { currentDay, fmtDate } from '../lib/time'
import { Icon } from './Icon'
import { wxIcon } from './WxChip'

// Labels only change with whose trip is on screen, so they're worked out once per trip rather than on every clock tick.
const cells = (days: TripDay[]) => days.map((d, i) => ({
  ...d,
  wd: new Date(d.date + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short' }),
  num: Number(d.date.slice(8)),
  first: i === 0 || days[i - 1].city !== d.city,
}))

/** All trip days in one scrolling row (city colour, forecast glyph, today marked) to jump between days. */
export function DayStrip({ date }: { date?: string }) {
  const { now, weather } = useApp()
  const today = currentDay(now)?.day.date
  const ref = useRef<HTMLElement>(null)
  const CELLS = useMemo(() => cells(DAYS), [DAYS])

  // Centre the open day without scrolling the page (scrollIntoView would move it vertically too).
  useLayoutEffect(() => {
    const strip = ref.current
    const cell = strip?.querySelector<HTMLElement>('[aria-current]')
    if (strip && cell) strip.scrollLeft = cell.offsetLeft - (strip.clientWidth - cell.offsetWidth) / 2
  }, [date])

  return (
    <nav class="dstrip" aria-label="Trip days" ref={ref}>
      {CELLS.map((d) => {
        const w = weather.get(d.date)
        const cls = ['ds-day', d.first && 'ds-first', d.date === today && 'today', today && d.date < today && 'past'].filter(Boolean).join(' ')
        return (
          <a class={cls} href={d.date === today ? '#/' : `#/day/${d.date}`} aria-current={d.date === date ? 'date' : undefined}
            style={{ '--city': `var(--city-${d.city})` }}
            aria-label={`${fmtDate(d.date, 'long')}, ${CITY[d.city].name}${d.date === today ? ', today' : ''}`}>
            {d.first && <span class="ds-city" aria-hidden="true">{CITY[d.city].name}</span>}
            <span class="ds-wd">{d.date === today ? 'Today' : d.wd}</span>
            <span class="ds-num num">{d.num}</span>
            <span class="ds-wx">{w && <Icon name={wxIcon(w.code)} size={14} />}</span>
          </a>
        )
      })}
    </nav>
  )
}
