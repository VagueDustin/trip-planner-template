// Whose plan is on screen (lib/lens.ts) and who's where that day: with the group, on their own plan,
// or in another city. Each person is a button that shows their plan. LensLine says what the plan on
// screen is: on your own, how far it is from the group's, with a way back.
import { useApp } from '../ctx'
import { CITY, displayName, type TripDay } from '../data/trip'
import type { City } from '../data/types'
import { readCustom, removeCustom, restoreCustom } from '../lib/custom'
import { changesOn, diffOverrides, restoreOverrides, withoutDay } from '../lib/edits'
import { GROUP_LENS, layerOf, ownerName, team, tripOf } from '../lib/lens'
import { getOverrides, groupOverrides, setOverrides, useMyOverrides } from '../lib/overrides'
import type { Overrides } from '../lib/plan'
import { Icon } from './Icon'
import { nameOf } from './ItemCard'
import { toast } from './Toast'
import '../styles/today.css'

export { changesOn } // in lib/edits.ts: none means the planner (lib/together.ts) can follow the group's day, if your free time and stay match it too

export type Where = { kind: 'group' } | { kind: 'own'; n: number } | { kind: 'away'; city: City } | { kind: 'off' }

/** Where someone is on a day: not on the trip, in another city than the group, or with it on the group plan or their own. */
export function whereOn(day: TripDay | undefined, groupDay: TripDay | undefined, changes: number): Where {
  if (!day) return { kind: 'off' }
  if (day.city !== groupDay?.city) return { kind: 'away', city: day.city }
  return changes ? { kind: 'own', n: changes } : { kind: 'group' }
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

export const whereText = (w: Where) =>
  w.kind === 'group' ? 'with the group' : w.kind === 'own' ? `own plan (${plural(w.n, 'change')})` : w.kind === 'away' ? `in ${CITY[w.city].name}` : 'not on the trip'

/**
 * Back to the group plan for a day: your swaps, skips, pins, pace and own plans there go, with Undo.
 * Own plans go too because, unpinned, a timed one stays on the timeline at its own time.
 */
export function backToGroup(date: string) {
  const before = getOverrides()
  const gone = readCustom().filter((i) => i.dates[0]?.date === date).map((i) => removeCustom(i.id)!)
  const o = withoutDay(before, date)
  setOverrides({ ...o, pace: Object.fromEntries(Object.entries(o.pace ?? {}).filter(([d]) => d !== date)) })
  // Undo takes back only the keys this touched, so edits that synced in meanwhile stay.
  const touched = diffOverrides(before, getOverrides())
  toast('Back to the group plan', { label: 'Undo', run: () => {
    gone.forEach(restoreCustom) // their pins, if they had any, are in `touched`
    setOverrides(restoreOverrides(getOverrides(), touched))
  } })
}

/** Where each person is on a day; `mine` is the signed-in person's own edits (the server's copy can lag). */
function whereAll(date: string, user: string, mine: Overrides) {
  const owner = ownerName(), group = groupOverrides()
  const groupDay = tripOf(owner).days.find((d) => d.date === date)
  const where = (name: string): Where => name === owner ? whereOn(groupDay, groupDay, 0)
    : whereOn(tripOf(name).days.find((d) => d.date === date), groupDay, changesOn(name === user ? mine : layerOf(name)['plan-overrides'], date, group))
  return { where, groupDay, group }
}

interface Tile { id: string; title: string; short: string; sub: string }

/** `live`: on the live home, which shows the live day of whoever's plan is on screen. */
export function LensBar({ date, live }: { date: string; live?: boolean }) {
  const { lens, setLens, user } = useApp()
  const mine = useMyOverrides() // also re-renders when anyone's edits arrive from the server
  const people = team()
  if (people.length < 2) return null // nobody else to look at (and `npm run dev`)

  const { where, groupDay } = whereAll(date, user, mine)
  const friends = people.filter((p) => p.role !== 'owner')
  const me = friends.find((p) => p.name === user)
  const together = people.filter((p) => where(p.name).kind === 'group').length
  const tiles: Tile[] = [
    { id: GROUP_LENS, title: 'Group plan', short: 'Group', sub: !groupDay ? 'not on the trip' : together === 1 ? '1 person' : `${together} people` },
    ...(me ? [{ id: me.name, title: 'Your plan', short: 'You', sub: whereText(where(me.name)) }] : []),
    ...friends.filter((p) => p !== me).map((p) => ({ id: p.name, title: `${nameOf(p.name)}'s plan`, short: nameOf(p.name), sub: whereText(where(p.name)) })),
  ]
  // Someone not on the trip today has no live day, so the home would show their pre-trip page, without
  // this bar: open this date's day page instead, where the bar stays.
  const pick = (id: string) => {
    if (live && (id === GROUP_LENS ? !groupDay : where(id).kind === 'off')) location.hash = `#/day/${date}`
    setLens(id)
  }

  return (
    <div class="lensbar" role="group" aria-label="Whose plan">
      {tiles.map((t) => (
        <button class={t.id === lens.id ? 'lens on' : 'lens'} aria-pressed={t.id === lens.id} onClick={() => pick(t.id)}>
          <span class="lens-name"><span class="lens-long">{t.title}</span><span class="lens-short" aria-hidden="true">{t.short}</span></span>
          <small>{t.sub}</small>
        </button>
      ))}
    </div>
  )
}

/** What the plan on screen is: following the group's, your own with N changes (and Back), or someone else's to look at. */
export function LensLine({ date, today }: { date: string; today: boolean }) {
  const { lens, user } = useApp()
  const mine = useMyOverrides()
  if (team().length < 2 || (lens.group && lens.mine)) return null // the owner on the group plan: nothing to say

  const own = lens.mine
  const { where, group } = whereAll(date, user, mine)
  const when = today ? 'today' : 'this day'
  const n = own ? changesOn(mine, date, group) : 0
  const line = own ? (n ? `Your own plan ${when}: ${plural(n, 'change')}` : where(lens.name).kind === 'away' ? `Not with the group ${when}` : 'Following the group plan')
    : lens.group ? 'The group plan. You can add ideas to it.'
    : `View only: this is ${displayName(lens.name)}'s own plan.`
  return (
    <p class="lens-line">
      <Icon name={own ? 'users' : lens.group ? 'plus' : 'info'} size={15} /><span>{line}</span>
      {n > 0 && <button class="btn sm ghost" onClick={() => backToGroup(date)}><Icon name="undo" size={16} />Back to the group plan</button>}
    </p>
  )
}
