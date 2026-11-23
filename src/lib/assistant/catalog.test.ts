import { beforeEach, describe, expect, it } from 'vitest'
import { addCustom, readCustom } from '../custom'
import { pinItem } from '../overrides'
import { instant } from '../time'
import { buildCatalog, CATALOG_HEAD, catalogLine, compactDates } from './catalog'
import { buildContext, suggestPrompts, whoIsWhere } from './context'
import { fakeApp, fakeBrowser, item, ITEMS, NOV2 } from './fixtures.test-util'

describe('catalog', () => {
  it('lists one line per idea in a fixed order, your own plans last', () => {
    const mine = item('custom-x1', { title: 'Dinner with Kenji', custom: true, dates: [{ date: '2027-11-04', start: '19:00', end: null }] })
    const a = buildCatalog([mine, ...ITEMS])
    expect(buildCatalog([...ITEMS].reverse().concat(mine))).toBe(a)
    const lines = a.split('\n')
    expect(lines[0]).toBe(CATALOG_HEAD)
    expect(lines.slice(1).map((l) => l.split(' | ')[0])).toEqual(['seoul-market', 'tokyo-bar', 'tokyo-ghibli-museum', 'tokyo-ramen', 'tokyo-tip', 'custom-x1'])
    expect(lines.at(-1)).toBe('custom-x1 | Dinner with Kenji | tokyo | Shibuya | food | 11-04 19:00 |  | 10:00-22:00 |  | custom plan')
    expect(catalogLine(item('custom-x2', { custom: true, by: 'jordan' })).endsWith(' | custom plan added by Jordan')).toBe(true)
  })

  it('keeps fields from breaking the columns and dates compact', () => {
    const bar = ITEMS.find((i) => i.id === 'tokyo-bar')!
    expect(catalogLine(bar).split(' | ')).toHaveLength(10)
    expect(catalogLine(bar)).toContain('Golden Gai')
    expect(compactDates(ITEMS[1])).toBe('10-31>11-02 10:00-18:00')
    expect(catalogLine(ITEMS[4])).toMatch(/tip, not a place$/)
  })

  it('stops at the size cap with a note', () => {
    const many = Array.from({ length: 400 }, (_, i) => item(`tokyo-x${String(i).padStart(3, '0')}`, { summary: 'x'.repeat(50) }))
    const c = buildCatalog(many, 4000)
    expect(new TextEncoder().encode(c).length).toBeLessThanOrEqual(4000)
    expect(c.split('\n').at(-1)).toMatch(/^\(\d+ more ideas not listed; find them with search_ideas\)$/)
  })
})

describe('context', () => {
  beforeEach(() => { fakeBrowser() })

  it('describes a live day: time, city, trip day, user, whose plan, location, plan, stars and your custom plans', () => {
    addCustom({ title: 'Dinner with Kenji', date: '2027-11-04' })
    const [mine] = readCustom()
    const c = buildContext(fakeApp(), { lat: 35.65951, lon: 139.70049 })
    expect(c.startsWith('<context>\n') && c.endsWith('\n</context>')).toBe(true)
    expect(c).toContain(`Now: 8:05 PM on Monday, Nov 1 (${NOV2}) in Tokyo. Trip day 6 of 25.`)
    expect(c).toContain('User: Alex (owner: changes go to the group plan)')
    expect(c).toContain('Plan on screen: Group plan')
    expect(c).toContain('Location: 35.660,139.700 (shared this session)')
    expect(c).toContain("Today's plan:\n- 9 PM-10:30 PM Golden | Gai [tokyo-bar] (pinned)")
    expect(c).not.toContain('Sunrise')
    expect(c).not.toContain("Who's where") // nobody else known yet
    expect(c).toContain('Starred: tokyo-ramen')
    expect(c).toContain(`Your own custom plans: ${mine.id} (2027-11-04)`)
  })

  it('gives the weather in °F', () => {
    const c = buildContext(fakeApp({ weather: new Map([[NOV2, { code: 61, tmin: 7, tmax: 12.4, pop: 80 }]]) }), null)
    expect(c).toContain('Weather today: Rain, 45-54 °F, rain 80%')
  })

  it('says before the trip, and what a friend can change', () => {
    const lens = { id: 'kenji', name: 'kenji', group: false, mine: true, label: 'Your plan' }
    const c = buildContext(fakeApp({ now: new Date('2027-10-24T17:00:00Z'), user: 'kenji', canEdit: false, lens }), null)
    expect(c).toMatch(/Now: Sun, Oct 24, 10 AM Seattle time, before the trip \(Your plan starts Wednesday, Oct 27 in Honolulu with XX101 SEA to HNL\)/)
    expect(c).toContain('User: Kenji (friend: changes go to their own plan; they can add to the group plan and suggest things to Alex)')
    expect(c).toContain('Plan on screen: Your plan')
    expect(c).not.toContain('Location:')
    expect(buildContext(fakeApp({ now: new Date('2027-10-24T17:00:00Z') }), null)).toMatch(/10 AM at home in Seattle, before the trip/)
  })

  it("says who is with the group on a trip day, on their own plan, elsewhere or not there", () => {
    localStorage.setItem('people', JSON.stringify({ sam: {}, jordan: { 'plan-overrides': { pin: { 'tokyo-bar': { date: NOV2, slot: 'night' } } } } }))
    // Jordan entered flights that keep him in Japan to Nov 19, while the group is in Korea from Nov 13.
    localStorage.setItem('trips', JSON.stringify({ jordan: { flights: [
      { id: 'j1', code: 'JL1', airline: 'JAL', from: 'SEA', to: 'NRT', depart: '2027-10-29T10:00:00-07:00', arrive: '2027-10-30T15:00:00+09:00' },
      { id: 'j2', code: 'JL2', airline: 'JAL', from: 'NRT', to: 'SEA', depart: '2027-11-19T17:00:00+09:00', arrive: '2027-11-19T10:00:00-08:00' },
    ] } }))
    expect(whoIsWhere(NOV2, 'sam')).toEqual(['Sam (you): with the group', 'Jordan: with the group, own plan for part of the day'])
    expect(whoIsWhere('2027-11-15', 'sam')).toEqual(['Sam (you): with the group', 'Jordan: in Tokyo, not with the group'])
    expect(whoIsWhere('2027-10-28', 'sam')).toEqual(['Sam (you): no trip day', 'Jordan: no trip day']) // Hawaii is Alex alone
    expect(buildContext(fakeApp(), null)).toContain("Who's where today: Sam: with the group; Jordan: with the group, own plan for part of the day")
  })

  it('counts own plans the way the lens bar does: a pace of your own counts, a pin the group has too does not', () => {
    pinItem('tokyo-bar', NOV2, 'night') // the owner's edit: the group plan's
    localStorage.setItem('people', JSON.stringify({
      sam: { 'plan-overrides': { pin: { 'tokyo-bar': { date: NOV2, slot: 'night' } } } },
      jordan: { 'plan-overrides': { pace: { [NOV2]: 'chill' }, pin: { bad: null } } },
    }))
    expect(whoIsWhere(NOV2, 'alex')).toEqual(['Sam: with the group', 'Jordan: with the group, own plan for part of the day'])
  })
})

describe('suggested prompts', () => {
  const wx = new Map()
  it('fit the moment', () => {
    const pre = suggestPrompts(new Date('2027-10-24T17:00:00Z'), true, wx)
    expect(pre).toContain("Any Arknights events while I'm in Tokyo?") // the favourite in tastes.json
    expect(pre).toContain('What should I pack for Honolulu, Tokyo, Kyoto, Osaka and Seoul in November?')
    expect(pre).toContain('Add a dinner to the plan on Thu, Oct 28')
    const tokyo = suggestPrompts(instant(NOV2, '20:05', 'tokyo'), true, wx)
    expect(tokyo[0]).toBe('Where should I eat tonight near me?')
    expect(tokyo).toContain('Make tomorrow a chill day')
    expect(tokyo.some((p) => /rain/i.test(p))).toBe(false) // a dry evening gets no rainy-day plan
    expect(suggestPrompts(instant(NOV2, '10:00', 'tokyo'), true, wx)).toContain('Where should I take photos at golden hour today?')
    const friend = suggestPrompts(instant(NOV2, '20:05', 'tokyo'), false, wx)
    expect(friend.filter((p) => p.startsWith('Add '))).toEqual(['Add a lunch to my plan tomorrow']) // their own plan, not the group's
    expect(friend).toContain("What's the group doing tonight? Can I join?")
    const seoulRain = suggestPrompts(instant('2027-11-15', '12:00', 'seoul'), true, new Map([['2027-11-15', { code: 61, tmax: 12, tmin: 7, pop: 80 }]]))
    expect(seoulRain).toEqual(expect.arrayContaining(["What's good near me right now?", 'Indoor ideas for a rainy day in Seoul', "How do I say 'thank you' in Korean?"]))
    // The Nov 13 morning, before the 17:00 flight to Seoul: airport first, nothing for the evening.
    expect(suggestPrompts(instant('2027-11-13', '09:00', 'kyoto'), true, wx)).toEqual(['When should I leave for the airport?',
      'Where can I get breakfast near me?', 'What should I know arriving in Seoul?', "What's on the plan tomorrow?"])
  })

  it('places the Nov 13 morning in Kyoto', () => {
    const c = buildContext(fakeApp({ now: instant('2027-11-13', '09:00', 'kyoto'), plans: new Map() }), null)
    expect(c).toContain('Now: 9 AM on Saturday, Nov 13 (2027-11-13) in Kyoto. Trip day 18 of 25.')
    expect(c).toContain('Travel today: Pack and check out of the Kyoto apartment before you head out (by 11:00)')
  })
})
