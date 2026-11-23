import type { ComponentChildren } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { useApp } from '../ctx'
import { AIRPORT_CITY, CITY, DAYS, FLIGHTS, COUNTRY, HISTORY_LABEL, CITY_LANG } from '../data/trip'
import type { City } from '../data/types'
import { ActivityList } from '../components/ActivityList'
import { Icon } from '../components/Icon'
import { NotifySettings } from '../components/NotifySettings'
import { ShowCard, TaxiCard } from '../components/ShowCard'
import { TripEditor } from '../components/TripEditor'
import { staysNow, useBases } from '../lib/base'
import { bookingList, useBookings, type Booking } from '../lib/bookings'
import { convert, CURS, fmtMoney, HOME_CUR, perHome, useRates, type Cur } from '../lib/currency'
import { useJournal } from '../lib/journal'
import { signOut } from '../lib/sync'
import { useTheme, type Theme } from '../lib/theme'
import { currentDay, fmtDate, instant, to12h } from '../lib/time'
import '../styles/kit.css'

export interface Fact { label: string; text: string; source: string; checked: string; unconfirmed?: boolean; urgent?: boolean }
export interface Kit { country: string; city: City; cities?: City[]; name?: string; base?: City; currency: Cur; sections: { id: string; title: string; facts: Fact[] }[] }
export interface Phrase { group: string; native: string; roman: string; en: string }
type Lang = string

// One sheet per file in the trip's kit/ folder (phrases.json aside), each for its `city` and any others in `cities`. All optional.
const KIT_FILES = Object.entries(import.meta.glob<unknown>('@trip/kit/*.json', { eager: true, import: 'default' }))
const FILES = KIT_FILES.filter(([path]) => !path.endsWith('/phrases.json')).map(([, k]) => k as Kit)
const phrases = (KIT_FILES.find(([path]) => path.endsWith('/phrases.json'))?.[1] ?? { groups: {} }) as { groups: Record<string, string> }
// A sheet with a `base` (Kyoto and Osaka's, on Japan's) is the base's, with its own sections (transit, last trains) in place of the base's.
const based = (k: Kit) => {
  const base = FILES.find((b) => b.city === k.base)
  return base ? { ...k, sections: base.sections.map((s) => k.sections.find((o) => o.id === s.id) ?? s) } : k
}
export const KITS: Kit[] = FILES.map(based)
/** The sheet a city uses: Osaka's is Kyoto's. */
const sheetOf = (c: City): City => KITS.find((k) => k.city === c || k.cities?.includes(c))?.city ?? c
// A city no sheet covers still gets a page: the converter, your trip, bookings and settings, with no facts.
const blank = (c: City): Kit => ({ country: CITY[c].name, city: c, currency: CITY[c].currency ?? HOME_CUR, sections: [] })
const KIT = Object.fromEntries(Object.keys(CITY).map((c) => [c, KITS.find((k) => k.city === sheetOf(c)) ?? blank(c)])) as Record<City, Kit>
const LANG: Partial<Record<City, Lang>> = CITY_LANG
const CALLING_CODE: Record<City, string> = Object.fromEntries(Object.entries(CITY).map(([c, v]) => [c, v.callingCode ?? '']))
const CITIES: City[] = [...new Set(Object.keys(CITY).map(sheetOf))]
/** Does this city's sheet have a section (the phrasebook counts as one)? The Today tools link only to what exists. */
export const kitHas = (c: City, id: string) => (id === 'phrases' ? PHRASE_LANGS.length > 0 : KIT[c].sections.some((s) => s.id === id))
const sheetName = (c: City) => KITS.find((k) => k.city === c)?.name ?? CITY[c].name

// Jump tiles, in a fixed order so they stay where your thumb expects them. Fact sections a city
// doesn't have are left out. `#/kit?section=<id>` opens the kit scrolled to one.
const BELL = 'M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.9 1.9 0 0 0 3.4 0'
const TILES: { id: string; label: string; icon?: string; path?: string }[] = [
  { id: 'emergency', label: 'Emergency', icon: 'alert' },
  { id: 'phrases', label: 'Phrases', icon: 'translate' },
  { id: 'money', label: 'Money', icon: 'yen' },
  { id: 'transit', label: 'Transit', icon: 'train' },
  { id: 'last-trains', label: 'Last trains', icon: 'clock' },
  { id: 'etiquette', label: 'Bars', icon: 'chat' },
  { id: 'entry', label: 'Entry', icon: 'plane' },
  { id: 'connectivity', label: 'Phone', icon: 'bolt' },
  { id: 'bookings', label: 'Bookings', icon: 'ticket' },
  { id: 'memories', label: 'Memories', icon: 'camera' },
  { id: 'trip', label: 'Your trip', icon: 'calendar' },
  { id: 'activity', label: 'Changes', icon: 'list' },
  { id: 'notify', label: 'Alerts', path: BELL },
  { id: 'display', label: 'Display', icon: 'moon' },
  { id: 'account', label: 'Account', icon: 'user' },
]
const FIXED = new Set(['money', 'bookings', 'memories', 'trip', 'activity', 'notify', 'display', 'account'])
// Fact sections by trip phase: arrival paperwork first until you've flown there, street help after.
const BEFORE_ARRIVAL = ['entry', 'connectivity', 'transit', 'last-trains', 'etiquette']
const AFTER_ARRIVAL = ['transit', 'last-trains', 'etiquette', 'entry', 'connectivity']

const SHORT_NUMBERS = new Set(['110', '112', '119', '911', '1330'])
// Digits and hyphens that aren't part of a price (¥1,000), a time (00:15), a range (18-20%) or a code (XX101).
const NUMBER = /(?<![\w¥₩$.,:+-])\+?\d[\d-]*\d(?![\w%]|[.,:-]\d)/g
export type TextPart = string | { num: string; tel: string }

/**
 * Text split into plain runs and phone numbers (the emergency short codes, or numbers written with
 * hyphens) with their tel: targets. `cc` (calling code) turns a local 0... number into +cc..., so it
 * dials from a US line too.
 */
export function phoneParts(text: string, cc?: string): TextPart[] {
  const out: TextPart[] = []
  let at = 0
  for (const m of text.matchAll(NUMBER)) {
    const num = m[0]
    const digits = num.replace(/\D/g, '')
    const phone = SHORT_NUMBERS.has(num) || (num.includes('-') && digits.length >= 7 && !/^\d{4}-\d\d-\d\d$/.test(num))
    if (!phone) continue
    if (m.index > at) out.push(text.slice(at, m.index))
    out.push({ num, tel: num.startsWith('+') ? `+${digits}` : cc && num.startsWith('0') ? `+${cc}${digits.slice(1)}` : digits })
    at = m.index + num.length
  }
  if (at < text.length) out.push(text.slice(at))
  return out
}

/** Has a flight to this city taken off by `now`? With no flights entered (Jordan, Riley), has a day there begun? */
const flownTo = (city: City, now: Date) => FLIGHTS.length
  ? FLIGHTS.some((f) => AIRPORT_CITY[f.to] && COUNTRY[AIRPORT_CITY[f.to]] === COUNTRY[city] && Date.parse(f.depart) <= now.getTime())
  : DAYS.some((d) => d.city === city && instant(d.date, d.free[0], d.city).getTime() <= now.getTime())
/** Kits of the countries on the trip on screen (Jordan and Riley: only Japan). */
export const tripKits = () => KITS.filter((k) => !k.base && DAYS.some((d) => COUNTRY[d.city] === COUNTRY[k.city]))
/** Kits of the stops not flown to yet: their paperwork is still ahead. */
export const kitsAhead = (now: Date) => tripKits().filter((k) => !flownTo(k.city, now))

const sectionInHash = () => new URLSearchParams(location.hash.split('?')[1] ?? '').get('section')
// Scroll to a section and move focus to its heading, so the next Tab goes into it.
const jump = (id: string, behavior: ScrollBehavior = 'smooth') => {
  document.getElementById(`kit-${id}`)?.scrollIntoView({ behavior, block: 'start' })
  document.getElementById(`kit-${id}-h`)?.focus({ preventScroll: true })
}

/** Travel kit: emergency numbers, money, phrases, transit, entry, bookings and settings. Route #/kit. */
export function KitView() {
  const { now } = useApp()
  const [city, setCity] = useState<City>(() => sheetOf(currentDay(now)?.city ?? DAYS[0]?.city ?? CITIES[0]))
  const [shown, setShown] = useState<{ phrase: Phrase; lang: Lang } | null>(null)
  const kit = KIT[city]
  const ahead = kitsAhead(now)
  const order = flownTo(city, now) ? AFTER_ARRIVAL : BEFORE_ARRIVAL
  const facts = (id: string) => kit.sections.find((s) => s.id === id)
  const board = kit.sections.filter((s) => s.id !== 'money' && s.id !== 'emergency')
    .sort((a, b) => (order.indexOf(a.id) + 1 || 99) - (order.indexOf(b.id) + 1 || 99))
  const tiles = TILES.filter((t) => FIXED.has(t.id) || facts(t.id) || (t.id === 'phrases' && PHRASE_LANGS.length > 0))
  const cc = CALLING_CODE[city]

  // Deep links: scroll after the app's own scroll-to-top on navigation.
  useEffect(() => {
    const go = () => { const id = sectionInHash(); if (id) requestAnimationFrame(() => jump(id, 'auto')) }
    go()
    addEventListener('hashchange', go)
    return () => removeEventListener('hashchange', go)
  }, [])

  const emergency = facts('emergency')
  const money = facts('money')
  const show = (phrase: Phrase, lang: Lang) => setShown({ phrase, lang })
  // At home the paperwork leads; once travelling, emergency does and the next stops' to-dos follow it.
  const home = ahead.length === tripKits().length
  const toDo = ahead.length > 0 && <BeforeYouFly wide kits={ahead} />

  return (
    <div class="kit">
      <header class="kit-head">
        <h1 class="page-title">Travel kit</h1>
        <div class="seg kit-city" role="group" aria-label="City">
          {CITIES.map((c) => (
            <button class={c === city ? 'on' : ''} aria-pressed={c === city} style={`--c: var(--city-${c})`} onClick={() => setCity(c)}>{sheetName(c)}</button>
          ))}
        </div>
      </header>

      <nav class="kit-tiles" aria-label="Kit sections">
        {tiles.map((t) => (
          <button class={`kit-tile${t.id === 'emergency' ? ' sos' : ''}`} onClick={() => jump(t.id)}>
            <Icon name={t.icon} path={t.path} size={22} /><span>{t.label}</span>
          </button>
        ))}
      </nav>

      <div class="kit-top">
        {home && toDo}
        {emergency && <Section id="emergency" title={emergency.title} wide>
          <Facts facts={emergency.facts} cc={cc} />
          {LANG[city] && <EmergencyPhrases lang={LANG[city]!} onShow={show} />}
        </Section>}
        {!home && toDo}
        <Section id="money" title="Money" note={`${CITY[city].name} pays in ${kit.currency}`}>
          <Converter key={city} local={kit.currency} />
          {money && <Facts facts={money.facts} cc={cc} />}
        </Section>
        {PHRASE_LANGS.length > 0 && <Section id="phrases" title="Phrases" note="tap one to show staff">
          <Phrasebook key={city} initial={LANG[city] && PHRASE_LANGS.includes(LANG[city]!) ? LANG[city]! : PHRASE_LANGS[0]} onShow={show} />
        </Section>}
      </div>

      <div class="kit-board">
        {board.map((s) => (
          <Section id={s.id} title={s.title}>
            {s.id === 'transit' && <TaxiHome city={city} />}
            <Facts facts={s.facts} cc={cc} />
          </Section>
        ))}
      </div>

      <div class="kit-more">
        <Section id="trip" title="Your trip" note="flights and stays" wide><TripEditor /></Section>
        <Section id="bookings" title="Bookings" note={sheetName(city)} wide><Bookings city={city} /></Section>
        <Section id="activity" title="Recent changes"><ActivityList /></Section>
        <Section id="notify" title="Notifications"><NotifySettings /></Section>
        <Section id="memories" title="Memories"><Memories /></Section>
        <Section id="display" title="Display"><Display /></Section>
        <Section id="account" title="Account"><Account /></Section>
      </div>

      {shown && (
        <ShowCard label={shown.phrase.en} lang={shown.lang} onClose={() => setShown(null)}
          lines={[{ text: shown.phrase.native, big: true }, { text: shown.phrase.roman }, { text: shown.phrase.en }]} />
      )}
    </div>
  )
}

function Section({ id, title, note, wide, children }: { id: string; title: string; note?: string; wide?: boolean; children: ComponentChildren }) {
  return (
    <section id={`kit-${id}`} class={wide ? 'kit-section kit-wide' : 'kit-section'} aria-labelledby={`kit-${id}-h`}>
      <h2 class="section" id={`kit-${id}-h`} tabIndex={-1}>{title}{note && <small>{note}</small>}</h2>
      {children}
    </section>
  )
}

/** Text with every phone number as a one-tap call link. */
function Linked({ text, cc }: { text: string; cc?: string }) {
  return <>{phoneParts(text, cc).map((p) => (typeof p === 'string' ? to12h(p) : (
    <a class="tel" href={`tel:${p.tel}`} aria-label={`Call ${p.num}`}><Icon name="phone" size={14} />{p.num}</a>
  )))}</>
}

function Facts({ facts, cc }: { facts: Fact[]; cc?: string }) {
  return (
    <ul class="kit-facts">
      {facts.map((f) => (
        <li class={f.urgent ? 'kit-fact urgent' : 'kit-fact'}>
          <strong class="kit-fact-label"><Linked text={f.label} cc={cc} />{f.unconfirmed && <span class="badge conf-unverified">Unconfirmed</span>}</strong>
          <p><Linked text={f.text} cc={cc} /></p>
          <a class="kit-src" href={f.source} target="_blank" rel="noopener noreferrer">
            {new URL(f.source).hostname.replace(/^www\./, '')} · checked {fmtDate(f.checked)}
          </a>
        </li>
      ))}
    </ul>
  )
}

/** Every must-do-before-departure fact from the given stops (by default every country on the trip on screen). */
export function BeforeYouFly({ wide, kits = tripKits() }: { wide?: boolean; kits?: Kit[] }) {
  const urgent = kits.flatMap((k) => k.sections.flatMap((s) => s.facts.filter((f) => f.urgent).map((f) => ({ ...f, label: `${k.country}: ${f.label}` }))))
  if (!urgent.length) return null // no cheat sheets for this trip, or nothing left to do
  return (
    <section id="kit-before" class={wide ? 'kit-section kit-wide' : 'kit-section'}>
      <h2 class="section">{kits.length === tripKits().length ? 'Before you fly' : `Before your next flight${kits.length > 1 ? 's' : ''}`}</h2>
      <Facts facts={urgent} />
    </section>
  )
}

function Converter({ local }: { local: Cur }) {
  const rates = useRates()
  const [cur, setCur] = useState<Cur>(local === HOME_CUR ? CURS[0] : local)
  const [amount, setAmount] = useState(perHome(rates, cur) > 500 ? '10000' : '1000')
  const n = Number(amount.replace(/[,\s]/g, ''))
  const note = rates.source === 'fallback'
    ? `Built-in approximate rate from ${rates.date}, not live. Open the kit online once to update it.`
    : `ECB reference rate for ${rates.date}${rates.source === 'cached' ? ', saved for offline use' : ''}.`

  return (
    <div class="fx">
      <label class="fx-in">
        <span class="fx-cur num">{cur}</span>
        <input class="num" inputMode="decimal" enterKeyHint="done" value={amount} aria-label={`Amount in ${cur}`}
          onInput={(e) => setAmount(e.currentTarget.value)} onFocus={(e) => e.currentTarget.select()} />
      </label>
      <div class="seg" role="group" aria-label="Convert from">
        {CURS.map((c) => <button class={c === cur ? 'on' : ''} aria-pressed={c === cur} onClick={() => setCur(c)}>{c}</button>)}
      </div>
      <ul class="fx-out" aria-live="polite">
        {CURS.filter((c) => c !== cur).map((c) => (
          <li><span class="fx-cur num">{c}</span><span class="fx-val num">{Number.isFinite(n) ? fmtMoney(convert(n, cur, c, rates), c) : '-'}</span></li>
        ))}
      </ul>
      <p class={rates.source === 'fallback' ? 'fx-note fx-fallback' : 'fx-note'}>
        {note} {[fmtMoney(1, HOME_CUR), ...CURS.filter((c) => c !== HOME_CUR).map((c) => fmtMoney(perHome(rates, c), c))].join(' = ')}
      </p>
    </div>
  )
}

const LANG_NAME: Record<Lang, string> = Object.fromEntries(Object.values(CITY).flatMap((c) => (c.lang ? [[c.lang, c.langName ?? c.lang]] : [])))
const BOOK = phrases as unknown as Record<Lang, Phrase[]>
const PHRASE_LANGS = Object.keys(BOOK).filter((l) => l !== 'groups')
const phraseList = (lang: Lang): Phrase[] => BOOK[lang] ?? []

/** Emergency phrases one tap from the top of the kit. */
function EmergencyPhrases({ lang, onShow }: { lang: Lang; onShow: (p: Phrase, lang: Lang) => void }) {
  return (
    <div class="kit-sos">
      <span class="eyebrow">Show staff</span>
      <div class="chips">
        {phraseList(lang).filter((p) => p.group === 'emergency').map((p) => (
          <button class="chip" onClick={() => onShow(p, lang)}>{p.en}</button>
        ))}
      </div>
    </div>
  )
}

function Phrasebook({ initial, onShow }: { initial: Lang; onShow: (p: Phrase, lang: Lang) => void }) {
  const [lang, setLang] = useState(initial)
  const [group, setGroup] = useState('basics')
  const list = phraseList(lang).filter((p) => p.group === group)
  return (
    <>
      <div class="seg" role="group" aria-label="Language">
        {PHRASE_LANGS.map((l) => <button class={l === lang ? 'on' : ''} aria-pressed={l === lang} onClick={() => setLang(l)}>{LANG_NAME[l] ?? l}</button>)}
      </div>
      <div class="chips" role="group" aria-label="Phrase topic">
        {Object.entries(phrases.groups).map(([g, title]) => (
          <button class={g === group ? 'chip on' : 'chip'} aria-pressed={g === group} onClick={() => setGroup(g)}>{title}</button>
        ))}
      </div>
      <ul class="phrases">
        {list.map((p) => (
          <li>
            <button class="phrase" onClick={() => onShow(p, lang)}>
              <span class="phrase-en">{p.en}</span>
              <span class="phrase-native" lang={lang}>{p.native}</span>
              <span class="phrase-roman">{p.roman}</span>
            </button>
          </li>
        ))}
      </ul>
    </>
  )
}

/** The stay's address for a taxi driver: the stay from Your trip, else the one saved in Near me for this city. */
function TaxiHome({ city }: { city: City }) {
  const { now } = useApp()
  const [bases] = useBases()
  const [open, setOpen] = useState(false)
  const b = staysNow(now, bases)[city]
  const lang = LANG[city]
  if (!b?.address_local && !b?.name_local) {
    return lang ? <p class="muted kit-taxi-hint">Add your stay's address in <a href="#/kit?section=trip">Your trip</a> to get a taxi card here.</p> : null
  }
  return (
    <>
      <button class="card kit-taxi" style="--c: var(--accent)" onClick={() => setOpen(true)}>
        <Icon name="bed" size={22} />
        <span class="card-body">
          <span class="card-title">Show this to a taxi</span>
          <span class="card-sub">{b.name ?? b.label}{b.address_local ? ` · ${b.address_local}` : ''}</span>
        </span>
        <Icon name="right" size={18} />
      </button>
      {open && <TaxiCard city={city} base={b} onClose={() => setOpen(false)} />}
    </>
  )
}

const span = (b: Booking) => (b.first === b.last ? fmtDate(b.first) : `${fmtDate(b.first)} to ${fmtDate(b.last)}`)

/** Booking tracker: Booked checkbox and a confirmation note per item. Viewers see the checkboxes only. */
export function Bookings({ city }: { city?: City }) {
  const { items, now, openItem, canEdit } = useApp()
  const [marks, update] = useBookings()
  const list = bookingList(city ? items.filter((i) => sheetOf(i.city) === city) : items, marks, currentDay(now)?.day.date ?? '')
  if (!list.length) return <p class="empty">Nothing left to book here.</p>
  return (
    <>
      <p class="muted">{list.filter((b) => b.booked).length} of {list.length} booked. Not booked and soonest first.</p>
      <ul class="bk-list">
        {list.map((b) => (
          <li key={b.item.id} class={b.booked ? 'bk done' : 'bk'}>
            <label class="bk-check">
              <input type="checkbox" checked={b.booked} aria-label={`Booked: ${b.item.title}`} disabled={!canEdit}
                onChange={(e) => update(b.item.id, { booked: e.currentTarget.checked })} />
            </label>
            <div class="bk-body">
              <button class="bk-title" onClick={() => openItem(b.item.id)}>{b.item.title}</button>
              <div class="bk-meta">
                {b.booked
                  ? <span class="badge done">Booked</span>
                  : <span class={b.item.booking === 'required' ? 'badge book' : 'badge'}>{b.item.booking === 'required' ? 'Required' : 'Recommended'}</span>}
                <span>{CITY[b.item.city].name} · {span(b)}</span>
              </div>
              {b.rule && !b.booked && <p class="bk-rule">{to12h(b.rule)}</p>}
              {(b.item.booking_url || canEdit) && (
                <div class="bk-actions">
                  {b.item.booking_url && !b.booked && (
                    <a class="btn sm" href={b.item.booking_url} target="_blank" rel="noopener noreferrer"><Icon name="ticket" size={16} /> Book</a>
                  )}
                  {canEdit && <input class="input bk-note" value={b.note} placeholder="Confirmation no. or note" aria-label={`Note for ${b.item.title}`}
                    onInput={(e) => update(b.item.id, { note: e.currentTarget.value })} />}
                </div>
              )}
            </div>
          </li>
        ))}
      </ul>
    </>
  )
}

/**
 * Fetch every URL, `limit` at a time, so the service worker's cache keeps a copy; reports progress
 * after each one and returns how many failed.
 */
export async function fetchAll(urls: string[], onProgress: (done: number) => void, limit = 4,
  get: (url: string) => Promise<Response> = (url) => fetch(url)) {
  let next = 0, done = 0, failed = 0
  const worker = async () => {
    while (next < urls.length) {
      const url = urls[next++]
      try { const r = await get(url); if (r.ok) await r.blob(); else failed++ } catch { failed++ }
      onProgress(++done)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, urls.length) }, worker))
  return failed
}

function Memories() {
  const entries = useJournal()
  const [progress, setProgress] = useState<[number, number] | null>(null)
  const [msg, setMsg] = useState('Keeps the photo thumbnails of your earlier trip on this device for the Been tab and the map.')

  const run = async () => {
    if (!navigator.onLine) { setMsg("You're offline. Try again on Wi-Fi."); return }
    // Without a controlling service worker nothing gets cached, so don't spend data on it.
    if (!navigator.serviceWorker) { setMsg("This browser can't keep photos offline here. Open the trip site's https address and try again."); return }
    if (!navigator.serviceWorker.controller) { setMsg('Offline saving starts after a reload. Reload the page and try again.'); return }
    try {
      const { VISITED } = await import('../data/history')
      const urls = [...new Set(VISITED.flatMap((p) => p.thumbs ?? []))]
      setProgress([0, urls.length])
      const failed = await fetchAll(urls, (done) => setProgress([done, urls.length]))
      setMsg(failed ? `Saved ${urls.length - failed} of ${urls.length}. ${failed} didn't load; try again on a better connection.`
        : `All ${urls.length} photos are saved for offline.`)
    } catch {
      setMsg("Couldn't load the photo list. Try again online.")
    }
    setProgress(null)
  }

  return (
    <div class="kit-mem">
      <a class="card" href="#/been" style="--c: var(--pink)">
        <Icon name="heart" size={22} />
        <span class="card-body">
          <span class="card-title">Where you've been</span>
          <span class="card-sub">{entries.length ? `${entries.length} moment${entries.length > 1 ? 's' : ''} this trip` : 'This trip'}{HISTORY_LABEL ? `, ${HISTORY_LABEL} day by day` : ''}</span>
        </span>
        <Icon name="right" size={18} />
      </a>
      <button class="btn" onClick={run} disabled={!!progress}><Icon path="M12 3v12M7 10l5 5 5-5M5 21h14" size={18} />Save photos for offline</button>
      {progress && <progress value={progress[0]} max={progress[1]} aria-label="Photos saved" />}
      <p class="muted" role="status">{progress ? `Saving ${progress[0]} of ${progress[1]} photos...` : msg}</p>
    </div>
  )
}

const THEMES: { id: Theme; label: string; icon?: string; path?: string }[] = [
  { id: 'auto', label: 'Auto', path: 'M12 3a9 9 0 0 0 0 18ZM21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z' },
  { id: 'dark', label: 'Dark', icon: 'moon' },
  { id: 'light', label: 'Light', icon: 'sun' },
]

function Display() {
  const [choice, , setTheme] = useTheme()
  return (
    <>
      <div class="seg kit-theme" role="group" aria-label="Theme">
        {THEMES.map((t) => (
          <button class={t.id === choice ? 'on' : ''} aria-pressed={t.id === choice} onClick={() => setTheme(t.id)}>
            <Icon name={t.icon} path={t.path} size={18} />{t.label}
          </button>
        ))}
      </div>
      <p class="muted">Auto follows your phone. Light is easier to read in bright sun, dark is kinder in bars and at night.</p>
    </>
  )
}

function Account() {
  const { user, canEdit } = useApp()
  if (!user) return <p class="muted">This preview has no sign-in: changes stay on this device.</p>
  return (
    <>
      <div class="kit-account">
        <Icon name="user" size={22} />
        <p>Signed in as <strong>{user}</strong>, {canEdit ? 'can change the group plan' : 'can change your own plan and add to the group plan'}.</p>
        <button class="btn" onClick={signOut}>Sign out</button>
      </div>
    </>
  )
}
