import { memo } from 'preact/compat'
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { useApp } from '../ctx'
import { DAYS, GROUP, displayName } from '../data/trip'
import type { Item } from '../data/types'
import { Icon } from '../components/Icon'
import { toast } from '../components/Toast'
import { ASK_EVENT, takePendingAsk } from '../lib/askbus'
import { ask, chatTier, decide, decideAll, loadInfo, newChat, pickTier, restoreThread, retry, setEnv, stop, toTurns, undo, useChat,
  type Action, type ChatState, type Turn } from '../lib/assistant/chat'
import { suggestPrompts } from '../lib/assistant/context'
import { plainText, renderMarkdown, undash, type MdOpts } from '../lib/assistant/markdown'
import { locate } from '../lib/assistant/tools'
import type { Info, Tier, TierInfo, ToolUse } from '../lib/assistant/types'
import { useRsvp } from '../lib/social'
import { tagColor } from '../lib/tags'
import { clockAt, currentDay, fmt12, fmtDate } from '../lib/time'
import { parseRoute } from '../store'
import '../styles/ask.css'

// The trip assistant: #/ask on phones (and laptops), and the side dock beside any view on laptops.
// The conversation and its tool loop live in lib/assistant/chat.ts; this is only the UI.

const SETUP_CMD = 'docker compose exec trip node server/users.mjs assistant-key'
const README = 'https://github.com/OWNER/trip-planner#assistant'

const usd = (n: number) => `$${n.toFixed(2)}`
const capped = (spent?: number, cap?: number) => spent !== undefined && !!cap && spent >= cap
// Enter sends where there's a real keyboard; on touch it's a new line and the button sends.
const enterSends = () => matchMedia('(hover: hover) and (pointer: fine)').matches

/** When a message was sent, in trip-local time like the rest of the app (a laptop may still be on Seattle time). */
function clock(at: number) {
  if (!at) return ''
  const c = currentDay(new Date(at))
  if (c) return `${c.day.date === currentDay(new Date())?.day.date ? '' : `${fmtDate(c.day.date)}, `}${fmt12(c.minutes)}`
  const d = new Date(at)
  const t = clockAt(d)
  return d.toDateString() === new Date().toDateString() ? t : `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${t}`
}

/** The in-app page you opened Ask from, so "Keep beside the plan" goes back there (Navigation API; else Today). */
function cameFrom() {
  if (!('navigation' in globalThis) || !navigation.currentEntry) return '#/'
  const list = navigation.entries()
  for (let i = navigation.currentEntry.index - 1; i >= 0; i--) {
    const u = new URL(list[i].url ?? '', location.href)
    if (u.origin !== location.origin || u.pathname !== location.pathname) break
    if (parseRoute(u.hash).view !== 'ask') return u.hash || '#/' // skips sheets opened from Ask (same hash)
  }
  return '#/'
}
// The model names people know, for the label under each answer.
const MODEL_NAME: Record<string, string> = { 'claude-haiku-5-5': 'Haiku 5.5', 'claude-sonnet-5-5': 'Sonnet 5.5', 'claude-opus-5-5': 'Opus 5.5' }
const modelName = (m: string) => MODEL_NAME[m] ?? m.replace(/^claude-/, '')
const TIER_HINT: Record<Tier, string> = { quick: 'Fastest, cheapest', standard: 'Everyday', best: 'Deep planning, costs most' }
const DEFAULT_TIERS: TierInfo[] = [
  { id: 'quick', label: 'Quick', model: 'claude-haiku-5-5' },
  { id: 'standard', label: 'Standard', model: 'claude-sonnet-5-5' },
  { id: 'best', label: 'Best', model: 'claude-opus-5-5' },
]

/** Quick / Standard / Best for this chat. Picking another once the chat has started begins a new chat (Undo in the toast). */
function TierPicker({ info, started, busy }: { info: Info | null; started: boolean; busy: boolean }) {
  const tiers = info?.tiers?.length ? info.tiers : DEFAULT_TIERS
  const now = chatTier()
  const choose = (t: TierInfo) => {
    if (t.id === now) return
    const old = pickTier(t.id)
    if (old) toast(`New chat on ${t.label} (${modelName(t.model)})`, { label: 'Undo', run: () => { restoreThread(old); pickTier(now) } })
  }
  return (
    <div class="seg ask-tiers" role="group" aria-label={started ? 'Model for a new chat' : 'Model'}>
      {tiers.map((t) => (
        <button type="button" class={t.id === now ? 'on' : ''} aria-pressed={t.id === now} disabled={busy}
          title={`${modelName(t.model)}: ${TIER_HINT[t.id]}${started && t.id !== now ? '. Starts a new chat.' : ''}`} onClick={() => choose(t)}>
          {t.label}<small>{modelName(t.model).split(' ')[0]}</small>
        </button>
      ))}
    </div>
  )
}

const host = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, '') } catch { return url } }
function copy(text: string, what = 'Copied') {
  if (!navigator.clipboard) return toast("Copying isn't available here.")
  navigator.clipboard.writeText(text).then(() => toast(what), () => toast("Couldn't copy."))
}

function useDraft(user: string) {
  const key = `ask-draft:${user}`
  const [draft, setState] = useState(() => { try { return localStorage.getItem(key) ?? '' } catch { return '' } })
  const setDraft = (v: string) => {
    setState(v)
    try { v ? localStorage.setItem(key, v) : localStorage.removeItem(key) } catch { /* private mode */ }
  }
  return [draft, setDraft] as const
}

function useOnline() {
  const [online, setOnline] = useState(() => navigator.onLine)
  useEffect(() => {
    const on = () => setOnline(navigator.onLine)
    addEventListener('online', on); addEventListener('offline', on)
    return () => { removeEventListener('online', on); removeEventListener('offline', on) }
  }, [])
  return online
}

/** [[id]] in an answer: the idea's title as a chip that opens its sheet, or the bare id if it's unknown. */
function ItemChip({ id, byId, open }: { id: string; byId: Map<string, Item>; open: (id: string) => void }) {
  const it = byId.get(id)
  if (!it) return <>{id}</>
  return <button type="button" class="ask-item" style={{ '--c': tagColor(it.tags[0]) }} onClick={() => open(id)}>{it.title}</button>
}

function Prompts({ list, onPick, label = 'Try asking' }: { list: string[]; onPick: (q: string) => void; label?: string }) {
  return (
    <div class="ask-prompts" role="group" aria-label={label}>
      {list.map((q) => <button type="button" class="ask-prompt" onClick={() => onPick(q)}><Icon name="sparkle" size={16} /><span>{q}</span></button>)}
    </div>
  )
}

/** Today's spend against the cap; the owner only. */
function Spend({ info, compact }: { info: Info | null; compact?: boolean }) {
  if (!info?.spent || !info.caps?.day) return null
  const pct = Math.min(100, (info.spent.today / info.caps.day) * 100)
  return (
    <div class={compact ? 'ask-spend compact' : 'ask-spend'} title="Assistant spend, reset at midnight Tokyo time">
      <span>Today <b class="num">{usd(info.spent.today)}</b> of {usd(info.caps.day)}</span>
      <span class={pct >= 85 ? 'ask-meter high' : 'ask-meter'} aria-hidden="true"><i style={{ width: `${pct}%` }} /></span>
      {!compact && info.spent.total !== undefined && info.caps.total !== undefined &&
        <small>Whole trip <span class="num">{usd(info.spent.total)}</span> of {usd(info.caps.total)}</small>}
    </div>
  )
}

function Setup({ owner }: { owner: boolean }) {
  if (!owner) return <div class="panel ask-setup"><p><Icon name="info" size={18} /> {displayName(GROUP)} hasn't turned the assistant on yet.</p></div>
  return (
    <div class="panel ask-setup">
      <h2 class="section">Turn on the assistant</h2>
      <p>Run this once from your PC, then paste your Anthropic API key when it asks. The key stays on the NAS and never reaches a phone.</p>
      <div class="ask-cmd">
        <code>{SETUP_CMD}</code>
        <button type="button" class="icon-btn" aria-label="Copy the command" onClick={() => copy(SETUP_CMD, 'Command copied')}><Icon name="copy" size={18} /></button>
      </div>
      <a class="btn" href={README} target="_blank" rel="noopener noreferrer"><Icon name="book" size={18} />Setup guide<Icon name="external" size={16} /></a>
    </div>
  )
}

/** Confirm cards for the changes in one answer (plan edits, "I'm in"), then chips with Undo once they're done. */
function Changes({ calls, actions }: { calls: ToolUse[]; actions: Record<string, Action> }) {
  const list = calls.filter((c) => actions[c.id]).map((c) => ({ id: c.id, a: actions[c.id] }))
  if (!list.length) return null
  const waiting = list.filter((x) => x.a.status === 'pending').length
  const tryUndo = (id: string) => undo(id).catch((e) => toast((e as Error).message))
  return (
    <div class="ask-changes">
      {list.map(({ id, a }) => a.status === 'pending' ? (
        <div class="ask-confirm" role="group" aria-label="Confirm a change">
          <p><Icon name="edit" size={18} /><span>{a.label}</span></p>
          <div class="ask-confirm-actions">
            <button type="button" class={waiting > 1 ? 'btn' : 'btn primary'} onClick={() => decide(id, true)}>Apply</button>
            <button type="button" class="btn" onClick={() => decide(id, false)}>Cancel</button>
          </div>
        </div>
      ) : (
        <div class={`ask-done ${a.status}`}>
          <Icon name={a.status === 'applied' ? 'check' : a.status === 'undone' ? 'undo' : a.status === 'failed' ? 'alert' : 'x'} size={16} />
          <span>{a.status === 'applied' ? a.chip : a.status === 'undone' ? `Undone: ${a.chip}` : a.status === 'failed' ? `Couldn't apply: ${a.error}`
            : `${a.status === 'declined' ? 'Not changed' : 'Not applied'}: ${a.label.replace(/\?$/, '')}`}</span>
          {a.status === 'applied' && a.undo && <button type="button" class="ask-tool" onClick={() => tryUndo(id)}><Icon name="undo" size={16} />Undo</button>}
        </div>
      ))}
      {waiting > 1 && <button type="button" class="btn primary wide" onClick={decideAll}><Icon name="check" size={18} />Apply all ({waiting})</button>}
    </div>
  )
}

const TurnView = memo(function TurnView({ turn, actions, md, title, current }:
  { turn: Turn; actions: Record<string, Action>; md: MdOpts; title: (id: string) => string | undefined; current: boolean }) {
  if (turn.role === 'user') {
    return <div class="ask-q"><p>{turn.text}</p>{turn.at > 0 && <time>{clock(turn.at)}</time>}</div>
  }
  return (
    <article class="ask-a">
      {turn.parts.map((p) => 'text' in p ? <div class="ask-md">{renderMarkdown(p.text, md)}</div> : <Changes calls={p.calls} actions={actions} />)}
      {turn.sources.length > 0 && (
        <p class="ask-sources">Sources: {turn.sources.slice(0, 5).map((s) =>
          <a href={s.url} target="_blank" rel="noopener noreferrer" title={s.title}>{host(s.url)}</a>)}</p>
      )}
      {!current && (
        <footer class="ask-foot">
          {turn.at > 0 && <time>{clock(turn.at)}</time>}
          {turn.model && <span class="ask-model">{modelName(turn.model)}</span>}
          {turn.text && <button type="button" class="ask-tool" onClick={() => copy(plainText(turn.text, title))}><Icon name="copy" size={16} />Copy</button>}
        </footer>
      )}
    </article>
  )
})

/** Laptop side panel: the day you're asking about, so the plan stays in view while you chat. */
function DayPanel() {
  const { now, plans, openItem, lens } = useApp()
  const cur = currentDay(now)
  const date = cur?.day.date ?? DAYS[0].date
  const entries = (plans.get(date)?.entries ?? []).filter((e) => e.kind !== 'sun')
  return (
    <section class="panel ask-day">
      <span class="eyebrow">{cur ? 'Today' : 'First day'}, {lens.label}</span>
      <h2>{fmtDate(date, 'long')}</h2>
      {entries.length ? (
        <ol>
          {entries.map((e) => (
            <li style={{ '--c': e.item ? tagColor(e.item.tags[0]) : 'var(--line2)' }}>
              <span class="num">{fmt12(e.start)}</span>
              {e.item ? <button type="button" onClick={() => openItem(e.item!.id)}>{e.item.title}</button> : <span>{e.label}</span>}
            </li>
          ))}
        </ol>
      ) : <p class="muted">Nothing planned yet.</p>}
      <a class="ask-day-link" href={`#/day/${date}`}>Open the day <Icon name="right" size={16} /></a>
    </section>
  )
}

function Status({ chat }: { chat: ChatState }) {
  if (!chat.busy || (chat.live && !chat.status)) return null
  return <div class="ask-status" role="status"><span class="live-dot" /><span>{undash(chat.status) || 'Thinking'}</span></div>
}

export default function AskView({ docked = false }: { docked?: boolean }) {
  const app = useApp()
  const rsvp = useRsvp()
  setEnv({ app, rsvp, locate })
  const chat = useChat(app.user)
  const online = useOnline()
  const [draft, setDraft] = useDraft(app.user)
  const owner = app.canEdit

  const appRef = useRef(app)
  appRef.current = app
  const open = useCallback((id: string) => appRef.current.openItem(id), [])
  const title = useCallback((id: string) => appRef.current.byId.get(id)?.title, [])
  const md = useMemo<MdOpts>(() => ({ item: (id) => <ItemChip id={id} byId={app.byId} open={open} /> }), [app.byId])

  const turns = useMemo(() => toTurns(chat.thread), [chat.thread.messages])
  const prompts = useMemo(() => suggestPrompts(app.now, owner, app.weather), [app.now, owner, app.weather])
  const info = chat.info
  const off = info?.configured === false
  const tripCapped = capped(info?.spent?.total, info?.caps?.total)
  const dayCapped = capped(info?.spent?.today, info?.caps?.day)
  // Only the caps block sending; a 429 alone shows its message but a later try may go through (after midnight).
  const canSend = online && !off && !tripCapped && !dayCapped && !chat.full
  const inAnswer = chat.busy && turns[turns.length - 1]?.role === 'assistant'

  useEffect(() => { loadInfo() }, [])

  // Follow the answer as it streams, unless you scrolled up to read.
  const end = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  useEffect(() => {
    const el = end.current
    if (!el) return
    if (chat.thread.messages.length) el.scrollIntoView({ block: 'end' }) // open at the latest message
    const io = new IntersectionObserver(([e]) => { stick.current = e.isIntersecting }, { rootMargin: '0px 0px 160px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [])
  useEffect(() => { if (stick.current) end.current?.scrollIntoView({ block: 'end' }) }, [chat.thread, chat.live, chat.status, chat.notice])

  const send = (text: string) => {
    const q = text.trim()
    if (!q) return
    if (chat.busy || !canSend) return setDraft(q) // keep it for when it can go
    stick.current = true
    setDraft('')
    ask(q)
  }
  // "Ask about this" from anywhere: prefilled and sent straight away.
  const sendRef = useRef(send)
  sendRef.current = send
  useEffect(() => {
    const take = () => { const q = takePendingAsk(); if (q) sendRef.current(q) }
    take()
    addEventListener(ASK_EVENT, take)
    return () => removeEventListener(ASK_EVENT, take)
  }, [])

  const startNew = () => {
    const old = newChat()
    if (old.messages.length) toast('Started a new chat', { label: 'Undo', run: () => restoreThread(old) })
  }
  const keepBeside = () => { app.setDock(true); location.hash = cameFrom() }

  const ta = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const el = ta.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 168)}px`
  }, [draft])
  const onKey = (e: KeyboardEvent) => {
    // Never mid IME composition: Safari reports the Enter that commits Japanese or Korean as keyCode 229 only.
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing || e.keyCode === 229 || !enterSends()) return
    e.preventDefault()
    send(draft)
  }
  // A picked prompt disappears with the empty state: keep focus in the chat. On touch, not the textarea (no keyboard pop-up).
  const turnsEl = useRef<HTMLDivElement>(null)
  const pick = (q: string) => {
    send(q)
    requestAnimationFrame(() => (enterSends() ? ta.current : turnsEl.current)?.focus({ preventScroll: true })) // after the question renders
  }

  // The phone composer is fixed and grows with the draft and hints: keep the end of the chat scrollable above it.
  const page = useRef<HTMLDivElement>(null)
  const composerEl = useRef<HTMLFormElement & HTMLDivElement>(null)
  useEffect(() => {
    const el = composerEl.current, pg = page.current
    if (!el || !pg) return
    const ro = new ResizeObserver(() => pg.style.setProperty('--ask-composer-h', `${el.offsetHeight}px`))
    ro.observe(el)
    return () => ro.disconnect()
  }, [off, chat.full])

  const budgetText = tripCapped ? 'The assistant budget for the whole trip is used up.'
    : dayCapped ? `${owner ? `Today's budget of ${usd(info!.caps!.day)} is used up.` : "You've used today's assistant allowance."} It resets at midnight Tokyo time.`
    : chat.notice?.kind === 'budget' ? chat.notice.text : ''
  const blocked = !online
    ? <p class="ask-hint"><Icon name="offline" size={16} />You're offline. Your draft stays here until you're back.</p>
    : budgetText ? <p class="ask-hint"><Icon name="alert" size={16} />{budgetText}</p> : null

  const composer = off ? null : chat.full ? (
    <div class="ask-composer ask-full" ref={composerEl}>
      <p>{chat.notice ? "This chat can't go on." : 'This chat is getting long.'}</p>
      <button type="button" class="btn primary" onClick={startNew}><Icon name="plus" size={18} />Start a new chat</button>
    </div>
  ) : (
    <form class="ask-composer" ref={composerEl} onSubmit={(e) => { e.preventDefault(); send(draft) }}>
      {blocked}
      <TierPicker info={info} started={turns.length > 0} busy={chat.busy} />
      <div class="ask-input">
        <textarea ref={ta} class="input" rows={1} value={draft} aria-label="Ask the trip assistant" enterkeyhint={enterSends() ? 'send' : 'enter'}
          placeholder={enterSends() ? 'Ask about the trip (Enter to send)' : 'Ask about the trip'}
          onInput={(e) => setDraft((e.target as HTMLTextAreaElement).value)} onKeyDown={onKey} />
        {chat.busy
          ? <button type="button" class="icon-btn ask-stop" aria-label="Stop" title="Stop" onClick={stop}><Icon name="stop" /></button>
          : <button type="submit" class="icon-btn ask-send" aria-label="Send" title="Send" disabled={!draft.trim() || !canSend}><Icon name="send" /></button>}
      </div>
    </form>
  )

  const thread = (
    <>
      {off && <Setup owner={owner} />}
      {!turns.length && !off && (
        <section class="ask-empty">
          <div class="ask-hero cut">
            <h2>What do you need?</h2>
            <p>It knows the plan, every idea and the time where you are, and it can search the web.
              {owner ? ' It can change the plan too, after you tap Apply.' : ' It can change your plan, add to the group plan or pass on a suggestion, after you tap Apply.'}</p>
          </div>
          <Prompts list={prompts.slice(0, docked ? 4 : app.wide ? 6 : 4)} onPick={pick} />
        </section>
      )}
      <div class="ask-turns" ref={turnsEl} tabIndex={-1} aria-busy={chat.busy}>
        {turns.map((t, i) => <TurnView key={t.key} turn={t} actions={chat.thread.actions} md={md} title={title} current={inAnswer && i === turns.length - 1} />)}
        {chat.live && <div class={inAnswer ? 'ask-md ask-live more' : 'ask-md ask-live'}>{renderMarkdown(chat.live, md)}</div>}
      </div>
      <Status chat={chat} />
      {chat.notice && chat.notice.kind !== 'budget' && (
        <div class={`ask-notice ${chat.notice.kind}`} role={chat.notice.kind === 'note' ? 'status' : 'alert'}>
          <Icon name={chat.notice.kind === 'offline' ? 'offline' : chat.notice.kind === 'note' ? 'info' : 'alert'} size={18} />
          <p>{chat.notice.text}</p>
          {chat.notice.retry && <button type="button" class="btn sm" onClick={() => { stick.current = true; retry() }} disabled={!online}><Icon name="refresh" size={16} />Retry</button>}
        </div>
      )}
      <div class="ask-end" ref={end} />
    </>
  )

  if (docked) {
    return (
      <div class="ask docked">
        <header class="ask-dock-head">
          <span class="ask-dock-title"><Icon name="sparkle" size={18} />Ask</span>
          {owner && <Spend info={info} compact />}
          {turns.length > 0 && <button type="button" class="icon-btn" aria-label="New chat" title="New chat" onClick={startNew}><Icon name="plus" /></button>}
          <button type="button" class="icon-btn" aria-label="Close the assistant" title="Close" onClick={() => app.setDock(false)}><Icon name="x" /></button>
        </header>
        <div class="ask-scroll">{thread}</div>
        {composer}
      </div>
    )
  }

  return (
    <div class={app.wide ? 'ask ask-page wide' : 'ask ask-page'} ref={page}>
      <div class="ask-main">
        <header class="page-head ask-head">
          <div>
            <span class="eyebrow"><Icon name="sparkle" size={14} />Trip assistant</span>
            <h1 class="page-title">Ask</h1>
          </div>
          <div class="ask-head-actions">
            {turns.length > 0 && <button type="button" class="btn sm" onClick={startNew}><Icon name="plus" size={18} />New chat</button>}
            {app.wide && <button type="button" class="btn sm" onClick={keepBeside}><Icon name="panel" size={18} />Keep beside the plan</button>}
          </div>
        </header>
        {owner && !app.wide && <Spend info={info} compact />}
        <div class="ask-thread">{thread}</div>
        {composer}
      </div>
      {app.wide && (
        <aside class="ask-side" aria-label="Plan and suggestions">
          {owner && info?.spent && <section class="panel ask-spend-panel"><span class="eyebrow">Assistant spend</span><Spend info={info} /></section>}
          <DayPanel />
          {turns.length > 0 && !off && <section><h2 class="section">Try asking</h2><Prompts list={prompts} onPick={pick} /></section>}
        </aside>
      )}
    </div>
  )
}
