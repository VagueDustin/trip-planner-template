// Suggestions from friends to the owner (lib/social.ts). They need a connection; failures show in a toast.
import { useState } from 'preact/hooks'
import { useApp } from '../ctx'
import { ownerName, tripOf } from '../lib/lens'
import { dismissSuggestion, suggest, useSuggestions, type Suggestion } from '../lib/social'
import { fmtDate } from '../lib/time'
import { AddPlanForm, dayLabel } from './AddPlan'
import { Icon } from './Icon'
import { OWNER } from './ItemCard'
import { toast } from './Toast'
import '../styles/plan.css'

/** "5 min ago", "3 h ago", then the date. */
export function ago(iso: string, now = Date.now()): string {
  const min = Math.round((now - Date.parse(iso)) / 60000)
  if (!(min >= 0)) return '' // unreadable or from a fast clock
  return min < 60 ? `${Math.max(min, 1)} min ago` : min < 1440 ? `${Math.round(min / 60)} h ago` : fmtDate(iso.slice(0, 10))
}

const fail = (e: unknown) => toast((e as Error).message)

/**
 * Owner: friends' suggestions with Plan it / Dismiss. Viewer: a "Suggest something" box (for a day of
 * the group plan, `date` to start on) and their own suggestions.
 */
export function SuggestionsPanel({ compact, date }: { compact?: boolean; date?: string }) {
  const { canEdit, user, byId, openItem } = useApp()
  const all = useSuggestions()
  const [planning, setPlanning] = useState<Suggestion | null>(null)
  const [text, setText] = useState('')
  const days = tripOf(ownerName()).days // suggestions are for the group plan
  const [day, setDay] = useState(days.some((d) => d.date === date) ? date! : '')
  const [busy, setBusy] = useState(false)
  const list = (canEdit ? all : all.filter((s) => s.by === (user || 'me'))).slice().sort((a, b) => b.at.localeCompare(a.at))
  if (canEdit && compact && !list.length) return null

  const send = (e: Event) => {
    e.preventDefault()
    if (!text.trim()) return
    setBusy(true)
    suggest(text, user, undefined, day || undefined).then(() => { setText(''); toast(`Sent to ${OWNER}`) }).catch(fail).finally(() => setBusy(false))
  }
  const heading = canEdit ? 'From friends' : `Suggest something to ${OWNER}`
  const prefill = (s: Suggestion) => {
    const idea = s.itemId ? byId.get(s.itemId) : undefined
    return { title: (idea?.title ?? s.text).slice(0, 120), note: `${s.by} suggested: ${s.text}`, area: idea?.area ?? null, lat: idea?.lat, lon: idea?.lon, date: s.date }
  }

  return (
    <section class={compact ? 'sugg panel' : 'sugg'} aria-labelledby="sugg-heading">
      <h2 id="sugg-heading" class={compact ? 'eyebrow' : 'section'}>
        <Icon name={canEdit ? 'users' : 'chat'} size={compact ? 14 : 16} />{heading}{canEdit && list.length > 0 && <small>{list.length}</small>}
      </h2>

      {!canEdit && (
        <form class="sugg-form" onSubmit={send}>
          <label class="sr-only" for="sugg-text">Your suggestion</label>
          <textarea id="sugg-text" class="input" rows={2} maxLength={2000} value={text} placeholder="Karaoke in Shibuya on Friday night?"
            onInput={(e) => setText(e.currentTarget.value)} />
          <select class="input" value={day} onChange={(e) => setDay(e.currentTarget.value)} aria-label="For which day">
            <option value="">Any day</option>
            {days.map((d) => <option value={d.date}>{dayLabel(d.date)}</option>)}
          </select>
          <button class="btn primary" disabled={busy || !text.trim()}><Icon name="send" size={18} />Send</button>
        </form>
      )}

      {list.length > 0 && (
        <ul class="sugg-list">
          {list.map((s) => {
            const idea = s.itemId ? byId.get(s.itemId) : undefined
            return (
              <li class="sugg-item" key={s.id}>
                <p class="sugg-meta">{canEdit ? <strong>{s.by}</strong> : 'You'}{s.date && <span>for {dayLabel(s.date)}</span>}<span>{ago(s.at)}</span></p>
                {s.text !== idea?.title && <p class="sugg-text">{s.text}</p>}
                {idea && <button class="chip" onClick={() => openItem(idea.id)}><Icon name="pin" size={14} />{idea.title}</button>}
                <div class="sugg-act">
                  {canEdit && <button class="btn sm primary" onClick={() => setPlanning(s)}><Icon name="plus" size={16} />Plan it</button>}
                  <button class="btn sm ghost" onClick={() => dismissSuggestion(s.id).catch(fail)}>{canEdit ? 'Dismiss' : 'Withdraw'}</button>
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {canEdit && !list.length && <p class="empty">Nothing yet. When friends suggest something, it shows up here.</p>}

      {planning && <AddPlanForm prefill={prefill(planning)} onClose={() => setPlanning(null)}
        onSaved={() => dismissSuggestion(planning.id, true).catch(() => { /* planned anyway; Dismiss is still there */ })} />}
    </section>
  )
}
