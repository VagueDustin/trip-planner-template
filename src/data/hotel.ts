import PLAN from '@trip/plan.json'
import type { Item } from './types'

/**
 * What's worth using at a hotel you booked (plan.json `hotelStops`), each on its day's
 * timeline at a set time while the stay is on your trip (lib/plan.ts plans the day around them).
 * The item's `stay` is the Stay.name it belongs to; `meal` is the planner's meal slot it stands in for.
 */
export interface HotelStop { item: Item; meal?: 'breakfast' | 'lunch' | 'dinner' }

export const HOTEL_STOPS = (PLAN.hotelStops ?? []) as unknown as HotelStop[]

export const HOTEL_ITEMS: Item[] = HOTEL_STOPS.map((h) => h.item)
