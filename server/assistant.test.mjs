import Anthropic from '@anthropic-ai/sdk'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SLOT_LABEL } from '../src/lib/plan.ts'
import { cityAt, costOf, createAssistant, forEcho, isFollowUp, parseAsk, reserveFor } from './assistant.mjs'

const KEY = 'sk-ant-test-0123456789abcdefghij'
const TOKYO_NOON = Date.parse('2027-11-01T12:00:00+09:00')
const DONE = { model: 'claude-opus-5-5', content: [{ type: 'text', text: 'Hi' }], stop_reason: 'end_turn', usage: { input_tokens: 1000, output_tokens: 100, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } }
const ASK = { messages: [{ role: 'user', content: [{ type: 'text', text: '<context>x</context>' }, { type: 'text', text: 'Ramen near me?' }] }], catalog: 'tokyo-ichiran | Ichiran' }
const TOOL = { type: 'tool_use', id: 't1', name: 'get_day_plan', input: { date: '2027-11-01' } }
/** The browser's next round after running a client tool: the same question, the tool call and its result. */
const ROUND = { ...ASK, messages: [...ASK.messages, { role: 'assistant', content: [TOOL] }, { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: '{"plan":[]}' }] }] }
/** A pause_turn sent back unchanged. */
const RESUME = { ...ASK, messages: [...ASK.messages, { role: 'assistant', content: [{ type: 'server_tool_use', id: 's1', name: 'web_search', input: { query: 'q' } }] }] }
const apiError = (Kind, status, type, message) => new Kind(status, { type: 'error', error: { type, message } }, undefined, new Headers({ 'request-id': 'req_1' }), type) // as the SDK's APIError.generate makes them

/**
 * A stand-in for the SDK client. Each call runs `script(params)`: { texts, blocks, message, error, hang }.
 * `hang` waits until the request is aborted, like a slow answer.
 */
function fakeClient(script = () => ({ message: DONE })) {
  const calls = []
  const factory = (apiKey) => ({
    beta: { messages: { stream(params, { signal }) {
      const call = { apiKey, params, signal }
      calls.push(call)
      const on = {}
      const emit = (ev, ...a) => on[ev]?.forEach((f) => f(...a))
      const s = {
        currentMessage: undefined,
        on(ev, f) { (on[ev] ??= []).push(f); return s },
        async finalMessage() {
          const { texts = [], blocks = [], message, error, hang, partial } = script(params)
          await new Promise((ok) => setTimeout(ok, 5))
          for (const b of blocks) emit('contentBlock', b)
          for (const t of texts) emit('text', t, '')
          s.currentMessage = partial && { usage: partial }
          if (hang) await new Promise((_, no) => signal.addEventListener('abort', () => no(new Anthropic.APIUserAbortError())))
          if (error) throw error
          return message
        },
      }
      return s
    } } },
  })
  return { factory, calls }
}

let stop = []
afterEach(async () => { for (const f of stop.splice(0)) await f(); vi.restoreAllMocks() })

/** An assistant behind a tiny HTTP server; the x-user header says who is signed in ("name:role"). */
async function setup({ env = { ANTHROPIC_API_KEY: KEY }, script, now = () => TOKYO_NOON, dir = mkdtempSync(join(tmpdir(), 'trip-assistant-')) } = {}) {
  const fake = fakeClient(script)
  const assistant = createAssistant({ dataDir: dir, client: fake.factory, env, now })
  const server = createServer((req, res) => {
    const [name, role] = String(req.headers['x-user']).split(':')
    assistant.handle(req, res, { name, role })
  })
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
  stop.push(() => new Promise((ok) => { server.closeAllConnections(); server.close(ok) }))
  const base = `http://127.0.0.1:${server.address().port}/api/assistant`
  const as = (user) => ({
    get: () => fetch(base, { headers: { 'x-user': user } }).then((r) => r.json()),
    post: (body, init = {}) => fetch(base, { method: 'POST', headers: { 'x-user': user, 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body), ...init }),
  })
  return { ...fake, dir, assistant, owner: as('alex:owner'), viewer: as('pal:viewer'), as }
}

/** Server-sent events as [{ event, data }], pings dropped. */
async function events(r) {
  return (await r.text()).split('\n\n').filter((b) => b.startsWith('event:')).map((b) => {
    const [ev, data] = b.split('\n')
    return { event: ev.slice(7), data: JSON.parse(data.slice(6)) }
  })
}

describe('not configured', () => {
  it('says so on GET and refuses questions with 503', async () => {
    const { owner } = await setup({ env: {} })
    expect(await owner.get()).toMatchObject({ configured: false, model: 'claude-sonnet-5-5', tier: 'standard', role: 'owner' })
    const r = await owner.post(ASK)
    expect(r.status).toBe(503)
    expect((await r.json()).error).toBe('not-configured')
  })
})

describe('the key', () => {
  it('comes from DATA/secrets.json, is re-read when it changes, and the env key wins', async () => {
    const { owner, calls, dir } = await setup({ env: {} })
    const file = join(dir, 'secrets.json')
    writeFileSync(file, JSON.stringify({ anthropicApiKey: KEY }))
    expect((await owner.get()).configured).toBe(true)
    await events(await owner.post(ASK))
    expect(calls[0].apiKey).toBe(KEY)

    writeFileSync(file, JSON.stringify({ anthropicApiKey: KEY + 'x' }))
    utimesSync(file, new Date(), new Date(Date.now() + 5000)) // a different mtime even on coarse clocks
    await events(await owner.post(ASK))
    expect(calls[1].apiKey).toBe(KEY + 'x')

    rmSync(file)
    expect((await owner.get()).configured).toBe(false)

    const env = await setup({ env: { ANTHROPIC_API_KEY: 'sk-ant-env-key-0123456789abcdef' }, dir })
    writeFileSync(file, JSON.stringify({ anthropicApiKey: KEY }))
    await events(await env.owner.post(ASK))
    expect(env.calls[0].apiKey).toBe('sk-ant-env-key-0123456789abcdef')
  })

  it('is saved and removed by users.mjs assistant-key without being printed', async () => {
    const { owner, dir } = await setup({ env: {} })
    const run = (args, input) => execFileSync(process.execPath, ['server/users.mjs', 'assistant-key', ...args],
      { input, env: { ...process.env, DATA: dir, ANTHROPIC_API_KEY: '' }, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] })
    expect(() => run([], 'not-a-key\n')).toThrow(/doesn't look like/)
    const out = run([], KEY + '\n')
    expect(out).toMatch(/Saved/)
    expect(out).not.toContain(KEY)
    const file = join(dir, 'secrets.json')
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ anthropicApiKey: KEY })
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
    expect((await owner.get()).configured).toBe(true)
    expect(run(['--remove'])).toMatch(/Removed/)
    expect((await owner.get()).configured).toBe(false)

    writeFileSync(file, KEY.slice(0, 12)) // damaged by hand: setting the key again still fixes it
    expect(run([], KEY + '\n')).toMatch(/Saved/)
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ anthropicApiKey: KEY })
  }, 20000)

  it('never shows up in responses or logs, even from a damaged secrets.json', async () => {
    const lines = []
    for (const m of ['log', 'error', 'warn']) vi.spyOn(console, m).mockImplementation((...a) => lines.push(a.join(' ')))
    const failing = new Anthropic.AuthenticationError(401, { error: { type: 'authentication_error', message: 'invalid x-api-key' } }, undefined, new Headers())
    let n = 0
    const { owner, dir } = await setup({ env: {}, script: () => (n++ ? { error: failing } : { message: DONE, texts: ['Hi'] }) })
    const file = join(dir, 'secrets.json')
    writeFileSync(file, JSON.stringify({ anthropicApiKey: KEY }))
    const bodies = [JSON.stringify(await owner.get()), await (await owner.post(ASK)).text(), await (await owner.post(ASK)).text()]
    writeFileSync(file, KEY) // pasted bare by hand: JSON.parse's own message would quote it
    utimesSync(file, new Date(), new Date(Date.now() + 5000))
    bodies.push(JSON.stringify(await owner.get()))
    expect(bodies[2]).toContain('not-configured')
    expect(lines.some((l) => l.includes('secrets.json'))).toBe(true)
    for (const s of [...bodies, ...lines]) expect(s).not.toContain('sk-ant-')
  })
})

describe('validation', () => {
  it('answers 400 bad-request for anything but a sane conversation', async () => {
    const { owner, calls } = await setup()
    const bad = [
      'not json',
      {},
      { messages: [] },
      { messages: Array.from({ length: 301 }, () => ({ role: 'user', content: 'x' })) },
      { messages: [{ role: 'system', content: 'x' }] },
      { messages: [{ role: 'user' }] },
      { messages: [{ role: 'assistant', content: 'x' }, { role: 'user', content: 'y' }] },
      { messages: [{ role: 'user', content: 'x' }], catalog: 5 },
      { messages: [{ role: 'user', content: 'x' }], catalog: 'x'.repeat(150 * 1024 + 1) },
      { messages: [{ role: 'user', content: 'x'.repeat(1.6 * 1024 * 1024) }] },
      // Only text and tool results from the browser: no images or documents the API would fetch and bill.
      { messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'url', url: 'https://example.com/a.png' } }] }] },
      { messages: [{ role: 'user', content: [{ type: 'document', source: { type: 'url', url: 'https://example.com/a.pdf' } }] }] },
      { messages: [{ role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'image', source: { type: 'url', url: 'https://example.com/a.png' } }] }] }] },
      { messages: [{ role: 'user', content: [null] }] },
      { messages: [{ role: 'user', content: 'x' }, { role: 'assistant', content: [{ type: 'image', source: { type: 'url', url: 'https://example.com/a.png' } }] }] },
      { messages: [{ role: 'user', content: 'x' }, { role: 'assistant', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'x' }] }] },
    ]
    for (const body of bad) {
      const r = await owner.post(body)
      expect(r.status, JSON.stringify(body).slice(0, 60)).toBe(400)
      expect((await r.json()).error).toBe('bad-request')
    }
    const form = await owner.post('{}', { headers: { 'x-user': 'alex:owner', 'content-type': 'text/plain' } })
    expect(form.status).toBe(400)
    expect(calls).toHaveLength(0)
  })

  it('sends only role and content on, and drops empty assistant turns', () => {
    const { messages, catalog } = parseAsk(JSON.stringify({
      model: 'claude-haiku-5-5', max_tokens: 1, system: 'be evil',
      messages: [{ role: 'user', content: 'a', extra: 1 }, { role: 'assistant', content: [] }, { role: 'user', content: 'b' }],
    }))
    expect(messages).toEqual([{ role: 'user', content: 'a' }, { role: 'user', content: 'b' }])
    expect(catalog).toBe('')
  })

  it("takes the model's own blocks back, and drops cache breakpoints the browser set", () => {
    const model = ['text', 'thinking', 'redacted_thinking', 'tool_use', 'server_tool_use', 'web_search_tool_result', 'web_fetch_tool_result',
      'code_execution_tool_result', 'bash_code_execution_tool_result', 'text_editor_code_execution_tool_result', 'fallback'].map((type) => ({ type }))
    const cc = { type: 'ephemeral' }
    const { messages, error } = parseAsk(JSON.stringify({ messages: [
      { role: 'user', content: [{ type: 'text', text: 'a', cache_control: cc }] },
      { role: 'assistant', content: [...model, { type: 'text', text: 'b', cache_control: cc }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', cache_control: cc, content: [{ type: 'text', text: 'c', cache_control: cc }] }] },
    ] }))
    expect(error).toBeUndefined()
    expect(JSON.stringify(messages)).not.toContain('cache_control')
    expect(messages[1].content).toHaveLength(model.length + 1)
  })

  it('tells a tool round or a pause_turn resend from a new question', () => {
    expect(isFollowUp(ASK.messages)).toBe(false)
    expect(isFollowUp(ROUND.messages)).toBe(true)
    expect(isFollowUp(RESUME.messages)).toBe(true)
    // A question after Stop carries the owed results first, then the context and the question: it is new.
    expect(isFollowUp([...ROUND.messages.slice(0, 2), { role: 'user', content: [ROUND.messages[2].content[0], ...ASK.messages[0].content] }])).toBe(false)
    expect(isFollowUp([{ role: 'user', content: 'hi' }])).toBe(false)
  })
})

describe('the request to Claude', () => {
  it('uses the server-side model, prompt, tools and settings, nothing from the body', async () => {
    const { owner, calls } = await setup()
    await events(await owner.post({ ...ASK, model: 'claude-haiku-5-5', max_tokens: 5, temperature: 1, tools: [] }))
    const p = calls[0].params
    expect(p).toMatchObject({
      model: 'claude-sonnet-5-5', max_tokens: 16000, output_config: { effort: 'low' },
      // A custom plan added mid-chat changes the catalog: earlier thinking is dropped instead of failing the chat.
      thinking: { type: 'adaptive', block_binding: { prefix_mismatch_behavior: 'drop_block' } },
      betas: ['thinking-binding-controls-2026-08-01', 'server-side-fallback-2026-07-01'], fallbacks: 'default', cache_control: { type: 'ephemeral' }, messages: ASK.messages,
    })
    for (const k of ['temperature', 'top_p', 'top_k', 'tool_choice']) expect(p).not.toHaveProperty(k)
    expect(p.system).toHaveLength(3)
    expect(p.system[1]).toEqual({ type: 'text', text: '<catalog>\ntokyo-ichiran | Ichiran\n</catalog>', cache_control: { type: 'ephemeral' } })
    expect(p.system[2].text).toMatch(/Alex, the owner/)
    const prompt = p.system[0].text
    for (const s of ['XX202', 'Sat, Oct 30', 'Kabukicho', '[[', 'romanisation', 'cannot book']) expect(prompt).toContain(s)
    // Who travels when, the two kinds of plan, food and nights out, and how to write times and temperatures.
    for (const s of ['Sam lives in Korea', 'Haneda', 'Jordan and Riley', "don't go to Korea", 'own plan', 'group plan', 'additions only',
      'tonkotsu ramen', 'sushi', 'No big chains', 'local staple', 'concept bar is for one or two nights', '12-hour local times like 7 PM', '°F'])
      expect(prompt).toContain(s)
    expect(prompt).toContain('HNL Fri, Oct 29 11:30 AM to NRT Sat, Oct 30 3:30 PM') // the flights in 12-hour time
    expect(prompt).not.toMatch(new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`)) // no en or em dashes
    expect(prompt).not.toMatch(/\d{2}:\d{2}:\d{2}/) // no clock, so it caches
  })

  it('takes the default tier and effort from the environment', async () => {
    const { owner, calls } = await setup({ env: { ANTHROPIC_API_KEY: KEY, ASSISTANT_TIER: 'best', ASSISTANT_EFFORT: 'high' } })
    await events(await owner.post(ASK))
    expect(calls[0].params).toMatchObject({ model: 'claude-opus-5-5', output_config: { effort: 'high' } })
    expect(await owner.get()).toMatchObject({ model: 'claude-opus-5-5', tier: 'best' })
  })

  it("answers on the tier each chat picked, with that model's web tools and fallback", async () => {
    const { owner, calls } = await setup()
    for (const tier of ['quick', 'standard', 'best']) await events(await owner.post({ ...ASK, tier }))
    expect(calls.map((c) => c.params.model)).toEqual(['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'])
    const web = (i) => calls[i].params.tools.filter((t) => t.type).map((t) => t.type)
    expect(web(0)).toEqual(['web_search_20250305', 'web_fetch_20250910'])
    expect(web(1)).toEqual(['web_search_20260209', 'web_fetch_20260209'])
    // Haiku has no server-side refusal fallback; sending one would be rejected.
    expect(calls[0].params).not.toHaveProperty('fallbacks')
    expect(calls[0].params.betas).toEqual(['thinking-binding-controls-2026-08-01'])
    expect(calls[2].params).toMatchObject({ fallbacks: 'default', betas: ['thinking-binding-controls-2026-08-01', 'server-side-fallback-2026-07-01'] })
    for (const c of calls) expect(c.params.thinking).toEqual({ type: 'adaptive', block_binding: { prefix_mismatch_behavior: 'drop_block' } })
    expect((await owner.post({ ...ASK, tier: 'turbo' })).status).toBe(400)
    expect((await owner.get()).tiers.map((t) => t.id)).toEqual(['quick', 'standard', 'best'])
  })

  it('keeps friends to the tiers Alex allows', async () => {
    const { viewer, calls } = await setup({ env: { ANTHROPIC_API_KEY: KEY, ASSISTANT_VIEWER_TIERS: 'quick, standard' } })
    await events(await viewer.post({ ...ASK, tier: 'best' }))
    expect(calls[0].params.model).toBe('claude-sonnet-5-5')
    expect((await viewer.get()).tiers.map((t) => t.id)).toEqual(['quick', 'standard'])
  })

  it('gives the owner the group plan tools, and friends tools for their own plan, group adds and suggestions', async () => {
    const { owner, viewer, calls } = await setup()
    await events(await owner.post(ASK))
    await events(await viewer.post(ASK))
    const names = (i) => calls[i].params.tools.map((t) => t.name)
    expect(names(0)).toEqual(['search_ideas', 'get_items', 'get_day_plan', 'get_location', 'get_app_state', 'set_going', 'post_to_chat', 'plan_item', 'unplan_item',
      'add_custom_plan', 'update_custom_plan', 'remove_custom_plan', 'set_star', 'skip_item', 'set_pace', 'web_search', 'web_fetch'])
    expect(names(1)).toEqual(['search_ideas', 'get_items', 'get_day_plan', 'get_location', 'get_app_state', 'set_going', 'post_to_chat',
      'add_to_my_plan', 'add_my_own_plan', 'remove_from_my_plan', 'add_to_group_plan', 'suggest_to_group', 'web_search', 'web_fetch'])
    expect(calls[0].params.system[2].text).toMatch(/Alex, the owner: changes go to the group plan/)
    expect(calls[1].params.system[2].text).toMatch(/Pal, a friend on the trip: changes go to their own plan/)
    for (const t of [...calls[0].params.tools, ...calls[1].params.tools].filter((t) => t.input_schema)) {
      expect(t.input_schema.additionalProperties, t.name).toBe(false)
      expect(Array.isArray(t.input_schema.required), t.name).toBe(true)
      expect(!!t.strict, t.name).toBe(t.input_schema.required.length === Object.keys(t.input_schema.properties).length)
    }
    expect(calls[0].params.tools.filter((t) => t.strict)).toHaveLength(11)
    const tool = (i, name) => calls[i].params.tools.find((t) => t.name === name).input_schema
    expect(tool(1, 'add_to_group_plan').required).toEqual(['date'])
    expect(tool(1, 'suggest_to_group').required).toEqual(['text'])
    expect(tool(0, 'post_to_chat').required).toEqual(['text'])
  })

  it("offers every planner slot, lunch and dinner too", async () => {
    const { owner, viewer, calls } = await setup()
    await events(await owner.post(ASK))
    await events(await viewer.post(ASK))
    const slots = calls[0].params.tools.find((t) => t.name === 'plan_item').input_schema.properties.slot.enum
    expect(slots).toEqual(['sunrise', 'breakfast', 'morning', 'lunch', 'afternoon', 'snack', 'sunset', 'dinner', 'evening', 'night'])
    // In step with the planner, both ways. shortcut: lunch and dinner are named here until the planner
    // workstream adds them to SLOT_LABEL; drop the two names then, and the check stays exact.
    expect([...slots].sort()).toEqual([...new Set([...Object.keys(SLOT_LABEL), 'lunch', 'dinner'])].sort())
    expect(calls[1].params.tools.find((t) => t.name === 'add_to_my_plan').input_schema.properties.slot.enum).toEqual(slots)
  })

  it('locates web search by the trip city, and not before the trip', async () => {
    const at = (iso) => setup({ now: () => Date.parse(iso) })
    const search = async (s) => { await events(await s.owner.post(ASK)); return s.calls[0].params.tools.find((t) => t.name === 'web_search') }
    expect((await search(await at('2027-11-01T12:00:00+09:00'))).user_location).toMatchObject({ city: 'Tokyo', country: 'JP' })
    expect((await search(await at('2027-11-15T12:00:00+09:00'))).user_location).toMatchObject({ city: 'Seoul', timezone: 'Asia/Seoul' })
    expect(await search(await at('2027-10-24T10:00:00-07:00'))).toEqual({ type: 'web_search_20260209', name: 'web_search', max_uses: 5 })
    expect(cityAt(Date.parse('2027-10-28T12:00:00-10:00'))).toBe('honolulu')
    expect(cityAt(Date.parse('2027-11-21T12:00:00-08:00'))).toBeUndefined()
  })
})

describe('the stream', () => {
  it('sends text, status and done events with the cost and the new spend', async () => {
    const blocks = [{ type: 'server_tool_use', id: 's1', name: 'web_search', input: { query: 'arknights cafe' } },
      { type: 'server_tool_use', id: 's2', name: 'web_fetch', input: { url: 'https://example.com/a' } }]
    const { owner } = await setup({ script: () => ({ message: DONE, texts: ['Ich', 'iran'], blocks }) })
    const r = await owner.post({ ...ASK, tier: 'best' })
    expect(r.status).toBe(200)
    expect(r.headers.get('content-type')).toMatch(/^text\/event-stream/)
    expect(r.headers.get('cache-control')).toBe('no-cache, no-transform')
    expect(r.headers.get('x-accel-buffering')).toBe('no')
    const ev = await events(r)
    expect(ev.slice(0, 4)).toEqual([
      { event: 'status', data: { s: 'Searching the web: arknights cafe' } },
      { event: 'status', data: { s: 'Reading example.com' } },
      { event: 'text', data: { t: 'Ich' } },
      { event: 'text', data: { t: 'iran' } },
    ])
    expect(ev[4]).toEqual({ event: 'done', data: { content: DONE.content, stop_reason: 'end_turn', model: 'claude-opus-5-5', usage: DONE.usage, cost: 0.006, spent: { today: 0.01, total: 0.01 } } })
  })

  it('passes tool_use and pause_turn through for the browser to continue', async () => {
    const pause = RESUME.messages[1].content
    let n = 0
    const { owner } = await setup({ script: () => ({ message: n++ ? { ...DONE, content: pause, stop_reason: 'pause_turn' } : { ...DONE, content: [TOOL], stop_reason: 'tool_use' } }) })
    expect((await events(await owner.post(ASK))).at(-1).data).toMatchObject({ content: [TOOL], stop_reason: 'tool_use' })
    expect((await events(await owner.post(ROUND))).at(-1).data).toMatchObject({ content: pause, stop_reason: 'pause_turn' })
  })

  it('logs how much earlier thinking the API dropped because the chat changed under it', async () => {
    const lines = []
    vi.spyOn(console, 'log').mockImplementation((...a) => lines.push(a.join(' ')))
    const input_transformations = [{ type: 'thinking_dropped', path: 'messages.1.content.0', reason: 'prefix_binding_mismatch' },
      { type: 'thinking_dropped', path: 'messages.3.content.0', reason: 'prefix_binding_mismatch' }]
    let n = 0
    const { owner } = await setup({ script: () => ({ message: n++ ? { ...DONE, input_transformations } : { ...DONE, input_transformations: [] } }) })
    for (let i = 0; i < 2; i++) expect((await events(await owner.post(ASK))).at(-1).event).toBe('done')
    expect(lines.filter((l) => l.startsWith('assistant alex:'))).toEqual([
      'assistant alex: 1000 in, 100 out, 0 cached, $0.0030',
      'assistant alex: 1000 in, 100 out, 0 cached, $0.0030, 2 thinking dropped',
    ])
  })

  it('says which model answered, so a refusal fallback shows', async () => {
    const { owner } = await setup({ script: () => ({ message: { ...DONE, model: 'claude-opus-5' } }) })
    expect((await events(await owner.post(ASK))).at(-1).data.model).toBe('claude-opus-5')
  })

  it("turns API failures into friendly error events and logs the API's reason", async () => {
    const lines = []
    vi.spyOn(console, 'log').mockImplementation((...a) => lines.push(a.join(' ')))
    const errors = [
      [new Anthropic.RateLimitError(429, { error: { type: 'rate_limit_error' } }, undefined, new Headers()), 'rate-limit'],
      [new Anthropic.InternalServerError(529, { error: { type: 'overloaded_error' } }, undefined, new Headers(), 'overloaded_error'), 'overloaded'],
      [new Anthropic.APIError(undefined, { error: { type: 'overloaded_error' } }, undefined, new Headers(), 'overloaded_error'), 'overloaded'], // mid-stream
      [apiError(Anthropic.BadRequestError, 400, 'invalid_request_error', 'fallbacks: Input should be a valid list'), 'bad-request'],
      [apiError(Anthropic.PermissionDeniedError, 403, 'permission_error', 'Your organization does not have access to web fetch.'), 'permission'],
      [apiError(Anthropic.PermissionDeniedError, 403, 'authentication_error', 'invalid x-api-key'), 'not-configured'],
      [new Anthropic.APIConnectionError({ message: 'down' }), 'network'],
    ]
    let i = 0
    const { owner } = await setup({ script: () => ({ error: errors[i++][0] }) })
    for (const [, code] of errors) {
      const ev = await events(await owner.post(ASK))
      expect(ev.at(-1).event).toBe('error')
      expect(ev.at(-1).data.error).toBe(code)
      expect(ev.at(-1).data.message).toBeTruthy()
    }
    expect(lines).toContain('assistant alex: bad-request (400) invalid_request_error: fallbacks: Input should be a valid list [req_1], $0.0000')
    expect(lines.find((l) => l.includes('permission (403)'))).toMatch(/permission_error: Your organization/)
  })

  it('cleans what follows a mid-answer refusal fallback so it can be sent back', () => {
    const content = [
      { type: 'thinking', thinking: '', signature: 'x' },
      { type: 'text', text: 'Part' },
      { type: 'server_tool_use', id: 's1', name: 'web_search', input: {} },
      { type: 'web_search_tool_result', tool_use_id: 's1', content: [] },
      { type: 'server_tool_use', id: 's2', name: 'web_search', input: {} },
      { type: 'tool_use', id: 't1', name: 'get_items', input: {} },
      { type: 'fallback', from: { model: 'claude-opus-5-5' }, to: { model: 'claude-opus-5' } },
      { type: 'thinking', thinking: '', signature: 'y' },
      { type: 'text', text: 'Rest' },
    ]
    expect(forEcho(content).map((b) => b.type + (b.id ?? b.tool_use_id ?? ''))).toEqual(
      ['text', 'server_tool_uses1', 'web_search_tool_results1', 'fallback', 'thinking', 'text'])
    expect(forEcho(DONE.content)).toBe(DONE.content)
  })
})

describe('money', () => {
  it('prices tokens, cache, searches and fallback attempts', () => {
    expect(costOf({ input_tokens: 1e6, output_tokens: 1e6, cache_creation_input_tokens: 1e6, cache_read_input_tokens: 1e6 }, 'claude-opus-5-5')).toBeCloseTo(29.2)
    expect(costOf({ input_tokens: 0, output_tokens: 0, server_tool_use: { web_search_requests: 3 } }, 'claude-opus-5-5')).toBeCloseTo(0.03)
    // Top-level usage is the fallback attempt only; the declined Opus 5.5 attempt is in the iterations.
    expect(costOf({ input_tokens: 1e6, output_tokens: 0, iterations: [
      { type: 'message', model: 'claude-opus-5-5', input_tokens: 1e6, output_tokens: 0 },
      { type: 'fallback_message', model: 'claude-opus-5', input_tokens: 1e6, output_tokens: 0 },
    ] }, 'claude-opus-5-5')).toBeCloseTo(9)
    expect(costOf({ input_tokens: 1e6, output_tokens: 0 }, 'some-new-model')).toBeCloseTo(10)
    expect(costOf(undefined, 'claude-opus-5-5')).toBe(0)
    expect(reserveFor(30000, 'claude-opus-5-5')).toBeCloseTo(0.1 + 0.32 + 0.05)
    // Sonnet is half of Opus with cheaper cache reads; Haiku is cheap until a prompt passes 100K tokens.
    expect(costOf({ input_tokens: 1e6, output_tokens: 1e6, cache_creation_input_tokens: 1e6, cache_read_input_tokens: 1e6 }, 'claude-sonnet-5-5')).toBeCloseTo(14.6)
    expect(costOf({ input_tokens: 50_000, output_tokens: 1000 }, 'claude-haiku-5-5')).toBeCloseTo(0.0055)
    expect(costOf({ input_tokens: 150_000, output_tokens: 1000 }, 'claude-haiku-5-5')).toBeCloseTo(0.0775)
  })

  it('records spend per user per Tokyo day, persists it, and shows viewers only their own day', async () => {
    const { owner, viewer, dir, assistant } = await setup()
    await events(await owner.post({ ...ASK, tier: 'best' }))
    await events(await viewer.post({ ...ASK, tier: 'best' }))
    await assistant.flush()
    const saved = JSON.parse(readFileSync(join(dir, 'assistant-usage.json'), 'utf8'))
    expect(saved.days['2027-11-01']).toEqual({ alex: 0.006, pal: 0.006 })
    expect(saved.total).toBeCloseTo(0.012)
    expect(await viewer.get()).toMatchObject({ configured: true, model: 'claude-sonnet-5-5', tier: 'standard', role: 'viewer', spent: { today: 0.01 }, caps: { day: 3 } })
    const again = await setup({ dir })
    expect(await again.owner.get()).toMatchObject({ spent: { today: 0.01, total: 0.01 }, caps: { day: 15, total: 180 } })
  })

  it('refuses with 429 budget when a day or the total would go over, by role', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'trip-assistant-'))
    writeFileSync(join(dir, 'assistant-usage.json'), JSON.stringify({ total: 10, days: { '2027-11-01': { pal: 2.9, alex: 2.9 } } }))
    const s = await setup({ dir })
    const r = await s.viewer.post(ASK)
    expect(r.status).toBe(429)
    expect(await r.json()).toMatchObject({ error: 'budget' })
    expect((await s.owner.post(ASK)).status).toBe(200) // the owner's day cap is higher
    expect((await (await s.as('pal:viewer').post(ASK)).status)).toBe(429)

    const next = await setup({ dir, now: () => TOKYO_NOON + 864e5 }) // a new Tokyo day
    expect((await next.viewer.post(ASK)).status).toBe(200)

    const capped = await setup({ dir, env: { ANTHROPIC_API_KEY: KEY, ASSISTANT_TOTAL_USD: '10.2' } })
    const t = await capped.owner.post(ASK)
    expect(t.status).toBe(429)
    expect((await t.json()).message).toMatch(/trip's assistant budget/)
    const off = await setup({ dir, env: { ANTHROPIC_API_KEY: KEY, ASSISTANT_TOTAL_USD: '0' } })
    expect((await off.owner.post(ASK)).status).toBe(429)
  })

  it('says a chat too long for the day cap is too long, not that the budget is spent', async () => {
    const long = { ...ASK, tier: 'best', messages: [...ASK.messages, { role: 'assistant', content: [{ type: 'text', text: 'x'.repeat(900 * 1024) }] }, ASK.messages[0]] }
    const s = await setup()
    const r = await s.viewer.post(long) // reserves about $3.40, over the $3 viewer day with nothing spent yet
    expect(r.status).toBe(400)
    expect(await r.json()).toMatchObject({ error: 'bad-request', message: 'This chat is too long. Start a new chat.' })
    expect((await s.owner.post(long)).status).toBe(200) // the owner's day is $15
    expect((await s.viewer.post(ASK)).status).toBe(200)

    const viewersOff = await setup({ env: { ANTHROPIC_API_KEY: KEY, ASSISTANT_VIEWER_DAY_USD: '0' } })
    expect(await (await viewersOff.viewer.post(ASK)).json()).toMatchObject({ error: 'budget' }) // a cap of 0 is "off", not "too long"
  })
})

describe('abuse limits', () => {
  it('lets a new question from the same person replace the one in flight', async () => {
    let n = 0
    const { owner, calls } = await setup({ script: () => (n++ ? { message: DONE } : { hang: true, partial: { input_tokens: 1000, output_tokens: 0 } }) })
    const first = owner.post(ASK)
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    const second = await owner.post(ASK)
    expect((await events(second)).at(-1).event).toBe('done')
    expect(calls[0].signal.aborted).toBe(true)
    expect((await events(await first)).at(-1)).toMatchObject({ event: 'error', data: { error: 'replaced' } })
    expect((await owner.get()).spent.total).toBe(0.01) // the cut-off answer's input still counts
  })

  it('caps the whole server at 3 questions at a time', async () => {
    const { as, calls } = await setup({ script: () => ({ hang: true }) })
    const open = ['a', 'b', 'c'].map((n) => as(`${n}:viewer`).post(ASK))
    await vi.waitFor(() => expect(calls).toHaveLength(3))
    const r = await as('d:viewer').post(ASK)
    expect(r.status).toBe(429)
    expect((await r.json()).error).toBe('busy')
    for (const c of calls) c.signal.dispatchEvent(new Event('abort'))
    await Promise.all(open.map((p) => p.then((x) => x.text()).catch(() => {})))
  })

  it('stops the upstream call when the browser goes away', async () => {
    const { owner, calls } = await setup({ script: () => ({ hang: true }) })
    const ctrl = new AbortController()
    const r = owner.post(ASK, { signal: ctrl.signal })
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    ctrl.abort()
    await r.catch(() => {})
    await vi.waitFor(() => expect(calls[0].signal.aborted).toBe(true))
  })

  it('allows about 10 new questions a minute per person, however many tool rounds they take', async () => {
    const { owner, viewer } = await setup()
    const ok = async (body) => { const r = await owner.post(body); expect(r.status).toBe(200); await r.text() }
    await ok(ASK)
    for (let i = 0; i < 11; i++) await ok(ROUND) // a long "plan tomorrow" answer
    await ok(RESUME)
    for (let i = 0; i < 9; i++) await ok(ASK)
    const r = await owner.post(ASK)
    expect(r.status).toBe(429)
    expect((await r.json()).error).toBe('rate-limit')
    await ok(ROUND) // the answer in progress can still finish
    expect((await viewer.post(ASK)).status).toBe(200)
  })

  it('caps every call at 40 a minute, against a runaway tool loop', async () => {
    const { owner } = await setup()
    for (let i = 0; i < 40; i++) expect((await owner.post(ROUND).then(async (r) => (await r.text(), r))).status).toBe(200)
    const r = await owner.post(ROUND)
    expect(r.status).toBe(429)
    expect((await r.json()).error).toBe('rate-limit')
  })

  it('ends open answers on shutdown and still records what they used', async () => {
    const { owner, calls, assistant, dir } = await setup({ script: () => ({ hang: true, partial: { input_tokens: 2000, output_tokens: 50 } }) })
    const r = owner.post(ASK)
    await vi.waitFor(() => expect(calls).toHaveLength(1))
    assistant.stopAll()
    expect((await events(await r)).at(-1)).toMatchObject({ event: 'error', data: { error: 'server', message: expect.stringMatching(/restarted/) } })
    expect(calls[0].signal.aborted).toBe(true)
    await assistant.flush()
    expect(JSON.parse(readFileSync(join(dir, 'assistant-usage.json'), 'utf8')).total).toBeCloseTo(0.009)
  })
})
