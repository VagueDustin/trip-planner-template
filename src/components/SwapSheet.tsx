// Swap a timeline stop for something else that fits the same slot: nearby, on today, or the best
// other fits. Picking one skips the stop that day and plans the new one in its place (lib/overrides.ts).
import { useEffect, useRef, useState } from 'preact/hooks'
import { createPortal } from 'preact/compat'
import { useApp } from '../ctx'
import { swapFor, swapSlot, undoable, useOverrides } from '../lib/overrides'
import { SLOT_LABEL, WALK_KM, windowOn, type DayPlan, type Entry } from '../lib/plan'
import { slotOf, swapOptions, type SwapOption } from '../lib/swap'
import { tagColor } from '../lib/tags'
import { fmtMin, to12h } from '../lib/time'
import { Icon } from './Icon'
import { Badges, shortPrice, Tags } from './ItemCard'
import { toast } from './Toast'
import '../styles/sheet.css'

type Tab = 'near' | 'today' | 'best'
const TABS: [Tab, string][] = [['near', 'Nearby'], ['today', 'On today'], ['best', 'Best fits']]

const away = (m: number) => (m < 950 ? `${Math.round(m / 50) * 50} m` : `${(m / 1000).toFixed(1)} km`)
// The first sentence, for a one-line idea of the place.
const gist = (s?: string | null) => (s ? s.split(/(?<=[.!?])\s/)[0] : '')

function Option({ o, at, date, pick, info }: { o: SwapOption; at: number; date: string; pick: () => void; info: () => void }) {
  const it = o.item, w = windowOn(it, date, at)
  const sub = [it.area, o.m !== null && (o.m <= WALK_KM * 1000 ? `${away(o.m)}, ${Math.max(1, Math.round(o.m / 75))} min walk` : `${away(o.m)} away`),
    w && w.close !== Infinity && `until ${fmtMin(w.close)}`, shortPrice(it.price)].filter(Boolean).join(' · ')
  return (
    <li class="swap-opt" style={{ '--c': tagColor(it.tags[0]) }}>
      <button class="swap-pick" onClick={pick} aria-label={`Swap to ${it.title}`}>
        <span class="card-title">{it.title}</span>
        {sub && <span class="card-sub">{sub}</span>}
        {(it.do || it.summary) && <span class="swap-gist">{to12h(gist(it.do) || gist(it.summary))}</span>}
        <span class="card-meta"><Tags tags={it.tags} /><Badges item={it} /></span>
      </button>
      <button class="icon-btn swap-info" onClick={info} aria-label={`About ${it.title}`}><Icon name="info" size={18} /></button>
    </li>
  )
}

export function SwapSheet({ plan, entry, onClose }: { plan: DayPlan; entry: Entry; onClose: () => void }) {
  const { openItem } = useApp()
  const ref = useRef<HTMLDivElement>(null)
  const ov = useOverrides()
  // An idea already put on another day would move from there: leave it out.
  const opts = swapOptions(plan, entry, (id) => !!ov.pin?.[id] && ov.pin[id].date !== plan.day.date)
  const [tab, setTab] = useState<Tab>(opts.near.length ? 'near' : opts.today.length ? 'today' : 'best')
  const cur = entry.item!, date = plan.day.date, slot = slotOf(entry)

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    ref.current?.focus()
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
    addEventListener('keydown', key, true)
    const wasLocked = document.body.classList.contains('locked')
    document.body.classList.add('locked')
    return () => { removeEventListener('keydown', key, true); if (!wasLocked) document.body.classList.remove('locked'); opener?.focus?.() }
  }, [])

  const pick = (o: SwapOption) => {
    onClose()
    toast(`Swapped ${cur.title} for ${o.item.title}`, { label: 'Undo', run: undoable(() => swapFor(date, cur.id, o.item.id, slot)) })
  }
  // The planner's own next choice, as the old Swap button did; only for a stop it picked itself.
  const auto = entry.slot && !entry.pinned && !entry.fixed ? () => {
    onClose()
    toast(`Swapped ${cur.title}`, { label: 'Undo', run: undoable(() => swapSlot(date, entry.slot!)) })
  } : undefined
  const list = opts[tab]

  return createPortal(
    <div class="sheet-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div class="sheet swap-sheet" role="dialog" aria-modal="true" aria-labelledby="swap-heading" tabIndex={-1} ref={ref}>
        <div class="sheet-grip" aria-hidden="true" />
        <header class="swap-head">
          <div>
            <p class="eyebrow">{SLOT_LABEL[slot]} · ~{fmtMin(entry.start)}</p>
            <h2 id="swap-heading">Swap {cur.title}</h2>
          </div>
          <button class="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" /></button>
        </header>
        <div class="seg" role="tablist" aria-label="Show">
          {TABS.map(([t, label]) => (
            <button role="tab" class={tab === t ? 'on' : ''} aria-selected={tab === t} onClick={() => setTab(t)}>{label} <small class="num">{opts[t].length}</small></button>
          ))}
        </div>
        <p class="muted swap-note">{tab === 'near' ? `Open then and within 2 km of ${cur.title}.` : tab === 'today' ? 'Events and limited runs on this day.' : 'The best other ideas for this time, anywhere in town.'}</p>
        {list.length ? (
          <ul class="swap-list">{list.map((o) => <Option o={o} at={entry.start} date={date} pick={() => pick(o)} info={() => { onClose(); openItem(o.item.id) }} />)}</ul>
        ) : <p class="empty">Nothing else fits here at this time. Try another tab.</p>}
        {auto && <button class="btn wide" onClick={auto}><Icon name="refresh" size={18} />Let the planner pick the next best</button>}
      </div>
    </div>,
    document.body,
  )
}
