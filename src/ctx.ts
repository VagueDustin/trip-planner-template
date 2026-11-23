import { createContext } from 'preact'
import { useContext } from 'preact/hooks'
import type { Item } from './data/types'
import type { Lens } from './lib/lens'
import type { DayPlan } from './lib/plan'
import type { Wx } from './lib/weather'

export interface App {
  items: Item[] // research ideas plus your custom plans (lib/custom.ts)
  byId: Map<string, Item>
  plans: Map<string, DayPlan>
  weather: Map<string, Wx> // forecast by trip date, when within 16 days
  visitedOn: Map<string, string[]> // item id -> 2022 dates you were within 200 m
  starred: Set<string>
  done: Set<string>
  toggleStar: (id: string) => void
  toggleDone: (id: string) => void
  openItem: (id: string) => void
  now: Date
  user: string // signed-in name
  canEdit: boolean // owner: may change the plan; viewers only look
  wide: boolean // laptop layout (store.ts WIDE)
  docked: boolean // the assistant is open beside the view (laptops)
  setDock: (open: boolean) => void
  lens: Lens // whose plan is on screen (lib/lens.ts)
  setLens: (id: string) => void
  planEditable: boolean // the plan on screen is yours to change: the group plan for the owner, your own for a friend
}

export const Ctx = createContext<App>(null as unknown as App)
export const useApp = () => useContext(Ctx)
