// Shapes of the research data (see docs/research-schema.md) and the photo history of an earlier trip.

/** A key of `cities` in trip.json. */
export type City = string
export type BestTime = 'sunrise' | 'morning' | 'afternoon' | 'sunset' | 'evening' | 'night' | 'any'

export interface DateEntry {
  date: string // YYYY-MM-DD, local to the city
  end_date?: string
  start: string | null // HH:MM
  end: string | null
  note?: string
}

export interface Item {
  id: string
  kind: 'event' | 'place'
  title: string
  title_local?: string | null
  city: City
  area?: string | null
  lat: number | null
  lon: number | null
  tags: string[]
  summary: string
  do?: string | null // what you do there (research-schema.md); shown under the stop's name
  tips?: string | null
  price?: string | null
  url?: string | null
  booking_url?: string | null
  hours?: string | null
  duration_min?: number | null
  best_time?: BestTime | null
  booking?: 'required' | 'recommended' | 'walk-in' | null
  dates: DateEntry[]
  only_dates?: boolean // a place that opens only on its listed dates (e.g. Ghibli Museum)
  advice?: boolean // a tip or warning, not somewhere to go; never planned into a day
  closed_dates?: string[] // YYYY-MM-DD days a place is shut outside its weekly pattern
  sources?: string[]
  confidence: 'verified' | 'likely' | 'unverified'
  checked?: string
  custom?: boolean // added on the trip (lib/custom.ts), not from research
  by?: string // a custom plan a friend added to the group plan: their username
  stay?: string // included at a hotel you booked (data/hotel.ts, its Stay.name): on its day's timeline while you stay there, never planned elsewhere
  flight?: string // an airport lounge before this Flight.id (data/lounges.ts): on that day's timeline only, never planned
  gmaps?: { cid?: string; q?: string } // how Google Maps finds it (gmaps.json): its place page, else the name to search for at its coordinates
  theme?: string // the kind of night or visit ("maid-cafe", "karaoke"): the planner spreads a theme over at most two days
  ride?: { lat: number; lon: number; to: string; fare?: { amount: number; cur: string } } // a train ride on a locked day (data/rides.ts): where it arrives, and its fare
}

export interface Near {
  name: string
  local: string
  m: number
}

export interface VisitedPlace {
  day: string
  start: string
  end: string
  lat: number
  lon: number
  count: number
  files: string[]
  area: string
  region: string
  country: string
  near?: { area: Near | null; station: Near | null; sight: Near | null }
  thumbs?: string[] // up to 3 photo thumbnails (thumbs/<hash>.webp) from scripts/make_thumbs.py
}

export interface PhotoPoint {
  t: string
  lat: number
  lon: number
  file: string
}
