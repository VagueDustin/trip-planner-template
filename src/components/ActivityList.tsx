// Recent changes to the plan (useActivity in lib/social.ts), newest first; `date` keeps one day's.
// Kit shows them all; the day view shows that day's, `compact`.
import { dayIndex } from '../data/trip'
import { useActivity, type Activity } from '../lib/social'
import { Icon } from './Icon'
import { ago } from './Suggestions'
import '../styles/kit.css'

const ICON: Record<Activity['kind'], string> = { plan: 'calendar', requests: 'chat', rsvp: 'users' }

/** The newest `limit` changes (on `date` when given), newest first. The server keeps them newest last. */
export const recentChanges = (all: Activity[], date?: string, limit = 30) => all.filter((a) => !date || a.date === date).slice(-limit).reverse()

/** Where a change links: its day, when that day is on the trip on screen (not Jordan looking at a Honolulu change) and isn't the one you're on. */
export const dayLink = (a: Activity, date?: string) => (a.date && a.date !== date && dayIndex(a.date) >= 0 ? `#/day/${a.date}` : undefined)

export function ActivityList({ date, limit, compact }: { date?: string; limit?: number; compact?: boolean }) {
  const list = recentChanges(useActivity(), date, limit ?? (compact ? 5 : 30))
  if (!list.length) return compact ? null : <p class="empty">Nothing yet. When someone changes the plan, it shows up here.</p>
  const rows = (
    <ul class="act-list">
      {list.map((a) => {
        const body = <>
          <Icon name={ICON[a.kind] ?? 'info'} size={18} />
          <span class="act-body">
            <span class="act-text">{a.text}</span>
            <span class="act-meta">{ago(a.at)}</span>
          </span>
        </>
        const href = dayLink(a, date)
        return <li key={a.id}>{href
          ? <a class="act-row" href={href}>{body}<Icon name="right" size={16} /></a>
          : <div class="act-row">{body}</div>}</li>
      })}
    </ul>
  )
  return compact ? <section class="panel act-compact" aria-label="Recent changes"><h2 class="eyebrow">Recent changes</h2>{rows}</section> : rows
}
