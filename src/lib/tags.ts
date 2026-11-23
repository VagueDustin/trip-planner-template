import RAW from '@trip/tastes.json'

// What you like is in tastes.json (docs/trip-config.md): the tags your ideas use, in the order
// their filter chips show, each with a colour and how much it matters to the planner; a favourite
// worth a star wherever it turns up; and one quick filter of your own.
interface Tag { label: string; color: string; weight?: number; chip?: boolean }
interface Tastes {
  tags: Record<string, Tag>
  favourite?: { label: string; pattern: string }
  quickFilter?: { label: string; tags?: string[]; words?: string }
  assistant?: { trip?: string[]; people?: string[]; about?: string[]; notes?: string[] }
}
export const TASTES = RAW as unknown as Tastes

// Tags the app itself gives meaning to (lib/plan.ts): never filter chips.
const BUILT_IN: Record<string, Tag> = {
  lounge: { label: 'Lounge', color: '#5b6fd6' },
  hotel: { label: 'Hotel', color: '#2a9d9a' },
  breakfast: { label: 'Breakfast', color: '#e0a03b' },
  snack: { label: 'Snack', color: '#d98a5f' },
  train: { label: 'Train', color: '#4a7fd6' },
}

export const TAGS: Record<string, Tag> = { ...TASTES.tags, ...BUILT_IN }

export const tagLabel = (t: string) => TAGS[t]?.label ?? t
export const tagColor = (t: string | undefined) => (t && TAGS[t]?.color) || '#8a8f98'

/** Filter chips in the order you care about them. */
export const CHIP_TAGS = Object.keys(TASTES.tags).filter((t) => TASTES.tags[t].chip !== false)

/** How much each tag matters to you (an unlisted tag counts 0.5). */
export const WEIGHTS: Record<string, number> = Object.fromEntries(Object.entries(TASTES.tags).flatMap(([t, v]) => (v.weight === undefined ? [] : [[t, v.weight]])))
