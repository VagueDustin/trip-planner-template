import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getOverrides, setOverrides } from '../overrides'
import { ask, chatTier, decide, DECLINED, getChat, newChat, openThread, pickTier, restoreThread, retry, setEnv, stop, toTurns } from './chat'
import { fakeBrowser, fakeEnv, NOV2 } from './fixtures.test-util'
import { VIEWER_REFUSAL } from './tools'
import type { Block, Msg } from './types'

// The tool loop against a fake server: what gets posted, in what shape, and when.

type Reply = { status?: number; json?: unknown; events?: [string, unknown][]; hang?: boolean }
let replies: Reply[] = []
let posts: { messages: Msg[]; catalog: string; tier?: string }[] = []

// `hang` keeps the stream open after its events, like a connection that died; aborting errors it, as fetch does.
const sse = (events: [string, unknown][], hang = false, signal?: AbortSignal | null) => new ReadableStream<Uint8Array>({
  start(c) {
    c.enqueue(new TextEncoder().encode(events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join('')))
    if (!hang) return c.close()
    signal?.addEventListener('abort', () => c.error(new DOMException('Aborted', 'AbortError')))
  },
})
const done = (content: Block[], stop_reason = 'end_turn'): [string, unknown] => ['done', { content, stop_reason, spent: { today: 0.1 } }]
const lastUser = () => posts[posts.length - 1].messages.at(-1)!

beforeEach(() => {
  fakeBrowser()
  setOverrides({})
  openThread('t')
  newChat()
  setEnv(fakeEnv())
  replies = []; posts = []
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === 'POST') posts.push(JSON.parse(init.body as string))
    const r = replies.shift()
    if (!r) throw new TypeError('no more replies')
    if (r.events) return new Response(sse(r.events, r.hang, init?.signal), { headers: { 'Content-Type': 'text/event-stream' } })
    return new Response(JSON.stringify(r.json), { status: r.status, headers: { 'Content-Type': 'application/json' } })
  }))
})

describe('the assistant loop', () => {
  it('sends context + question, runs every client tool, answers them in ONE message and echoes content verbatim', async () => {
    const first: Block[] = [
      { type: 'thinking', thinking: '', signature: 'sig-1' }, { type: 'text', text: 'Checking.' },
      { type: 'tool_use', id: 'a', name: 'get_day_plan', input: { date: NOV2 } },
      { type: 'tool_use', id: 'b', name: 'search_ideas', input: { query: 'ramen' } },
    ]
    replies = [{ events: [['text', { t: 'Checking.' }], done(first, 'tool_use')] }, { events: [done([{ type: 'text', text: 'Go to [[tokyo-bar]].' }])] }]
    await ask('  What tonight?  ')
    expect(posts).toHaveLength(2)
    const q = posts[0].messages[0]
    expect(q.role).toBe('user')
    expect(String(q.content[0].text)).toMatch(/^<context>\nNow: 8:05 PM on Monday, Nov 1/)
    expect(q.content[1]).toEqual({ type: 'text', text: 'What tonight?' })
    expect(posts[0].catalog).toContain('\ntokyo-bar | ')
    expect(posts[1].messages[1]).toEqual({ role: 'assistant', content: first })
    expect(posts[1].messages).toHaveLength(3)
    const results = lastUser().content as { type: string; tool_use_id: string; is_error?: boolean; content: string }[]
    expect(results.map((r) => [r.type, r.tool_use_id, r.is_error])).toEqual([['tool_result', 'a', undefined], ['tool_result', 'b', undefined]])
    expect(JSON.parse(results[0].content).entries[0].id).toBe('tokyo-bar')
    const s = getChat()
    expect(s.busy).toBe(false)
    expect(s.thread.messages).toHaveLength(4)
    expect(s.info?.spent?.today).toBe(0.1)
    expect(toTurns(s.thread).map((t) => [t.role, t.text])).toEqual([['user', 'What tonight?'], ['assistant', 'Checking.\n\nGo to [[tokyo-bar]].']])
  })

  it('posts again unchanged on pause_turn', async () => {
    replies = [{ events: [done([{ type: 'server_tool_use', id: 's', name: 'web_search', input: {} }], 'pause_turn')] }, { events: [done([{ type: 'text', text: 'ok' }])] }]
    await ask('q')
    expect(posts[1].messages.map((m) => m.role)).toEqual(['user', 'assistant'])
  })

  it('waits for Apply or Cancel on owner changes, then answers both together', async () => {
    replies = [
      { events: [done([{ type: 'tool_use', id: 'c1', name: 'set_pace', input: { date: NOV2, pace: 'chill' } },
        { type: 'tool_use', id: 'c2', name: 'skip_item', input: { id: 'tokyo-bar', date: NOV2 } }], 'tool_use')] },
      { events: [done([{ type: 'text', text: 'Done.' }])] },
    ]
    const p = ask('make it chill')
    await vi.waitFor(() => expect(getChat().thread.actions.c2?.status).toBe('pending'))
    expect(getChat().thread.actions.c1.label).toBe('Make Mon, Nov 1 a chill day?')
    expect(posts).toHaveLength(1)
    expect(getOverrides().pace).toBeUndefined()
    decide('c2', false)
    decide('c1', true)
    await p
    expect(lastUser().content.map((b) => [b.tool_use_id, b.content])).toEqual([['c1', '{"ok":true,"date":"2027-11-01","pace":"chill"}'], ['c2', DECLINED]])
    expect(getOverrides().pace?.[NOV2]).toBe('chill')
    expect(getChat().thread.actions.c1).toMatchObject({ status: 'applied', chip: 'Mon, Nov 1 is now chill' })
  })

  it('never runs owner tools for a friend', async () => {
    setEnv(fakeEnv({ canEdit: false, user: 'kenji' }))
    replies = [{ events: [done([{ type: 'tool_use', id: 'v1', name: 'set_star', input: { id: 'tokyo-bar', starred: true } }], 'tool_use')] },
      { events: [done([{ type: 'text', text: 'Only Alex can.' }])] }]
    await ask('star it')
    expect(lastUser().content).toEqual([{ type: 'tool_result', tool_use_id: 'v1', content: VIEWER_REFUSAL, is_error: true }])
    expect(getChat().thread.actions.v1).toBeUndefined()
  })

  it('Stop leaves no request open, and the next question carries the owed results first', async () => {
    replies = [{ events: [done([{ type: 'tool_use', id: 'd1', name: 'set_pace', input: { date: NOV2, pace: 'packed' } }], 'tool_use')] }]
    const p = ask('pack it')
    await vi.waitFor(() => expect(getChat().thread.actions.d1?.status).toBe('pending'))
    stop()
    await p
    expect(posts).toHaveLength(1)
    expect(getChat().notice).toEqual({ kind: 'note', text: 'Stopped.', retry: false }) // the calls are owed results: re-sending would fail
    expect(getChat().thread.actions.d1.status).toBe('stopped')
    replies = [{ events: [done([{ type: 'text', text: 'ok' }])] }]
    await ask('never mind')
    const c = lastUser().content
    expect(c[0]).toMatchObject({ type: 'tool_result', tool_use_id: 'd1', is_error: true })
    expect(String(c[1].text).startsWith('<context>')).toBe(true)
    expect(c[2]).toEqual({ type: 'text', text: 'never mind' })
  })

  it('shows budget and setup states, and Retry re-sends a dropped turn without the partial text', async () => {
    replies = [{ status: 429, json: { error: 'budget', message: 'Daily cap reached.' } }]
    await ask('q')
    expect(getChat().notice).toEqual({ kind: 'budget', text: 'Daily cap reached.', retry: false })
    replies = [{ status: 503, json: { error: 'not-configured' } }]
    await retry()
    expect(getChat().info?.configured).toBe(false)
    expect(getChat().notice).toBeNull()

    newChat()
    replies = [{ events: [['text', { t: 'Half an ans' }], ['error', { error: 'overloaded', message: 'Busy, try again.' }]] }]
    await ask('q2')
    expect(getChat().notice).toEqual({ kind: 'error', text: 'Busy, try again.', retry: true })
    expect(getChat().thread.messages).toHaveLength(1)
    replies = [{ events: [done([{ type: 'text', text: 'Whole answer.' }])] }]
    await retry()
    expect(posts.at(-1)!.messages).toEqual(posts.at(-2)!.messages)
    expect(getChat().thread.messages).toHaveLength(2)
  })

  it('Stop mid-answer offers Retry, which sends the question again unchanged', async () => {
    replies = [{ events: [['text', { t: 'Half an ans' }]], hang: true }]
    const p = ask('q')
    await vi.waitFor(() => expect(getChat().live).toBe('Half an ans'))
    stop()
    await p
    expect(getChat().notice).toEqual({ kind: 'note', text: 'Stopped.', retry: true })
    replies = [{ events: [done([{ type: 'text', text: 'Whole answer.' }])] }]
    await retry()
    expect(posts[1].messages).toEqual(posts[0].messages)
    expect(getChat().thread.messages).toHaveLength(2)
  })

  it('gives up on a connection silent for 30 s and offers Retry', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      replies = [{ events: [['text', { t: 'Half' }]], hang: true }]
      const p = ask('q')
      await vi.advanceTimersByTimeAsync(29_000)
      expect(getChat().busy).toBe(true)
      await vi.advanceTimersByTimeAsync(2_000)
      await p
      expect(getChat().notice).toEqual({ kind: 'error', text: 'The connection dropped before the answer finished.', retry: true })
    } finally { vi.useRealTimers() }
  })

  it('stops waiting the moment the device goes offline, keeping the question for Retry', async () => {
    const win = new EventTarget()
    vi.stubGlobal('addEventListener', win.addEventListener.bind(win))
    vi.stubGlobal('removeEventListener', win.removeEventListener.bind(win))
    replies = [{ events: [['text', { t: 'Half' }]], hang: true }]
    const p = ask('q')
    await vi.waitFor(() => expect(getChat().live).toBe('Half'))
    win.dispatchEvent(new Event('offline'))
    await p
    expect(getChat().notice).toMatchObject({ kind: 'offline', retry: true })
    expect(getChat().thread.messages).toHaveLength(1)
  })

  it("errors in the stream: a thread Claude can't use offers a new chat, a refused key shows setup, neither offers Retry", async () => {
    replies = [{ events: [['error', { error: 'bad-request', message: "Claude couldn't use this conversation. Start a new chat." }]] }]
    await ask('q')
    expect(getChat().notice).toEqual({ kind: 'error', text: "Claude couldn't use this conversation. Start a new chat.", retry: false })
    expect(getChat().full).toBe(true)
    newChat()
    expect(getChat().full).toBe(false)
    replies = [{ events: [['error', { error: 'not-configured', message: 'The key was refused.' }]] }]
    await ask('q')
    expect(getChat().info?.configured).toBe(false)
    expect(getChat().notice).toBeNull()
  })

  it('New chat while a card waits hands back a thread with that card stopped, so Undo brings back no dead buttons', async () => {
    replies = [{ events: [done([{ type: 'tool_use', id: 'k1', name: 'set_pace', input: { date: NOV2, pace: 'chill' } }], 'tool_use')] }]
    const p = ask('make it chill')
    await vi.waitFor(() => expect(getChat().thread.actions.k1?.status).toBe('pending'))
    const old = newChat()
    await p
    expect(old.actions.k1.status).toBe('stopped')
    expect(getChat().notice).toBeNull()
    restoreThread(old)
    expect(getChat().thread.actions.k1.status).toBe('stopped')
  })

  it('asks a friend before changing their own plan, then answers with what changed', async () => {
    setEnv(fakeEnv({ canEdit: false, user: 'jordan' }))
    replies = [{ events: [done([{ type: 'tool_use', id: 'f1', name: 'add_to_my_plan', input: { id: 'tokyo-ramen', date: NOV2, slot: 'evening' } }], 'tool_use')] },
      { events: [done([{ type: 'text', text: 'Added.' }])] }]
    const p = ask('add ramen tonight for me')
    await vi.waitFor(() => expect(getChat().thread.actions.f1?.status).toBe('pending'))
    expect(getChat().thread.actions.f1.label).toBe('Add Ramen Street to your plan for Mon, Nov 1, evening?')
    expect(getOverrides().pin).toBeUndefined()
    decide('f1', true)
    await p
    expect(lastUser().content).toEqual([{ type: 'tool_result', tool_use_id: 'f1', content: '{"ok":true,"id":"tokyo-ramen","date":"2027-11-01","slot":"evening"}' }])
    expect(getChat().thread.actions.f1).toMatchObject({ status: 'applied', chip: 'Added Ramen Street to your plan for Mon, Nov 1' })
  })

  it("asks a friend before saying they're in, then saves it on Apply", async () => {
    setEnv(fakeEnv({ canEdit: false, user: 'kenji' }))
    replies = [{ events: [done([{ type: 'tool_use', id: 'g1', name: 'set_going', input: { id: 'seoul-market', going: true } }], 'tool_use')] },
      { events: [done([{ type: 'text', text: "You're in." }])] }]
    const p = ask("I'm in for the market")
    await vi.waitFor(() => expect(getChat().thread.actions.g1?.status).toBe('pending'))
    expect(localStorage.getItem('rsvp')).toBeNull()
    decide('g1', true)
    await p
    expect(lastUser().content).toEqual([{ type: 'tool_result', tool_use_id: 'g1', content: '{"ok":true,"id":"seoul-market","going":true}' }])
    expect(JSON.parse(localStorage.getItem('rsvp')!)).toEqual({ 'seoul-market': ['kenji'] })
  })

  it('saves the thread per user; a card left waiting comes back as not applied', () => {
    localStorage.setItem('ask-thread:u', JSON.stringify({ messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }], times: [1], actions: { x: { status: 'pending', label: 'L' } } }))
    openThread('u')
    expect(getChat().thread.actions.x.status).toBe('stopped')
    expect(toTurns(getChat().thread)).toHaveLength(1)
    expect(getChat().full).toBe(false)
    openThread('t')
  })

  it('offers a new chat once the thread passes 1 MB in UTF-8, counting Japanese as 3 bytes', () => {
    const big = (s: string) => JSON.stringify({ messages: [{ role: 'user', content: [{ type: 'text', text: s }] }], times: [], actions: {} })
    localStorage.setItem('ask-thread:ja', big('日'.repeat(340_000))) // 340k characters, about 1 MB as bytes
    openThread('ja')
    expect(getChat().full).toBe(true)
    localStorage.setItem('ask-thread:en', big('a'.repeat(340_000)))
    openThread('en')
    expect(getChat().full).toBe(false)
    openThread('t')
  })
})

describe('model tiers', () => {
  it('starts on Standard, sends the tier, keeps it for the chat and records the model of each answer', async () => {
    expect(chatTier()).toBe('standard')
    replies = [{ events: [['done', { content: [{ type: 'text', text: 'Hi' }], stop_reason: 'end_turn', model: 'claude-sonnet-5-5' }]] }]
    await ask('hello')
    expect(posts[0].tier).toBe('standard')
    expect(getChat().thread.tier).toBe('standard')
    expect(toTurns(getChat().thread).at(-1)?.model).toBe('claude-sonnet-5-5')
  })

  it('picking another tier in a started chat begins a new chat on it; Undo can bring the old one back', async () => {
    replies = [{ events: [done([{ type: 'text', text: 'Hi' }])] }]
    await ask('hello')
    const old = pickTier('best')!
    expect(old.messages).toHaveLength(2)
    expect(getChat().thread.messages).toHaveLength(0)
    expect(chatTier()).toBe('best')
    replies = [{ events: [done([{ type: 'text', text: 'Deep' }])] }]
    await ask('plan tomorrow')
    expect(posts.at(-1)!.tier).toBe('best')
    newChat()
    restoreThread(old)
    expect(getChat().thread.tier).toBe('standard') // a chat keeps the tier it started on
  })
})
