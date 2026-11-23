import PLAN from '@trip/plan.json'
import type { Item } from './types'

/**
 * Train rides written into a locked day (plan.json `rides`, placed by its `picks`), each a stop
 * at its departure station that ends where it arrives (`ride`): the planner measures the next leg
 * from there, since its own estimate (about 40 km/h) is far off for an express.
 */
export const RIDE_ITEMS = (PLAN.rides ?? []) as unknown as Item[]
