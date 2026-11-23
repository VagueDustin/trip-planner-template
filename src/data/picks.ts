import PLAN from '@trip/plan.json'

/**
 * Ideas already chosen (by Item.id), from plan.json: each goes on its day at a set time, the
 * planner fits the rest of the day around it like a pin, and it isn't planned on any other day.
 * `meal` is the planner's meal slot it stands in for; `note` shows under the card.
 */
export interface Chosen { date: string; id: string; start: string; end: string; meal?: 'breakfast' | 'lunch' | 'snack' | 'dinner'; note?: string }

export const PICKS = (PLAN.picks ?? []) as Chosen[]

/** A day's pace unless you change it in the app. */
export const PACE = (PLAN.pace ?? {}) as Record<string, 'chill' | 'packed'>

/** Ideas left out of the plan altogether; they stay in Explore to pin. */
export const LEFT_OUT = new Set<string>(PLAN.leftOut ?? [])
