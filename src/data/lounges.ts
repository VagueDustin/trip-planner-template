import PLAN from '@trip/plan.json'
import type { Item } from './types'

/**
 * Airport lounges (plan.json `lounges`). Each sits on its flight's day from `arrive` to
 * `leave` (ISO with the airport's offset): after check-in and security, and out in time to reach
 * the gate for boarding.
 */
export interface Lounge {
  flight: string // Flight.id
  arrive: string
  leave: string
  item: Item
}

export const LOUNGES = (PLAN.lounges ?? []) as unknown as Lounge[]

export const LOUNGE_ITEMS: Item[] = LOUNGES.map((l) => l.item)
