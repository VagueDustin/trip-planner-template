import { useApp } from '../ctx'
import { CITY } from '../data/trip'
import type { Item } from '../data/types'
import { directionsUrl, kakaoUrl, mapsUrl, naverUrl } from '../lib/geo'
import { itemEvents, toIcs, tripEvents, type CalEvent } from '../lib/ics'
import { clock12, fmtDate } from '../lib/time'
import { Icon } from './Icon'
import { toast } from './Toast'
import '../styles/sheet.css'

// shortcut: iOS opens a downloaded .ics in a preview with "Add All"; not checked on a device yet.
function saveIcs(name: string, events: CalEvent[]) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([toIcs(events)], { type: 'text/calendar;charset=utf-8' }))
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10000)
}

const dateLabel = (d: Item['dates'][number]) =>
  d.end_date ? `${fmtDate(d.date)} to ${fmtDate(d.end_date)}` : fmtDate(d.date) + (d.start ? ` ${clock12(d.start)}` : '')

/** Share the in-app page (friends open it signed in), with the official site in the text. */
async function share(item: Item) {
  const link = `${location.origin}${location.pathname}#/item/${item.id}`
  const text = [item.title, item.url && `Official site: ${item.url}`].filter(Boolean).join('\n')
  try {
    if (navigator.share) return await navigator.share({ title: item.title, text, url: link })
  } catch (e) {
    if ((e as Error).name === 'AbortError') return // closed the share sheet
  }
  try { await navigator.clipboard.writeText(`${text}\n${link}`); toast('Link copied') } catch { toast("Couldn't share or copy the link here.") }
}

const MAPS_LINK = /maps\.app\.goo\.gl|goo\.gl\/maps|google\.[^/]+\/maps/i
type Place = Pick<Item, 'title' | 'title_local' | 'area' | 'lat' | 'lon'> & Partial<Pick<Item, 'kind' | 'city' | 'gmaps'>>

/** A link that opens a web page: friends' plans reach everyone's app, so nothing else goes in an href. */
export const isWeb = (url: unknown): url is string => typeof url === 'string' && /^https?:\/\//i.test(url)

/** A custom plan's pasted Google Maps link: a short link has no coordinates but opens the right place. */
export const mapsLink = (item: Item) => (item.custom && item.url && /^https:\/\//i.test(item.url) && MAPS_LINK.test(item.url) ? item.url : null)

/**
 * What map apps look for. A custom plan's title ("Karaoke with Kenji") is no place name, so
 * without coordinates it searches its area alone, and with no area there is nothing to search.
 */
export function mapPlace(item: Item): Place | null {
  if (!item.custom || (item.lat !== null && item.lon !== null)) return item
  return item.area ? { title: item.area, title_local: null, area: null, lat: null, lon: null } : null
}

/** The one main way to get there: Naver Map in Seoul (Google has no walking routes in Korea), else Google directions. */
export function mainNav(item: Item): { href: string; label: string } | null {
  if (item.advice) return null
  const pos = item.lat !== null && item.lon !== null
  const link = mapsLink(item), place = mapPlace(item)
  if (link && !pos) return { href: link, label: 'Directions' }
  if (!place) return null
  if (CITY[item.city].maps === 'naver') return { href: naverUrl(place), label: 'Naver Map' }
  return { href: pos ? directionsUrl(item.lat!, item.lon!, item.city) : mapsUrl(place, CITY[item.city].name), label: 'Directions' }
}

/**
 * The sheet's More row: the other map apps, Website, Share and Add to calendar. `booked` moves the
 * booking site here, since the main Book button is gone once it's booked. Links the main button
 * already opens are left out.
 */
export function ExternalLinks({ item, booked }: { item: Item; booked?: boolean }) {
  const events = itemEvents(item)
  const place = mapPlace(item), main = mainNav(item)?.href
  // Google can't find a custom plan by its title, so one with coordinates gets a route there instead.
  const pos = item.custom && item.lat !== null && item.lon !== null
  const gmaps = mapsLink(item) ?? (pos ? directionsUrl(item.lat!, item.lon!, item.city) : place && mapsUrl(place, CITY[item.city].name))
  return (
    <div class="is-more" role="group" aria-label="More links">
      {gmaps && gmaps !== main && <a class="btn" href={gmaps} target="_blank" rel="noopener"><Icon name="pin" size={16} />Google Maps</a>}
      {CITY[item.city].maps === 'naver' && place && <a class="btn" href={kakaoUrl(place)} target="_blank" rel="noopener"><Icon name="route" size={16} />KakaoMap</a>}
      {isWeb(item.url) && item.url !== gmaps && item.url !== main && <a class="btn" href={item.url} target="_blank" rel="noopener"><Icon name="external" size={16} />{item.custom ? 'Link' : 'Website'}</a>}
      {booked && isWeb(item.booking_url) && <a class="btn" href={item.booking_url} target="_blank" rel="noopener"><Icon name="ticket" size={16} />Booking site</a>}
      <button class="btn" onClick={() => share(item)}><Icon name="share" size={16} />Share</button>
      {events.map((ev, i) => (
        <button class="btn" onClick={() => saveIcs(`${item.id}.ics`, [ev])}>
          <Icon name="calendar" size={16} />{events.length > 1 ? dateLabel(item.dates[i]) : 'Add to calendar'}
        </button>
      ))}
    </div>
  )
}

/** Trip-wide calendar: every flight plus starred ideas with dates. */
export function TripCalendarButton() {
  const { items, starred } = useApp()
  const n = items.filter((i) => starred.has(i.id) && i.dates.length).length
  return (
    <button class="btn wide" onClick={() => saveIcs('trip.ics', tripEvents(items, starred))}>
      <Icon name="calendar" size={18} />Add flights{n ? ` and ${n} starred event${n > 1 ? 's' : ''}` : ''} to calendar
    </button>
  )
}
