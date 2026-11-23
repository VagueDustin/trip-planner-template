import { useApp } from '../ctx'
import { GROUP, HISTORY_LABEL, displayName } from '../data/trip'
import type { Item } from '../data/types'
import { useBookings } from '../lib/bookings'
import { convert, HOME_CUR, type Cur } from '../lib/currency'
import { readCustom } from '../lib/custom'
import { currentLens, layerOf, ownerName } from '../lib/lens'
import { useRsvp } from '../lib/social'
import { tagColor, tagLabel } from '../lib/tags'
import { fmtDate, fmtMin, toMin } from '../lib/time'
import { Icon } from './Icon'
import '../styles/sheet.css'

/** The owner's name on screen: the group plan is theirs. */
/** The owner's first name, for "Suggested to ..." and the like. */
export const OWNER = displayName(GROUP)

/** A person's name as the app shows it. */
export const nameOf = (name: string) => (name === ownerName() ? OWNER : displayName(name))

/**
 * Whose a custom plan is: the friend who added it to the group plan, else the person whose own plan
 * on screen it is in, else the owner's (the group plan's).
 */
export function planOwner(item: Item): string {
  if (item.by) return item.by
  const l = currentLens()
  const own = l.group ? [] : l.mine ? readCustom() : ((layerOf(l.name).custom ?? []) as Partial<Item>[])
  return own.some((c) => c?.id === item.id) ? l.name : ownerName()
}

/** "Your plan", "Alex's plan", "Jordan's plan" */
export const planLabel = (item: Item, me: string) => {
  const who = planOwner(item)
  return who === me ? 'Your plan' : `${nameOf(who)}'s plan`
}

export interface Price { cur: Cur; min: number; max?: number; text: string }

// A bare $ is home's when home uses dollars, else US dollars.
const SIGN: Record<string, Cur> = { '¥': 'JPY', '￥': 'JPY', '₩': 'KRW', '€': 'EUR', '£': 'GBP', $: /^[A-Z]{2}D$/.test(HOME_CUR) ? HOME_CUR : 'USD' }
const HOME_SIGN = Object.keys(SIGN).find((s) => SIGN[s] === HOME_CUR) ?? `${HOME_CUR} `
// The first amount with its currency sign, plus the top of a range right after it ("¥1,500-2,500", "US$16-34").
const AMOUNT = /(?:US)?([¥￥₩€£$])\s?(\d[\d,]*(?:\.\d+)?)(?:\s?-\s?(?:US)?[¥￥₩€£$]?\s?(\d[\d,]*(?:\.\d+)?))?/

/** The first price in a research price text ("About ¥3,800 for 1 hour"), or null when it has none. */
export function parsePrice(text?: string | null): Price | null {
  const m = text?.match(AMOUNT)
  if (!m) return null
  const num = (s: string) => Number(s.replace(/,/g, ''))
  const min = num(m[2]), max = m[3] ? num(m[3]) : 0
  return { cur: SIGN[m[1]], min, ...(max > min ? { max } : {}), text: m[0].trim() }
}

/** A few characters for a card: "Free", the first amount, or the whole text when it is short anyway. */
export function shortPrice(text?: string | null): string | null {
  if (!text) return null
  if (/^free\b/i.test(text)) return 'Free'
  return parsePrice(text)?.text ?? (text.length <= 20 ? text : null)
}

/** "≈ $26" or "≈ $10-17" in home's currency, whole units; null for prices already in it or with no rate. */
export function usdApprox(p: Price | null, rates: Record<string, unknown>): string | null {
  if (!p || p.cur === HOME_CUR || !Number.isFinite(convert(1, p.cur, HOME_CUR, rates))) return null
  const usd = (n: number) => Math.max(1, Math.round(convert(n, p.cur, HOME_CUR, rates)))
  const lo = usd(p.min), hi = p.max ? usd(p.max) : lo
  return `≈ ${HOME_SIGN}${lo}${hi > lo ? `-${hi}` : ''}`
}

/** "7:30 PM" or "7:30 PM-9 PM" from a dated entry; times past midnight show as the clock reads ("25:30" is 1:30 AM). */
export const timeRange = (d: Pick<Item['dates'][number], 'start' | 'end'>) =>
  d.start ? fmtMin(toMin(d.start)) + (d.end ? `-${fmtMin(toMin(d.end))}` : '') : ''

export function Badges({ item }: { item: Item }) {
  const { visitedOn, starred, done, user } = useApp()
  const [marks] = useBookings()
  const going = useRsvp()[item.id] ?? []
  const been = visitedOn.get(item.id)
  return (
    <span class="badges">
      {item.custom && <span class="badge mine">{planLabel(item, user || ownerName())}</span>}
      {starred.has(item.id) && <span class="badge star" title="Starred"><Icon name="star" size={12} /><span class="sr-only">Starred</span></span>}
      {done.has(item.id) && <span class="badge done">Done</span>}
      {going.length > 0 && (
        <span class="badge going" title={`In: ${going.join(', ')}`}>
          <Icon name="users" size={12} />{going.length}<span class="sr-only"> going</span>
        </span>
      )}
      {marks[item.id]?.booked
        ? <span class="badge done"><Icon name="check" size={12} />Booked</span>
        : item.booking === 'required' && <span class="badge book">Book ahead</span>}
      {!item.custom && item.dates.length > 0 && item.kind === 'event' && <span class="badge event">Event</span>}
      {been && <span class="badge visited" title={`Photos here on ${been.map((d) => fmtDate(d)).join(', ')}`}>Been {HISTORY_LABEL || 'before'}</span>}
      {item.confidence !== 'verified' && <span class={`badge conf-${item.confidence}`}>{item.confidence === 'likely' ? 'Check dates' : 'Unverified'}</span>}
    </span>
  )
}

export function Tags({ tags, max = 3 }: { tags: string[]; max?: number }) {
  return (
    <span class="tags">
      {tags.slice(0, max).map((t) => <span class="tag" style={{ '--c': tagColor(t) }}>{tagLabel(t)}</span>)}
    </span>
  )
}

export function ItemCard({ item, aside }: { item: Item; aside?: preact.ComponentChildren }) {
  const { openItem } = useApp()
  // Your own plans say when; ideas say where and roughly what it costs.
  const d = item.custom ? item.dates[0] : undefined
  const sub = (d ? [fmtDate(d.date), timeRange(d), item.area] : [item.area, shortPrice(item.price)]).filter(Boolean).join(' · ')
  return (
    <button class="card" onClick={() => openItem(item.id)} style={{ '--c': tagColor(item.tags[0]) }}>
      <span class="card-body">
        <span class="card-title">{item.title}</span>
        {sub && <span class="card-sub">{sub}</span>}
        <span class="card-meta"><Tags tags={item.tags} /><Badges item={item} /></span>
      </span>
      {aside && <span class="card-aside">{aside}</span>}
    </button>
  )
}
