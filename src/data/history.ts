// The photo history of an earlier trip (visited.json and points.json in the trip folder, made by the
// scripts in scripts/ from your photos' GPS) is only needed by the Been and Map tabs and the "Been"
// badges, so it lives in its own chunk instead of the first-load bundle. Both files are optional.
import type { PhotoPoint, VisitedPlace } from './types'

const one = <T>(found: Record<string, T[]>) => Object.values(found)[0] ?? []
export const VISITED = one(import.meta.glob<VisitedPlace[]>('@trip/visited.json', { eager: true, import: 'default' }))
export const POINTS = one(import.meta.glob<PhotoPoint[]>('@trip/points.json', { eager: true, import: 'default' }))
