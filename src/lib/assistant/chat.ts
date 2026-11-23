import { useEffect, useState } from 'preact/hooks'
import { catalogFor } from './catalog'
import { buildContext } from './context'
import { readSSE } from './sse'
import { applyChange, CONFIRM_TOOLS, knownFix, OWNER_TOOLS, prepareChange, runTool, TOOL_STATUS, undoChange, VIEWER_REFUSAL, type ToolEnv, type Undo } from './tools'
import { isText, isToolUse, type Block, type Done, type Info, type Msg, type Tier, type ToolResult, type ToolUse } from './types'

// The conversation with the trip assistant and its tool loop It lives at module level, not in the view, so an answer keeps streaming when you switch
// tabs or move the assistant between the page and the laptop dock.
//
// The thread is append-only: assistant content is stored and echoed exactly as the server sent it
// (thinking blocks must come back unchanged), and nothing earlier is ever edited or dropped.

export type ActionStatus = 'pending' | 'applied' | 'declined' | 'failed' | 'undone' | 'stopped'
/** What became of one change the assistant asked for (a confirm card, then a chip). */
export interface Action { status: ActionStatus; label: string; chip?: string; error?: string; result?: string; undo?: Undo }
export interface Thread { messages: Msg[]; times: number[]; actions: Record<string, Action>; tier?: Tier; models?: Record<number, string> }
export interface Notice { kind: 'offline' | 'error' | 'budget' | 'note'; text: string; retry?: boolean }

export interface ChatState {
  user: string | null
  thread: Thread
  full: boolean // too long to send again: offer a new chat
  live: string // text of the reply streaming in now
  status: string // what's running ("Searching the web: ...")
  busy: boolean
  notice: Notice | null
  info: Info | null
}

export const MAX_THREAD_BYTES = 1_000_000 // the server takes 1.5 MB with the catalog
export const MAX_MESSAGES = 280 // of the server's 300
const MAX_ROUNDS = 12
export const DECLINED = 'The user declined this change.'
const STOPPED = 'The user stopped this before it ran.'
const key = (user: string) => `ask-thread:${user}`
const tierKey = (user: string) => `ask-tier:${user}`
const TIERS: Tier[] = ['quick', 'standard', 'best']
const empty = (): Thread => ({ messages: [], times: [], actions: {} })

let state: ChatState = { user: null, thread: empty(), full: false, live: '', status: '', busy: false, notice: null, info: null }
const subs = new Set<() => void>()
function set(patch: Partial<ChatState>) {
  state = { ...state, ...patch }
  subs.forEach((f) => f())
}
export const getChat = () => state

let env: ToolEnv | null = null
/** The view hands over the latest app context on every render, so tools and Apply see current state. */
export const setEnv = (e: ToolEnv) => { env = e }
function getEnv() {
  if (!env) throw new Error('The assistant is not open.')
  return env
}

// ---------- the thread, saved per user ----------
function load(user: string): Thread {
  try {
    const t = JSON.parse(localStorage.getItem(key(user)) ?? 'null') as Thread | null
    if (!t || !Array.isArray(t.messages)) return empty()
    // A card left waiting when the page closed can't be answered any more.
    const actions = Object.fromEntries(Object.entries(t.actions ?? {})
      .map(([id, a]) => [id, a.status === 'pending' ? { ...a, status: 'stopped' as const } : a]))
    return { messages: t.messages, times: Array.isArray(t.times) ? t.times : [], actions,
      ...(TIERS.includes(t.tier as Tier) ? { tier: t.tier } : {}), ...(t.models && typeof t.models === 'object' ? { models: t.models } : {}) }
  } catch { return empty() }
}

// Bytes, not characters: Japanese and Korean text is 3 bytes a character in the request body.
const isFull = (thread: Thread, text = JSON.stringify(thread)) =>
  thread.messages.length >= MAX_MESSAGES || (text.length > MAX_THREAD_BYTES / 3 && new TextEncoder().encode(text).length > MAX_THREAD_BYTES)

function setThread(thread: Thread) {
  const text = JSON.stringify(thread)
  set({ thread, full: isFull(thread, text) })
  if (state.user === null) return
  try {
    if (thread.messages.length) localStorage.setItem(key(state.user), text)
    else localStorage.removeItem(key(state.user))
  } catch { /* storage full or private mode: kept for this visit only */ }
}

/** Switch to a user's saved thread (the first render, or after signing in as someone else). Safe during render. */
export function openThread(user: string) {
  if (state.user === user) return
  const thread = load(user)
  state = { ...state, user, thread, full: isFull(thread), notice: null }
}

const append = (m: Msg, model?: string) => setThread({ ...state.thread, messages: [...state.thread.messages, m], times: [...state.thread.times, Date.now()],
  ...(model ? { models: { ...state.thread.models, [state.thread.messages.length]: model } } : {}) })

// ---------- which model ----------
/** The tier new chats start on: your last pick, else the server's default (Standard). */
export function preferredTier(): Tier {
  try { const t = localStorage.getItem(tierKey(state.user ?? '')) as Tier | null; if (t && TIERS.includes(t)) return t } catch { /* private mode */ }
  return state.info?.tier ?? 'standard'
}
/** The tier this chat runs on: fixed at its first question, since the models' web tools differ. */
export const chatTier = (): Tier => state.thread.tier ?? preferredTier()

/** Pick a tier. A chat that has started can't switch, so this starts a new one and returns the old for Undo. */
export function pickTier(t: Tier): Thread | null {
  try { localStorage.setItem(tierKey(state.user ?? ''), t) } catch { /* private mode */ }
  if (!state.thread.messages.length) { set({ thread: { ...state.thread } }); return null }
  if (state.thread.tier === t) return null
  return newChat()
}
function setAction(id: string, a: Partial<Action>) {
  const prev = state.thread.actions[id]
  setThread({ ...state.thread, actions: { ...state.thread.actions, [id]: { ...prev, ...a } as Action } })
}

/** The conversation for `user`; re-renders on every change. */
export function useChat(user: string): ChatState {
  const [, bump] = useState(0)
  useEffect(() => {
    const f = () => bump((n) => n + 1)
    subs.add(f)
    return () => { subs.delete(f) }
  }, [])
  openThread(user)
  return state
}

// ---------- what the UI shows ----------
export interface Source { url: string; title: string }
/** An answer in reading order: its text, and the tool calls between (plan changes show there). */
export type Part = { text: string } | { calls: ToolUse[] }
export interface Turn { key: number; role: 'user' | 'assistant'; at: number; text: string; parts: Part[]; sources: Source[]; model?: string }

/** Your questions, and each answer (all its model calls and tool rounds) as one turn. Context blocks stay hidden. */
export function toTurns(t: Thread): Turn[] {
  const out: Turn[] = []
  t.messages.forEach((m, i) => {
    const at = t.times[i] ?? 0
    if (m.role === 'user') {
      const q = m.content.filter(isText).filter((b) => !b.text.startsWith('<context>')).pop()
      if (q) out.push({ key: i, role: 'user', at, text: q.text, parts: [], sources: [] })
      return
    }
    let turn = out[out.length - 1]
    if (turn?.role !== 'assistant') out.push(turn = { key: i, role: 'assistant', at, text: '', parts: [], sources: [] })
    turn.at = at
    turn.model = t.models?.[i] ?? turn.model
    let gap = true // text after a tool block (or a new round) starts a new paragraph; citation splits don't
    for (const b of m.content) {
      const last = turn.parts[turn.parts.length - 1]
      if (isToolUse(b)) { if (last && 'calls' in last) last.calls.push(b); else turn.parts.push({ calls: [b] }) }
      if (!isText(b)) { gap = true; continue }
      if (b.text) {
        if (last && 'text' in last) last.text += (gap ? '\n\n' : '') + b.text
        else turn.parts.push({ text: b.text })
        turn.text += (turn.text && gap ? '\n\n' : '') + b.text
        gap = false
      }
      for (const c of (Array.isArray(b.citations) ? b.citations : []) as { url?: unknown; title?: unknown }[])
        if (typeof c.url === 'string' && /^https?:\/\//.test(c.url) && !turn.sources.some((s) => s.url === c.url))
          turn.sources.push({ url: c.url, title: typeof c.title === 'string' && c.title ? c.title : c.url })
    }
  })
  return out
}

// ---------- server ----------
class AskError extends Error {
  kind: Notice['kind']
  retry: boolean
  constructor(kind: Notice['kind'], message: string, retry = false) { super(message); this.kind = kind; this.retry = retry }
}
const signedOut = () => { location.href = '/login' }
const parse = (s: string): Record<string, unknown> => { try { return JSON.parse(s) ?? {} } catch { return {} } }
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** GET /api/assistant: configured, today's spend and the caps. Quietly keeps the last copy when offline. */
export async function loadInfo() {
  try {
    const r = await fetch('/api/assistant', { headers: { Accept: 'application/json' }, cache: 'no-store' })
    if (r.status === 401) return signedOut()
    if (!(r.headers.get('content-type') ?? '').includes('json')) return // the dev server has no API
    set({ info: await r.json() })
  } catch { /* offline */ }
}

// Streamed text arrives in many small deltas: show it once per frame.
let liveBuf = '', liveQueued = false
const frame = (f: () => void) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(f) : setTimeout(f, 16))
function addLive(t: string) {
  liveBuf += t
  if (liveQueued) return
  liveQueued = true
  frame(() => {
    liveQueued = false
    if (liveBuf) set({ live: state.live + liveBuf, status: '' })
    liveBuf = ''
  })
}

/** A refusal from the server, as JSON before the stream or as an error event inside it. */
function refused(d: Record<string, unknown>, fallback: string, retry: boolean): AskError {
  const text = typeof d.message === 'string' && d.message ? d.message : fallback
  switch (d.error) {
    case 'not-configured': // no key, or the key was refused: the setup panel says what to do
      set({ info: { ...state.info, configured: false } })
      return new AskError('note', '')
    case 'budget':
      loadInfo() // the caps decide whether the composer stays blocked
      return new AskError('budget', text)
    case 'bad-request': // this thread fails the same way every time: offer a new chat instead of Retry
      set({ full: true })
      return new AskError('error', text)
    default: return new AskError('error', text, retry)
  }
}

const DROPPED = 'The connection dropped before the answer finished.'
const IDLE_MS = 30_000 // the server pings every 10 s, so this much silence means the connection is gone

async function post(c: AbortController): Promise<Done> {
  // A dead connection (the subway, Wi-Fi to LTE) can leave the read hanging: give up on long silence or going offline.
  let idle = setTimeout(() => c.abort('idle'), IDLE_MS)
  const alive = () => { clearTimeout(idle); idle = setTimeout(() => c.abort('idle'), IDLE_MS) }
  const offline = () => c.abort('offline')
  globalThis.addEventListener?.('offline', offline)
  try {
    const r = await fetch('/api/assistant', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: c.signal,
      body: JSON.stringify({ messages: state.thread.messages, catalog: catalogFor(getEnv().app.items), tier: chatTier() }) })
    alive()
    if (r.status === 401) { signedOut(); throw new AskError('error', 'You are signed out.') }
    if (!r.ok || !r.body || !(r.headers.get('content-type') ?? '').includes('text/event-stream')) {
      const data = await r.json().catch(() => ({})) as Record<string, unknown>
      throw refused(data, r.ok ? "The assistant isn't available here." : `Server error ${r.status}.`, r.status >= 500 || r.status === 429)
    }
    let done = null as Done | null
    await readSSE(r.body, (ev) => {
      const d = parse(ev.data)
      if (ev.event === 'text' && typeof d.t === 'string') addLive(d.t)
      else if (ev.event === 'status' && typeof d.s === 'string') set({ status: d.s })
      else if (ev.event === 'done' && Array.isArray(d.content)) done = d as unknown as Done
      else if (ev.event === 'error') throw refused(d, 'The assistant ran into a problem.', true)
    }, alive)
    if (!done) throw new AskError('error', DROPPED, true)
    return done
  } finally {
    clearTimeout(idle)
    globalThis.removeEventListener?.('offline', offline)
  }
}

// ---------- tools ----------
const result = (id: string, content: string, isError = false): ToolResult =>
  ({ type: 'tool_result', tool_use_id: id, content, ...(isError ? { is_error: true } : {}) })

/** Results still owed for the last assistant turn's tool calls (after Stop or a reload): what really happened to each. */
export function owedResults(t: Thread): ToolResult[] {
  const last = t.messages[t.messages.length - 1]
  if (last?.role !== 'assistant') return []
  return last.content.filter(isToolUse).map((b) => {
    const a = t.actions[b.id]
    if (a?.status === 'applied') return result(b.id, a.result ?? 'Done.')
    if (a?.status === 'undone') return result(b.id, 'The user applied this, then undid it.')
    if (a?.status === 'declined') return result(b.id, DECLINED)
    if (a?.status === 'failed') return result(b.id, a.error ?? 'It failed.', true)
    return result(b.id, STOPPED, true)
  })
}

const taps = new Map<string, (yes: boolean) => void>()
function waitForTap(id: string, signal: AbortSignal) {
  return new Promise<boolean>((resolve, reject) => {
    taps.set(id, (yes) => { taps.delete(id); resolve(yes) })
    signal.addEventListener('abort', () => {
      if (!taps.delete(id)) return
      setAction(id, { status: 'stopped' })
      reject(new Error(STOPPED))
    }, { once: true })
  })
}
/** Apply (true) or Cancel (false) on a confirm card. */
export const decide = (id: string, yes: boolean) => taps.get(id)?.(yes)
/** Apply every card still waiting. */
export const decideAll = () => [...taps.values()].forEach((f) => f(true))

// Changes run one at a time with a render in between, so each one sees the state the last left (stars).
let chain: Promise<unknown> = Promise.resolve()
const tick = () => new Promise((r) => setTimeout(r, 0))
function inOrder<T>(f: () => Promise<T>): Promise<T> {
  const p = chain.then(f)
  chain = p.then(tick, tick)
  return p
}

async function runCall(c: ToolUse, signal: AbortSignal): Promise<ToolResult> {
  const input = c.input && typeof c.input === 'object' ? c.input : {}
  try {
    if (!CONFIRM_TOOLS.has(c.name)) {
      set({ status: TOOL_STATUS[c.name] ?? 'Working' })
      return result(c.id, await runTool(c.name, input, getEnv()))
    }
    if (OWNER_TOOLS.has(c.name) && !getEnv().app.canEdit) return result(c.id, VIEWER_REFUSAL, true)
    const change = prepareChange(c.name, input, getEnv())
    setAction(c.id, { status: 'pending', label: change.label })
    set({ status: 'Waiting for you to confirm' })
    if (!(await waitForTap(c.id, signal))) {
      setAction(c.id, { status: 'declined' })
      return result(c.id, DECLINED)
    }
    try {
      const done = await inOrder(() => applyChange(change, getEnv()))
      setAction(c.id, { status: 'applied', chip: done.chip, result: done.result, undo: done.undo })
      return result(c.id, done.result)
    } catch (e) {
      setAction(c.id, { status: 'failed', error: msg(e) })
      throw e
    }
  } catch (e) {
    return result(c.id, msg(e), true)
  }
}

// ---------- the loop ----------
let ctrl: AbortController | null = null
const aborted = (s: AbortSignal) => new Promise<null>((r) => s.addEventListener('abort', () => r(null), { once: true }))

async function run() {
  const c = ctrl = new AbortController()
  const { signal } = c
  set({ busy: true, notice: null, live: '', status: 'Thinking' })
  try {
    for (let round = 0; ; round++) {
      if (round === MAX_ROUNDS) { set({ notice: { kind: 'note', text: 'That took many steps, so I paused. Ask again to carry on.' } }); break }
      const done = await post(c)
      liveBuf = ''
      append({ role: 'assistant', content: done.content }, done.model)
      set({ live: '', status: '', ...(done.spent ? { info: { configured: true, ...state.info, spent: done.spent } } : {}) })
      if (done.stop_reason === 'pause_turn') continue // the server resumes from the unchanged thread
      if (done.stop_reason === 'max_tokens') set({ notice: { kind: 'note', text: 'The answer was cut off. Ask me to go on.' } })
      if (done.stop_reason === 'refusal') set({ notice: { kind: 'note', text: "The assistant couldn't help with that one." } })
      if (done.stop_reason !== 'tool_use') break
      // Every tool call of the turn, answered together in ONE user message. Stop doesn't wait for a slow location fix.
      const results = await Promise.race([Promise.all(done.content.filter(isToolUse).map((t) => runCall(t, signal))), aborted(signal)])
      if (!results || signal.aborted) break
      append({ role: 'user', content: results })
      set({ status: 'Thinking' })
    }
  } catch (e) {
    if (!signal.aborted) set({ notice: e instanceof AskError ? (e.message ? { kind: e.kind, text: e.message, retry: e.retry } : null)
      : typeof navigator !== 'undefined' && navigator.onLine === false ? OFFLINE
        : { kind: 'error', text: "Couldn't reach the assistant.", retry: true } })
  } finally {
    if (ctrl === c) ctrl = null
    liveBuf = ''
    set({ busy: false, live: '', status: '', ...(signal.aborted && signal.reason !== 'new' ? { notice: abortNotice(signal.reason) } : {}) })
  }
}

const OFFLINE: Notice = { kind: 'offline', text: "You're offline. Your question is saved: tap Retry when you're back online.", retry: true }
function abortNotice(why: unknown): Notice {
  if (why === 'idle') return { kind: 'error', text: DROPPED, retry: true }
  if (why === 'offline') return OFFLINE
  // Retry sends the thread as it is, so only when it ends on your side (not on calls still owed results).
  return { kind: 'note', text: 'Stopped.', retry: state.thread.messages.at(-1)?.role === 'user' }
}

/** Ask a question: results still owed from a stopped turn first, then the hidden context, then the question. */
export function ask(question: string) {
  const q = question.trim()
  if (!q || state.busy) return
  const e = getEnv()
  const content: Block[] = [...owedResults(state.thread), { type: 'text', text: buildContext(e.app, knownFix()) }, { type: 'text', text: q }]
  if (!state.thread.tier) setThread({ ...state.thread, tier: chatTier() })
  append({ role: 'user', content })
  return run()
}

/** Send the thread again as it is (after a dropped connection or a server error). */
export const retry = () => (state.busy ? undefined : run())

export const stop = () => ctrl?.abort()

/** Start over. Returns the old thread so the caller can offer Undo. */
export function newChat(): Thread {
  ctrl?.abort('new') // first: a card left waiting is marked stopped in the thread we hand back
  const old = state.thread
  setThread(empty())
  set({ notice: null })
  return old
}
export const restoreThread = (t: Thread) => { if (!state.busy && !state.thread.messages.length) setThread(t) }

/** Take back an applied change; rejects with a readable error (an "I'm in" needs a connection). */
export async function undo(id: string) {
  const a = state.thread.actions[id]
  if (a?.status !== 'applied' || !a.undo) return
  await undoChange(a.undo, getEnv())
  setAction(id, { status: 'undone' })
}
