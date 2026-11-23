import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setTrip } from '../../data/trip'
import { addCustom, readCustom } from '../custom'
import { ownerName, tripOf } from '../lens'
import { getOverrides, pinItem, setOverrides, skipItem } from '../overrides'
import { instant } from '../time'
import { fakeBrowser, fakeEnv, ITEMS, NOV2 } from './fixtures.test-util'
import { applyChange, diffOverrides, prepareChange, restoreOverrides, runTool, undoChange } from './tools'

const run = async (name: string, input: Record<string, unknown>, env = fakeEnv()) => JSON.parse(await runTool(name, input, env))

beforeEach(() => { fakeBrowser(); setOverrides({}) })

describe('read tools', () => {
  it('search_ideas matches every word, filters, and sorts by distance near you', async () => {
    expect((await run('search_ideas', { query: 'ramen tokyo station' })).results.map((r: { id: string }) => r.id)).toEqual(['tokyo-ramen'])
    const near = await run('search_ideas', { city: 'tokyo', near_me: true, limit: 2 })
    expect(near.count).toBe(3) // the advice tip is left out without a query
    expect(near.results.map((r: { id: string }) => r.id)).toEqual(['tokyo-bar', 'tokyo-ramen'])
    expect(near.results[0].distance_m).toBeGreaterThan(3000)
    const open = await run('search_ideas', { city: 'tokyo', open_now: true }) // 20:05 on Nov 1: the museum has shut; best match first
    expect(open.results.map((r: { id: string }) => r.id)).toEqual(['tokyo-ramen', 'tokyo-bar'])
    expect((await run('search_ideas', { query: 'zzz' })).note).toMatch(/No match/)
    expect((await run('search_ideas', { date: '2027-11-04', tags: ['anime'] })).count).toBe(0) // only open Oct 31-Nov 2
    await expect(runTool('search_ideas', { date: 'Nov 4' }, fakeEnv())).rejects.toThrow('2027-11-04')
  })

  it('get_items gives details with stars, earlier visits and who is in', async () => {
    const [ramen, bar, unknown] = await run('get_items', { ids: ['tokyo-ramen', 'tokyo-bar', 'nope'] })
    expect(ramen).toMatchObject({ id: 'tokyo-ramen', starred: true, visited_before: ['2022-11-05'], open_now: 'yes' })
    expect(bar.going).toEqual(['kenji'])
    expect(unknown).toEqual({ id: 'nope', error: 'unknown id' })
    await expect(runTool('get_items', { ids: 'tokyo-ramen' }, fakeEnv())).rejects.toThrow('ids')
  })

  it('get_day_plan lists the day without sun markers, and refuses other dates', async () => {
    const p = await run('get_day_plan', { date: NOV2 })
    expect(p).toMatchObject({ plan: 'Group plan', city: 'tokyo', free: '8 AM-2 AM', pace: 'normal', sunrise: '6 AM', sunset: '4:46 PM', golden_hour: '6 AM-7 AM and 3:46 PM-4:46 PM' })
    expect(p.entries).toEqual([{ time: '9 PM-10:30 PM', title: 'Golden | Gai', id: 'tokyo-bar', slot: 'night', pinned: true, why: ['Starred'], going: ['kenji'] }])
    await expect(runTool('get_day_plan', { date: '2027-11-30' }, fakeEnv())).rejects.toThrow('not a trip day')
  })

  it('gives temperatures in °F, when an idea is planned, and which friend added it', async () => {
    setOverrides({ pin: { 'tokyo-bar': { date: NOV2, slot: 'night', by: 'jordan' } } })
    const env = fakeEnv({ weather: new Map([[NOV2, { code: 0, tmin: 10, tmax: 20, pop: 5 }]]) })
    const day = await run('get_day_plan', { date: NOV2 }, env)
    expect(day.weather).toBe('Clear, 50-68 °F, rain 5%')
    expect(day.entries[0].added_by).toBe('Jordan')
    const [bar, ramen] = await run('get_items', { ids: ['tokyo-bar', 'tokyo-ramen'] }, env)
    expect(bar.planned).toEqual({ date: NOV2, slot: 'night', added_by: 'Jordan', weather: 'Clear, 50-68 °F, rain 5%' })
    expect(ramen.planned).toBeUndefined()
    // Planned means on the plan on screen: the planner's own pick counts, a pin you skipped there doesn't.
    setOverrides({ pin: { 'tokyo-ramen': { date: NOV2, slot: 'evening' } }, skip: { [NOV2]: ['tokyo-ramen'] } })
    const [pick, skipped] = await run('get_items', { ids: ['tokyo-bar', 'tokyo-ramen'] }, env)
    expect(pick.planned).toEqual({ date: NOV2, slot: 'night', weather: 'Clear, 50-68 °F, rain 5%' })
    expect(skipped.planned).toBeUndefined()
  })

  it("get_app_state gives suggestions (a friend only their own), changes, who's in and bookings, without booking notes", async () => {
    localStorage.setItem('suggestions', JSON.stringify([
      { id: 'a', by: 'sam', at: '2027-10-23T05:00:00Z', text: 'Sapporo Nov 3-5', date: '2027-11-03' },
      { id: 'b', by: 'jordan', at: '2027-10-23T06:00:00Z', text: 'Karaoke', itemId: 'tokyo-bar' },
    ]))
    localStorage.setItem('activity', JSON.stringify([{ id: 'x', at: '2027-10-23T07:00:00Z', by: 'sam', text: 'Sam is in for Golden | Gai', kind: 'rsvp' }]))
    localStorage.setItem('bookings', JSON.stringify({ 'tokyo-ghibli-museum': { booked: true, note: 'CONF-123' } }))
    const owner = await run('get_app_state', {})
    expect(owner.suggestions_to_alex.map((s: { text: string }) => s.text)).toEqual(['Sapporo Nov 3-5', 'Karaoke'])
    expect(owner.suggestions_to_alex[1].idea_title).toBe('Golden | Gai')
    expect(owner.recent_changes[0].text).toMatch(/is in for/)
    expect(owner.going).toEqual([{ id: 'tokyo-bar', title: 'Golden | Gai', names: ['Kenji'] }])
    expect(owner.bookings[0]).toMatchObject({ id: 'tokyo-ghibli-museum', booked: true })
    expect(JSON.stringify(owner)).not.toContain('CONF-123')
    const friend = await run('get_app_state', {}, fakeEnv({ user: 'jordan', canEdit: false }))
    expect(friend.suggestions_to_alex.map((s: { text: string }) => s.text)).toEqual(['Karaoke'])
  })

  it('get_location rounds, unknown tools throw', async () => {
    expect(await run('get_location', {})).toEqual({ lat: 35.66, lon: 139.701 })
    await expect(runTool('rm_rf', {}, fakeEnv())).rejects.toThrow('Unknown tool')
  })

  it("set_going is a change that waits for a tap, not a read tool", async () => {
    await expect(runTool('set_going', { id: 'tokyo-bar', going: true }, fakeEnv())).rejects.toThrow('Unknown tool')
  })
})

describe("I'm in", () => {
  it("asks first, saves for the signed-in user, and Undo takes it back", async () => {
    const env = fakeEnv({ user: 'kenji', canEdit: false })
    expect(() => prepareChange('set_going', { id: 'tokyo-bar' }, env)).toThrow('going must be')
    const change = prepareChange('set_going', { id: 'seoul-market', going: true }, env)
    expect(change.label).toBe("Say you're in for Gwangjang Market?")
    expect(localStorage.getItem('rsvp')).toBeNull() // nothing until Apply
    const done = await applyChange(change, env)
    expect(JSON.parse(done.result)).toEqual({ ok: true, id: 'seoul-market', going: true })
    expect(JSON.parse(localStorage.getItem('rsvp')!)).toEqual({ 'seoul-market': ['kenji'] })
    await undoChange(done.undo!, env)
    expect(JSON.parse(localStorage.getItem('rsvp')!)).toEqual({ 'seoul-market': [] })
    // Already in (fakeEnv's rsvp has kenji on the bar): nothing to undo.
    expect((await applyChange(prepareChange('set_going', { id: 'tokyo-bar', going: true }, env), env)).undo).toBeUndefined()
  })
})

describe('owner changes', () => {
  it('reject bad input before any card shows', () => {
    const env = fakeEnv()
    expect(() => prepareChange('plan_item', { id: 'nope', date: NOV2, slot: 'night' }, env)).toThrow('No idea with id "nope"')
    expect(() => prepareChange('plan_item', { id: 'tokyo-bar', date: NOV2, slot: 'brunch' }, env)).toThrow('slot must be')
    expect(() => prepareChange('skip_item', { id: 'tokyo-bar', date: '2027-12-24' }, env)).toThrow('not a trip day')
    expect(() => prepareChange('add_custom_plan', { title: 'Dinner', date: NOV2, start: '7pm' }, env)).toThrow('"7pm" is not a time')
    expect(() => prepareChange('add_custom_plan', { title: 'x', date: NOV2, url: 'javascript:alert(1)' }, env)).toThrow('https')
    expect(() => prepareChange('remove_custom_plan', { id: 'tokyo-bar' }, env)).toThrow('not one of your own plans')
    expect(() => prepareChange('unplan_item', { id: 'tokyo-bar' }, env)).toThrow('not pinned')
  })

  it('plan_item pins, and Undo takes back only what it touched', async () => {
    const env = fakeEnv()
    skipItem('2027-11-03', 'tokyo-ramen')
    const change = prepareChange('plan_item', { id: 'tokyo-ramen', date: '2027-11-03', slot: 'evening' }, env)
    expect(change.label).toBe('Plan Ramen Street for Wed, Nov 3, evening?')
    const done = await applyChange(change, env)
    expect(getOverrides().pin?.['tokyo-ramen']).toEqual({ date: '2027-11-03', slot: 'evening' })
    expect(getOverrides().skip?.['2027-11-03']).toEqual([])
    skipItem('2027-11-03', 'tokyo-bar') // an edit made after the change
    undoChange(done.undo!, env)
    expect(getOverrides().pin?.['tokyo-ramen']).toBeUndefined()
    expect(getOverrides().skip?.['2027-11-03']).toEqual(['tokyo-bar', 'tokyo-ramen'])
  })

  it('Undo leaves a pin alone if you moved it again since', async () => {
    const env = fakeEnv()
    const done = await applyChange(prepareChange('plan_item', { id: 'tokyo-bar', date: NOV2, slot: 'night' }, env), env)
    pinItem('tokyo-bar', '2027-11-05', 'evening')
    undoChange(done.undo!, env)
    expect(getOverrides().pin?.['tokyo-bar']).toEqual({ date: '2027-11-05', slot: 'evening' })
  })

  it('add_custom_plan adds a pinned plan; Undo removes it', async () => {
    const env = fakeEnv()
    const change = prepareChange('add_custom_plan', { title: 'Dinner at Ichiran', date: '2027-11-04', start: '19:00', area: 'Shibuya', tags: ['food'] }, env)
    expect(change.label).toBe('Add "Dinner at Ichiran" to Thu, Nov 4, 7 PM?')
    const done = await applyChange(change, env)
    const [plan] = readCustom()
    expect(plan).toMatchObject({ title: 'Dinner at Ichiran', custom: true, area: 'Shibuya', dates: [{ date: '2027-11-04', start: '19:00' }] })
    expect(getOverrides().pin?.[plan.id]).toEqual({ date: '2027-11-04', slot: 'evening' })
    expect(JSON.parse(done.result)).toMatchObject({ ok: true, id: plan.id })
    undoChange(done.undo!, env)
    expect(readCustom()).toEqual([])
    expect(getOverrides().pin?.[plan.id]).toBeUndefined()
  })

  it('update and remove of a custom plan undo back to the exact old plan and pin', async () => {
    const env = fakeEnv()
    const added = await applyChange(prepareChange('add_custom_plan', { title: 'Karaoke', date: '2027-11-04', slot: 'night' }, env), env)
    const id = JSON.parse(added.result).id
    const withPlan = fakeEnv({ items: [...ITEMS, ...readCustom()] })
    const moved = await applyChange(prepareChange('update_custom_plan', { id, date: '2027-11-05', start: '20:00' }, withPlan), withPlan)
    expect(readCustom()[0]).toMatchObject({ title: 'Karaoke', dates: [{ date: '2027-11-05', start: '20:00' }] })
    undoChange(moved.undo!, withPlan)
    expect(readCustom()[0].dates[0]).toMatchObject({ date: '2027-11-04', start: null })
    expect(getOverrides().pin?.[id]).toEqual({ date: '2027-11-04', slot: 'night' })
    const gone = await applyChange(prepareChange('remove_custom_plan', { id }, withPlan), withPlan)
    expect(readCustom()).toEqual([])
    undoChange(gone.undo!, withPlan)
    expect(readCustom()).toHaveLength(1)
    expect(getOverrides().pin?.[id]).toEqual({ date: '2027-11-04', slot: 'night' })
  })

  it('the card says when a time is after midnight', () => {
    const change = prepareChange('add_custom_plan', { title: 'Karaoke', date: '2027-11-05', start: '23:30', end: '25:30' }, fakeEnv())
    expect(change.label).toBe('Add "Karaoke" to Fri, Nov 5, 11:30 PM-1:30 AM (after midnight)?')
  })

  it("adds to a day of the group's trip even while a plan without that day is on screen", async () => {
    setTrip(tripOf('jordan')) // looking at Jordan's plan: his days end Nov 8
    try {
      const env = fakeEnv()
      await applyChange(prepareChange('add_custom_plan', { title: 'Dinner', date: '2027-11-15', slot: 'evening' }, env), env)
      const [plan] = readCustom()
      expect(plan).toMatchObject({ title: 'Dinner', city: 'seoul', dates: [{ date: '2027-11-15' }] })
      expect(getOverrides().pin?.[plan.id]).toEqual({ date: '2027-11-15', slot: 'evening' })
    } finally { setTrip(tripOf(ownerName())) }
  })

  it('Undo after deleting a skipped plan leaves it skipped', async () => {
    const env = fakeEnv()
    const added = await applyChange(prepareChange('add_custom_plan', { title: 'Karaoke', date: '2027-11-04', slot: 'night' }, env), env)
    const id = JSON.parse(added.result).id
    skipItem('2027-11-04', id)
    const withPlan = fakeEnv({ items: [...ITEMS, ...readCustom()] })
    const gone = await applyChange(prepareChange('remove_custom_plan', { id }, withPlan), withPlan)
    undoChange(gone.undo!, withPlan)
    expect(readCustom()).toHaveLength(1)
    expect(getOverrides().pin?.[id]).toBeUndefined()
    expect(getOverrides().skip?.['2027-11-04']).toEqual([id])
  })

  it('Undo of a title-only change keeps the plan in its slot', async () => {
    const env = fakeEnv()
    const added = await applyChange(prepareChange('add_custom_plan', { title: 'Karaoke', date: '2027-11-04', slot: 'night' }, env), env)
    const id = JSON.parse(added.result).id
    const withPlan = fakeEnv({ items: [...ITEMS, ...readCustom()] })
    const renamed = await applyChange(prepareChange('update_custom_plan', { id, title: 'Big Echo karaoke' }, withPlan), withPlan)
    undoChange(renamed.undo!, withPlan)
    expect(readCustom()[0].title).toBe('Karaoke')
    expect(getOverrides().pin?.[id]).toEqual({ date: '2027-11-04', slot: 'night' })
  })

  it('set_star toggles through the app and Undo restores it; set_pace sets the day', async () => {
    const env = fakeEnv()
    const done = await applyChange(prepareChange('set_star', { id: 'tokyo-bar', starred: true }, env), env)
    expect(env.app.starred.has('tokyo-bar')).toBe(true)
    undoChange(done.undo!, env)
    expect(env.app.starred.has('tokyo-bar')).toBe(false)
    await applyChange(prepareChange('set_pace', { date: NOV2, pace: 'chill' }, env), env)
    expect(getOverrides().pace?.[NOV2]).toBe('chill')
  })

  it('diff and restore of overrides are inverse for plain values', () => {
    const before = { pace: { [NOV2]: 'packed' as const } }
    const after = { pace: { [NOV2]: 'chill' as const, '2027-11-02': 'packed' as const } }
    expect(restoreOverrides(after, diffOverrides(before, after))).toEqual({ pace: before.pace })
  })

  it("pin an idea only on a day in its city (the planner would leave it out)", () => {
    expect(() => prepareChange('plan_item', { id: 'seoul-market', date: NOV2, slot: 'evening' }, fakeEnv())).toThrow('Gwangjang Market is in Seoul, but Mon, Nov 1 is a Tokyo day.')
  })
})

describe('friend changes', () => {
  const lens = { id: 'jordan', name: 'jordan', group: false, mine: true, label: 'Your plan' }
  const friend = (over = {}) => fakeEnv({ user: 'jordan', canEdit: false, lens, ...over })

  it("add_to_my_plan pins an idea on a day of your own trip, in that day's city", async () => {
    const env = friend()
    const change = prepareChange('add_to_my_plan', { id: 'tokyo-ramen', date: '2027-11-03', slot: 'evening' }, env)
    expect(change.label).toBe('Add Ramen Street to your plan for Wed, Nov 3, evening?')
    const done = await applyChange(change, env)
    expect(getOverrides().pin?.['tokyo-ramen']).toEqual({ date: '2027-11-03', slot: 'evening' })
    expect(done.chip).toBe('Added Ramen Street to your plan for Wed, Nov 3')
    await undoChange(done.undo!, env)
    expect(getOverrides().pin?.['tokyo-ramen']).toBeUndefined()
    // Jordan's days end Nov 13, when the group leaves Japan, until his flights are in.
    expect(() => prepareChange('add_to_my_plan', { id: 'tokyo-ramen', date: '2027-11-15', slot: 'evening' }, env)).toThrow('"2027-11-15" is not a trip day (2027-10-30 to 2027-11-13)')
    expect(() => prepareChange('add_to_my_plan', { id: 'seoul-market', date: NOV2, slot: 'evening' }, env)).toThrow('is a Tokyo day')
    expect(() => prepareChange('add_to_my_plan', { id: 'tokyo-ramen', date: NOV2, slot: 'brunch' }, env)).toThrow('slot must be one of sunrise, breakfast, morning')
  })

  it("add_my_own_plan files the plan under your city that day, even while the group is elsewhere", async () => {
    // Jordan's flights keep him in Japan to Nov 17, after the group flies to Korea.
    localStorage.setItem('trips', JSON.stringify({ jordan: { flights: [
      { id: 'in', code: 'NH105', airline: 'ANA', from: 'LAX', to: 'HND', depart: '2027-10-29T01:00:00-07:00', arrive: '2027-10-30T05:00:00+09:00' },
      { id: 'out', code: 'NH106', airline: 'ANA', from: 'HND', to: 'LAX', depart: '2027-11-17T17:00:00+09:00', arrive: '2027-11-17T10:00:00-08:00' },
    ] } }))
    const env = friend()
    const change = prepareChange('add_my_own_plan', { title: 'Shopping in Ginza', date: '2027-11-15', start: '15:00' }, env)
    expect(change.label).toBe('Add "Shopping in Ginza" to your plan on Mon, Nov 15, 3 PM?')
    const done = await applyChange(change, env)
    expect(readCustom()[0]).toMatchObject({ title: 'Shopping in Ginza', city: 'tokyo' }) // the group is in Korea that day
    expect(done.chip).toBe('Added "Shopping in Ginza" to your plan on Mon, Nov 15, 3 PM')
    await undoChange(done.undo!, env)
    expect(readCustom()).toEqual([])
  })

  it('remove_from_my_plan takes an idea off that day of your plan, and deletes a plan of your own', async () => {
    const env = friend()
    const off = await applyChange(prepareChange('remove_from_my_plan', { id: 'tokyo-bar', date: NOV2 }, env), env)
    expect(off.chip).toBe('Took Golden | Gai off your plan on Mon, Nov 1')
    expect(getOverrides().skip?.[NOV2]).toEqual(['tokyo-bar'])
    await undoChange(off.undo!, env)
    expect(getOverrides().skip?.[NOV2]).toEqual([])
    addCustom({ title: 'Karaoke', date: NOV2, slot: 'night' })
    const [k] = readCustom()
    const withPlan = friend({ items: [...ITEMS, k] })
    const del = prepareChange('remove_from_my_plan', { id: k.id, date: NOV2 }, withPlan)
    expect(del.label).toBe('Delete your plan "Karaoke"?')
    await applyChange(del, withPlan)
    expect(readCustom()).toEqual([])
  })

  it('skip_item on a stop that has begun takes it off without planning anything into its time', async () => {
    const late = fakeEnv({ now: instant(NOV2, '21:30', 'tokyo') }) // Golden Gai is on from 9 PM
    const done = await applyChange(prepareChange('skip_item', { id: 'tokyo-bar', date: NOV2 }, late), late)
    expect([getOverrides().passed?.[NOV2], getOverrides().skip?.[NOV2]]).toEqual([['tokyo-bar'], undefined])
    await undoChange(done.undo!, late)
    expect(getOverrides().passed?.[NOV2]).toEqual([])
    const env = fakeEnv() // 8:05 PM: not on yet, so the planner fills its slot again
    await applyChange(prepareChange('skip_item', { id: 'tokyo-bar', date: NOV2 }, env), env)
    expect(getOverrides().skip?.[NOV2]).toEqual(['tokyo-bar'])
  })

  it("finds your own plans while the group plan is on screen (they aren't in byId then)", async () => {
    const env = friend({ lens: { id: 'group', name: 'alex', group: true, mine: false, label: 'Group plan' } })
    addCustom({ title: 'Karaoke', date: NOV2, slot: 'night' })
    const [k] = readCustom()
    expect((await run('get_items', { ids: [k.id] }, env))[0]).toMatchObject({ id: k.id, title: 'Karaoke' })
    expect(prepareChange('update_custom_plan', { id: k.id, start: '20:00' }, env).label).toBe('Change "Karaoke" to Mon, Nov 1, 8 PM?')
    await applyChange(prepareChange('remove_from_my_plan', { id: k.id, date: NOV2 }, env), env)
    expect(readCustom()).toEqual([])
  })

  it("adds to a day of your trip even while a plan without that day is on screen", async () => {
    const env = friend({ user: 'sam', lens: { id: 'jordan', name: 'jordan', group: false, mine: false, label: "Jordan's plan" } })
    setTrip(tripOf('jordan'))
    try {
      await applyChange(prepareChange('add_my_own_plan', { title: 'Dinner', date: '2027-11-15', slot: 'evening' }, env), env)
      expect(readCustom()).toEqual([expect.objectContaining({ title: 'Dinner', dates: [expect.objectContaining({ date: '2027-11-15' })] })])
    } finally { setTrip(tripOf(ownerName())) }
  })

  it('add_to_group_plan sends an idea or a plan to the group plan after the tap, and Undo takes it back', async () => {
    const calls: { url: string; method?: string; body?: unknown }[] = []
    vi.stubGlobal('navigator', { onLine: true })
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : undefined })
      return new Response(JSON.stringify({ rev: 1, data: {}, id: 'custom-new' }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }))
    const env = friend()
    expect(() => prepareChange('add_to_group_plan', { id: 'tokyo-bar', date: NOV2 }, env)).toThrow('slot must be')
    const idea = prepareChange('add_to_group_plan', { id: 'tokyo-bar', date: NOV2, slot: 'night' }, env)
    expect(idea.label).toBe('Add Golden | Gai to the group plan for Mon, Nov 1, night?')
    expect(calls).toEqual([]) // nothing until Apply
    const done = await applyChange(idea, env)
    expect(calls[0]).toEqual({ url: '/api/group', method: 'POST', body: { itemId: 'tokyo-bar', date: NOV2, slot: 'night' } })
    expect(done).toMatchObject({ chip: 'Added Golden | Gai to the group plan', undo: { group: 'tokyo-bar' } })
    await undoChange(done.undo!, env)
    expect(calls[1]).toMatchObject({ url: '/api/group?id=tokyo-bar', method: 'DELETE' })

    const plan = prepareChange('add_to_group_plan', { title: 'Picnic in Yoyogi', date: NOV2, start: '12:00' }, env)
    expect(plan.label).toBe('Add "Picnic in Yoyogi" to the group plan on Mon, Nov 1, 12 PM?')
    expect((await applyChange(plan, env)).undo).toEqual({ group: 'custom-new' })
    expect(calls[2].body).toMatchObject({ plan: { title: 'Picnic in Yoyogi', date: NOV2, start: '12:00' } })

    setOverrides({ pin: { 'tokyo-ramen': { date: '2027-11-03', slot: 'evening' } } })
    expect(() => prepareChange('add_to_group_plan', { id: 'tokyo-ramen', date: NOV2, slot: 'evening' }, env)).toThrow('Ramen Street is already in the group plan on Wed, Nov 3.')
    vi.unstubAllGlobals()
  })

  it('suggest_to_group sends Alex a suggestion, about an idea and a day when given', async () => {
    const env = friend()
    expect(() => prepareChange('suggest_to_group', { text: '  ' }, env)).toThrow('text must')
    const s = prepareChange('suggest_to_group', { text: 'Karaoke after dinner?', id: 'tokyo-bar', date: NOV2 }, env)
    expect(s.label).toBe('Suggest to the group: "Karaoke after dinner?" (Golden | Gai, Mon, Nov 1)?')
    expect(localStorage.getItem('suggestions')).toBeNull() // nothing until Apply
    const done = await applyChange(s, env)
    expect(done).toMatchObject({ chip: 'Suggested "Karaoke after dinner?"', undo: undefined })
    expect(JSON.parse(localStorage.getItem('suggestions')!)).toMatchObject([{ by: 'jordan', text: 'Karaoke after dinner?', itemId: 'tokyo-bar', date: NOV2 }])
  })

  it("post_to_chat posts to the group chat as the user, via Claude, with an idea's pin or a spot", async () => {
    const env = friend()
    expect(() => prepareChange('post_to_chat', { text: ' ' }, env)).toThrow('text must')
    const bar = env.app.byId.get('tokyo-bar')!
    const p = prepareChange('post_to_chat', { text: 'Drinks here after dinner?', id: 'tokyo-bar' }, env)
    expect(p.label).toBe(`Post to the group chat: "Drinks here after dinner?" with a pin at ${bar.title}?`)
    expect(localStorage.getItem('chat')).toBeNull() // nothing until Apply
    expect(await applyChange(p, env)).toMatchObject({ chip: 'Posted to the group chat' })
    await applyChange(prepareChange('post_to_chat', { text: 'Meet here', lat: 35.659, lon: 139.7005, label: 'Hachiko' }, env), env)
    expect(JSON.parse(localStorage.getItem('chat')!)).toMatchObject([
      { by: 'jordan', via: 'claude', text: 'Drinks here after dinner?', pin: { lat: bar.lat, lon: bar.lon, label: bar.title } },
      { by: 'jordan', via: 'claude', text: 'Meet here', pin: { lat: 35.659, lon: 139.7005, label: 'Hachiko' } }])
  })
})

describe("a friend's changes", () => {
  afterEach(() => { vi.unstubAllEnvs() })

  it('go to their own plan and leave the group plan alone', async () => {
    vi.stubEnv('DEV', false) // signed in, not `npm run dev` (where you are the owner)
    vi.resetModules()
    fakeBrowser()
    localStorage.setItem('me', JSON.stringify({ user: 'jordan', role: 'viewer' }))
    const tools = await import('./tools')
    const env = fakeEnv({ user: 'jordan', canEdit: false })
    await tools.applyChange(tools.prepareChange('add_to_my_plan', { id: 'tokyo-ramen', date: NOV2, slot: 'evening' }, env), env)
    await tools.applyChange(tools.prepareChange('add_my_own_plan', { title: 'Shopping', date: NOV2, slot: 'afternoon' }, env), env)
    expect(JSON.parse(localStorage.getItem('mine:plan-overrides')!).pin['tokyo-ramen']).toEqual({ date: NOV2, slot: 'evening' })
    expect(JSON.parse(localStorage.getItem('mine:custom')!)).toMatchObject([{ title: 'Shopping' }])
    expect(localStorage.getItem('plan-overrides')).toBeNull()
    expect(localStorage.getItem('custom')).toBeNull()
  })
})
