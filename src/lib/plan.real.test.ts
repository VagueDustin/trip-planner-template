// Runs the planner over the real research data and checks the rules hold for every trip day.
import { describe, expect, it } from 'vitest'
import { ITEMS } from '../data/load'
import { LEFT_OUT, PICKS } from '../data/picks'
import { DAYS, tripFor } from '../data/trip'
import { availableOn } from './hours'
import { isDayTrip, planTrip, travelMin, windowOn, type Overrides } from './plan'
import { withPin, withSkip } from './edits'
import { swapOptions } from './swap'
import { toMin } from './time'

const plans = planTrip(ITEMS, { starred: new Set(), done: new Set() })
const picks = (date: string) => plans.get(date)!.entries.filter((e) => e.kind === 'item' && !e.item!.flight)

describe('planner on the real data', () => {
  it('puts the ideas Alex chose on their days at their times, and leaves out what he skipped', () => {
    for (const p of PICKS) {
      const e = plans.get(p.date)!.entries.find((x) => x.key === p.id)
      expect(e && [e.start, e.end], `${p.id} on ${p.date}`).toEqual([toMin(p.start), toMin(p.end)])
    }
    for (const d of DAYS) for (const e of plans.get(d.date)!.entries) {
      expect(LEFT_OUT.has(e.key), `${e.key} on ${d.date}`).toBe(false)
      if (PICKS.some((p) => p.id === e.key)) expect(PICKS.some((p) => p.id === e.key && p.date === d.date), `${e.key} on ${d.date}`).toBe(true)
    }
  })

  it('puts the hotel stops on their days at their times, planned around and never elsewhere', () => {
    const plans = planTrip(ITEMS, { starred: new Set(), done: new Set() }, undefined, {}, {}, tripFor('alex').stays)
    const hotel = DAYS.flatMap((d) => plans.get(d.date)!.entries.filter((e) => e.item?.stay).map((e) => [d.date, e.key.replace('waikiki-hotel-', ''), e.start, e.end]))
    expect(hotel).toEqual([
      ['2027-10-27', 'check-in', 16 * 60 + 50, 17 * 60 + 10], ['2027-10-27', 'ramen', 19 * 60, 20 * 60],
      ['2027-10-29', 'breakfast-30', 7 * 60 + 30, 8 * 60 + 15],
    ])
    for (const d of DAYS) {
      const p = plans.get(d.date)!
      for (const e of p.more) expect(e.stay, `${e.id} on ${d.date}`).toBeUndefined()
      const items = p.entries.filter((e) => e.kind === 'item' && !e.item!.flight)
      for (const a of items) for (const b of items) if (a !== b && a.item!.stay) expect(a.start < b.end && b.start < a.end, `${a.key} vs ${b.key}`).toBe(false)
    }
    // the hotel ramen shop is Oct 27's dinner, so the planner adds no second one.
    expect(plans.get('2027-10-27')!.entries.filter((e) => e.slot === 'dinner').map((e) => e.key)).toEqual(['waikiki-hotel-ramen'])
    const skipped = planTrip(ITEMS, { starred: new Set(), done: new Set() }, undefined, { skip: { '2027-10-27': ['waikiki-hotel-ramen'] } }, {}, tripFor('alex').stays)
    expect(skipped.get('2027-10-27')!.entries.some((e) => e.key === 'waikiki-hotel-ramen')).toBe(false)
    // Landing at 10:37 with a rental car, the day before the 15:00 check-in sets off from the airport:
    // the North Shore is still on, with check-in after it.
    const oct28 = plans.get('2027-10-27')!.entries
    expect(oct28.some((e) => e.item?.area?.includes('North Shore'))).toBe(true)
    expect(oct28.some((e) => e.key === 'home-leave')).toBe(false) // no "Leave Hotel" before you've checked in
    // Ending the day with dinner at the hotel (the hotel ramen shop) or the morning with breakfast there: nowhere to go back to.
    for (const d of ['2027-10-27', '2027-10-29']) expect(plans.get(d)!.entries.some((e) => e.key === 'home-back'), d).toBe(false)
    expect(plans.get('2027-10-28')!.entries.find((e) => e.key === 'home-back')?.label).toMatch(/^Back to Hotel/)
  })

  it('puts each free lounge on its flight day, from arriving to leaving for the gate', () => {
    const lounges = DAYS.flatMap((d) => plans.get(d.date)!.entries.filter((e) => e.item?.flight).map((e) => [d.date, e.key, e.start, e.end, e.clock?.start]))
    expect(lounges).toEqual([
      ['2027-10-27', 'lounge-xx101', 2 * 60, 3 * 60, '5 AM SEA'], // Seattle time on the Honolulu day's page
      ['2027-10-29', 'lounge-xx202', 9 * 60 + 45, 10 * 60 + 45, undefined],
      ['2027-11-20', 'lounge-xx404', 18 * 60 + 30, 20 * 60 + 15, undefined],
    ])
    for (const d of DAYS) for (const e of plans.get(d.date)!.more) expect(e.flight, `${e.id} on ${d.date}`).toBeUndefined()
    const skipped = planTrip(ITEMS, { starred: new Set(), done: new Set() }, undefined, { skip: { '2027-10-29': ['lounge-xx202'] } })
    expect(skipped.get('2027-10-29')!.entries.some((e) => e.key === 'lounge-xx202')).toBe(false)
  })

  it('on the day you move to Kyoto, times Kyoto stops from Kyoto even if you skip the Nozomi', () => {
    const stays = tripFor('alex').stays, ride = 'kyoto-ride-nozomi-to-kyoto'
    const moved = planTrip(ITEMS, { starred: new Set(), done: new Set() }, undefined, {}, {}, stays).get('2027-11-09')!.entries
    expect(moved.find((e) => e.key === 'home-leave')?.start).toBe(toMin('10:15') - moved.find((e) => e.key === 'home-leave')!.leg!.min)
    const skipped = planTrip(ITEMS, { starred: new Set(), done: new Set() }, undefined, { skip: { '2027-11-09': [ride] } }, {}, stays).get('2027-11-09')!.entries
    expect(skipped.some((e) => e.key === 'home-leave')).toBe(false)
    expect(skipped.filter((e) => e.kind === 'item').every((e) => e.start >= toMin('13:30'))).toBe(true)
  })

  it('only plans things that are open that day', () => {
    for (const d of DAYS) for (const e of picks(d.date)) expect(availableOn(e.item!, d.date), `${e.key} on ${d.date}`).toBe(true)
  })

  it('never overlaps a fixed-time event', () => {
    for (const d of DAYS) {
      const p = picks(d.date)
      for (const a of p.filter((e) => e.fixed)) for (const b of p) {
        if (a !== b) expect(a.start < b.end && b.start < a.end, `${a.key} vs ${b.key} on ${d.date}`).toBe(false)
      }
    }
  })

  it('keeps slot picks inside their hours, with at least an hour there', () => {
    for (const d of DAYS) for (const e of picks(d.date).filter((x) => !x.fixed && !x.pinned)) {
      const w = windowOn(e.item!, d.date, e.start)! // the lunch or dinner window, for split hours
      expect(e.start, `${e.key} on ${d.date}`).toBeGreaterThanOrEqual(w.open)
      expect(e.end, `${e.key} on ${d.date}`).toBeLessThanOrEqual(w.close)
      expect(e.end - e.start, `${e.key} on ${d.date}`).toBeGreaterThanOrEqual(Math.min(e.item!.duration_min ?? 90, 60))
    }
  })

  it('plans multi-day runs and recurring meetups once', () => {
    const days = new Map<string, number>()
    for (const d of DAYS) for (const e of picks(d.date)) days.set(e.key, (days.get(e.key) ?? 0) + 1)
    for (const it of ITEMS.filter((i) => i.kind === 'event' && (i.dates.length > 1 || i.dates.some((x) => x.end_date))))
      expect(days.get(it.id) ?? 0, it.id).toBeLessThanOrEqual(1)
  })

  it('finishes hikes and day trips by dusk', () => {
    for (const d of DAYS) {
      const { sun } = plans.get(d.date)!
      for (const e of picks(d.date)) {
        const it = e.item!
        if ((it.tags.includes('hiking') || isDayTrip(it)) && !['evening', 'night', 'sunset'].includes(it.best_time ?? ''))
          expect(e.end, `${e.key} on ${d.date}`).toBeLessThanOrEqual(sun.sunset + 30)
      }
    }
  })

  it('leaves time to travel between consecutive picks', () => {
    for (const d of DAYS) {
      const p = picks(d.date).sort((a, b) => a.start - b.start)
      for (let i = 1; i < p.length; i++) {
        // A train ride (data/rides.ts) ends where it arrives.
        const from = p[i - 1].item!, ride = from.ride
        expect(p[i - 1].end + travelMin(ride ? { ...from, lat: ride.lat, lon: ride.lon } : from, p[i].item), `${p[i - 1].key} -> ${p[i].key} on ${d.date}`).toBeLessThanOrEqual(p[i].start)
      }
    }
  })

  it('rarely repeats a pick', () => {
    const count = new Map<string, number>()
    for (const d of DAYS) for (const e of picks(d.date)) count.set(e.key, (count.get(e.key) ?? 0) + 1)
    const worst = [...count.entries()].sort((a, b) => b[1] - a[1])[0]
    expect(worst[1], worst[0]).toBeLessThanOrEqual(2)
  })

  it('keeps daily themed bars available beyond their highlight dates', () => {
    const nov2 = plans.get('2027-11-01')!
    const ids = [...nov2.entries.map((e) => e.key), ...nov2.more.map((m) => m.id)]
    expect(ids.filter((id) => id.includes('succubus')).length).toBeGreaterThan(0)
  })

  it('keeps the rules at chill and packed pace', () => {
    for (const pace of ['chill', 'packed'] as const) {
      const p = planTrip(ITEMS, { starred: new Set(), done: new Set() }, undefined, { pace: Object.fromEntries(DAYS.map((d) => [d.date, pace])) })
      for (const d of DAYS) {
        const items = p.get(d.date)!.entries.filter((e) => e.kind === 'item' && !e.item!.flight)
        // What Alex already chose (data/picks.ts) stays at any pace, like a pin.
        const chosen = new Set(PICKS.filter((p) => p.date === d.date).map((p) => p.id))
        if (pace === 'chill') expect(items.filter((e) => !['breakfast', 'lunch', 'dinner'].includes(e.slot!) && !chosen.has(e.key)).length, d.date).toBeLessThanOrEqual(3)
        for (const a of items) {
          expect(availableOn(a.item!, d.date), `${a.key} on ${d.date}`).toBe(true)
          for (const b of items) if (a.fixed && a !== b) expect(a.start < b.end && b.start < a.end, `${pace}: ${a.key} vs ${b.key} on ${d.date}`).toBe(false)
        }
      }
    }
  })

  it('gives every full Tokyo day at least three picks', () => {
    for (const d of DAYS.filter((d) => d.city === 'tokyo' && d.free[0] === '08:00'))
      expect(picks(d.date).length, d.date).toBeGreaterThanOrEqual(3)
  })

  it('puts only restaurants in meal slots, breakfast and snack places only in theirs, and restaurants nowhere else but late at night', () => {
    for (const d of DAYS) for (const e of picks(d.date).filter((x) => !x.pinned && !x.fixed)) {
      const it = e.item!, food = it.tags[0] === 'food'
      const want = !food ? !['breakfast', 'lunch', 'snack', 'dinner'].includes(e.slot!)
        : it.tags.includes('breakfast') ? e.slot === 'breakfast' : it.tags.includes('snack') ? e.slot === 'snack'
        : e.slot === 'lunch' || e.slot === 'dinner' || (e.slot === 'night' && it.best_time === 'night')
      expect(want, `${e.key} at ${e.slot} on ${d.date}`).toBe(true)
    }
  })

  it('plans a succubus bar (or any one theme) on two days at most, and once a day', () => {
    // The research gives the five succubus bars theme "succubus"; until that data lands, tag them here.
    const items = ITEMS.map((i) => (!i.theme && /succubus/.test(i.id) ? { ...i, theme: 'succubus' } : i))
    const days = new Map<string, string[]>()
    for (const [date, p] of planTrip(items, { starred: new Set(), done: new Set() })) {
      const themes = p.entries.filter((e) => e.item?.theme).map((e) => e.item!.theme!)
      expect(new Set(themes).size, `${themes} on ${date}`).toBe(themes.length)
      for (const t of themes) days.set(t, [...(days.get(t) ?? []), date])
    }
    expect(days.get('succubus')?.length).toBeGreaterThan(0)
    for (const [t, dates] of days) expect(dates.length, `${t}: ${dates}`).toBeLessThanOrEqual(2)
  })

  it('spaces day trips out: none within three days of another unless pinned or a dated event', () => {
    const trips = [...planTrip(ITEMS, { starred: new Set(), done: new Set() })]
      .filter(([, p]) => p.entries.some((e) => e.kind === 'item' && isDayTrip(e.item!) && !e.fixed && !e.pinned)).map(([d]) => Date.parse(d))
    for (let i = 1; i < trips.length; i++) expect((trips[i] - trips[i - 1]) / 864e5).toBeGreaterThanOrEqual(4)
  })

  it('keeps a picked day trip three days clear of a pinned one later in the week too', () => {
    const pinned = planTrip(ITEMS, { starred: new Set(), done: new Set() }, new Map(), { pin: { 'tokyo-mt-takao': { date: '2027-11-01', slot: 'morning' } } })
    expect(pinned.get('2027-11-01')!.entries.some((e) => e.key === 'tokyo-mt-takao' && e.pinned)).toBe(true)
    for (const d of ['2027-10-29', '2027-10-30', '2027-10-31', '2027-11-02', '2027-11-03', '2027-11-04'])
      expect(pinned.get(d)!.entries.filter((e) => e.kind === 'item' && isDayTrip(e.item!) && !e.fixed && !e.pinned).map((e) => e.key), d).toEqual([])
  })

  // Needs the restaurant research; plan.test.ts covers meals with fixtures until enough of it is in.
  const tokyoFood = ITEMS.filter((i) => i.city === 'tokyo' && i.tags[0] === 'food').length
  it.skipIf(tokyoFood < 30)('plans lunch and dinner on ordinary Tokyo days', () => {
    // A meal goes anywhere in 11:00-14:30 or 17:00-20:30. Only skip a day when the things with a set
    // time leave no 90 minutes free in it (an hour to eat and the way there and on).
    const busy = (p: ReturnType<typeof picks>, lo: number, hi = lo + 210) => {
      let at = lo
      for (const e of p.filter((x) => x.fixed || x.pinned).sort((a, b) => a.start - b.start)) {
        if (Math.min(e.start, hi) - at >= 90) return false
        at = Math.max(at, e.end)
      }
      return hi - at < 90
    }
    for (const d of DAYS.filter((d) => d.city === 'tokyo' && d.free[0] === '08:00' && d.free[1] === '26:00')) {
      const p = picks(d.date), slots = p.map((e) => e.slot)
      if (p.some((e) => isDayTrip(e.item!))) { expect(slots, d.date).not.toContain('lunch'); continue } // a day trip keeps dinner only
      if (!busy(p, 11 * 60)) expect(slots, d.date).toContain('lunch')
      // An evening event that is a meal (an izakaya crawl) is dinner.
      const supper = p.some((e) => (e.fixed || e.pinned) && e.item!.tags.includes('food') && e.start >= 17 * 60 && e.start < 21 * 60)
      // An evening show out of town (Atami fireworks) is too far from Tokyo dinners to fit one before it.
      const away = p.some((e) => e.fixed && e.start >= 17 * 60 && p.some((o) => o !== e && travelMin(o.item, e.item) > 90))
      if (!busy(p, 17 * 60) && !supper && !away) expect(slots, d.date).toContain('dinner')
    }
  })
})

describe('swaps and pins on the real data', () => {
  const prefs = { starred: new Set<string>(), done: new Set<string>() }
  const stays = tripFor('alex').stays
  const plan = (ov: Overrides = {}) => planTrip(ITEMS, prefs, undefined, ov, {}, stays)
  const base = plan()
  const locked = (key: string, date: string) => PICKS.some((p) => p.id === key && p.date === date)

  it('never lands a swap on a locked stop, and every offered swap really goes in near that time', () => {
    for (const d of DAYS.filter((d) => d.city !== 'honolulu')) {
      const day = base.get(d.date)!
      for (const e of day.entries.filter((x) => x.kind === 'item' && x.slot && !x.fixed && !x.pinned)) {
        const o = swapOptions(day, e)
        for (const alt of [o.near[0], o.today[0], o.best[0]].filter(Boolean)) {
          // Re-planning just this day is enough to see where the pin goes (and keeps the test quick).
          const after = planTrip(ITEMS, prefs, undefined, withPin(withSkip({}, d.date, e.key), alt.item.id, d.date, e.slot!), {}, stays, { days: [d] }).get(d.date)!.entries
          const put = after.find((x) => x.key === alt.item.id)
          expect(put, `${alt.item.id} for ${e.key} on ${d.date}`).toBeDefined()
          expect(Math.abs(put!.start - e.start), `${alt.item.id} for ${e.key} on ${d.date}`).toBeLessThanOrEqual(120)
          for (const x of after.filter((x) => x.kind === 'item' && locked(x.key, d.date)))
            expect(x.start < put!.end && put!.start < x.end, `${alt.item.id} over ${x.key} on ${d.date}`).toBe(false)
        }
      }
    }
  }, 60_000)

  it('keeps a locked stop on its own day even when pinned elsewhere', () => {
    const p = plan({ pin: { 'kyoto-teamlab-biovortex': { date: '2027-11-10', slot: 'evening' } } })
    expect(p.get('2027-11-10')!.entries.some((e) => e.key === 'kyoto-teamlab-biovortex')).toBe(false)
    expect(p.get('2027-11-09')!.entries.filter((e) => e.key === 'kyoto-teamlab-biovortex')).toHaveLength(1)
  })

  it('ends the snack at least an hour before dinner', () => {
    for (const d of DAYS) {
      const es = base.get(d.date)!.entries, snack = es.find((e) => e.slot === 'snack' && !locked(e.key, d.date))
      const dinner = es.find((e) => e.slot === 'dinner')
      if (snack && dinner && dinner.start > snack.end) expect(dinner.start - snack.end, d.date).toBeGreaterThanOrEqual(60)
    }
  })
})
