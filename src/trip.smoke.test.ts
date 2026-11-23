// Checks that hold for any trip folder, not only the example: `npm run check-trip` runs them
// against your own trip after you (or your agent) edit it.
import { describe, expect, it } from 'vitest'
import { ITEMS } from './data/load'
import { PICKS } from './data/picks'
import { CITY, CONF, GROUP, TRAVELERS, tripFor } from './data/trip'
import { planTrip } from './lib/plan'
import { CHIP_TAGS } from './lib/tags'

describe('the trip folder', () => {
  it('has an owner who is one of the travellers', () => {
    expect(Object.keys(TRAVELERS), 'trip.json: "owner" must be a key of "travelers"').toContain(GROUP)
  })

  it('gives every traveller days, flights and stays that name known cities and airports', () => {
    for (const name of Object.keys(TRAVELERS)) {
      const trip = tripFor(name)
      expect(trip.days.length, `${name} has no days: give them flights that land at a trip airport, or "days"`).toBeGreaterThan(0)
      for (const d of trip.days) expect(Object.keys(CITY), `${name}'s day ${d.date}`).toContain(d.city)
      for (const s of trip.stays) expect(Object.keys(CITY), `${name}'s stay ${s.name ?? s.label}`).toContain(s.city)
      for (const f of trip.flights) for (const code of [f.from, f.to]) expect(Object.keys(CONF.airports), `${name}'s flight ${f.code}`).toContain(code)
    }
  })

  it('has ideas, each in a known city, and picks that name ideas that exist', () => {
    expect(ITEMS.length, 'no ideas: add a file to research/').toBeGreaterThan(0)
    const ids = new Set(ITEMS.map((i) => i.id))
    for (const p of PICKS) expect(ids.has(p.id), `plan.json pick "${p.id}" on ${p.date} is not an idea`).toBe(true)
    expect(CHIP_TAGS.length, 'tastes.json: no tags').toBeGreaterThan(0)
  })

  it('plans every day of the owner\'s trip', () => {
    const trip = tripFor(GROUP)
    const plans = planTrip(ITEMS, { starred: new Set(), done: new Set() }, undefined, {}, {}, trip.stays, { days: trip.days, flights: trip.flights })
    for (const d of trip.days) expect(plans.get(d.date), d.date).toBeDefined()
    expect([...plans.values()].some((p) => p.entries.some((e) => e.kind === 'item')), 'no idea was planned on any day').toBe(true)
  })
})
