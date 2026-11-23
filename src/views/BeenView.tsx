import { useMemo, useState } from 'preact/hooks'
import { useApp } from '../ctx'
import { VISITED } from '../data/history'
import { CONF, GROUP, HISTORY_LABEL, TRIP_YEAR, displayName } from '../data/trip'
import type { VisitedPlace } from '../data/types'
import { Icon } from '../components/Icon'
import { JournalEditor } from '../components/JournalEditor'
import { Lightbox, type Photo } from '../components/Lightbox'
import { deleteEntry, exportJournal, importJournal, useJournal, type JournalEntry } from '../lib/journal'
import { clock12, fmtDate } from '../lib/time'
import '../styles/memories.css'

/** One filter per country the earlier trip's photos are in. */
export const REGIONS: { key: string; label: string; match: (p: VisitedPlace) => boolean }[] =
  [...new Set(VISITED.map((p) => p.country))].map((c) => ({ key: c, label: CONF.countries[c] ?? c, match: (p) => p.country === c }))

/** Best human label: a landmark you were next to, else the station, else the neighborhood. */
export function placeLabel(p: VisitedPlace) {
  const n = p.near
  if (n?.sight && n.sight.m <= 120) return n.sight.name
  if (n?.station && n.station.m <= 400) return `Near ${n.station.name}${/station|駅/i.test(n.station.name) ? '' : ' Station'}`
  if (n?.area) return n.area.name
  return p.area
}

/** Lightbox photos for a 2022 place. */
export const placePhotos = (p: VisitedPlace): Photo[] =>
  (p.thumbs ?? []).map((src) => ({ src, caption: `${placeLabel(p)} · ${fmtDate(p.day)}, ${p.day.slice(0, 4)}` }))

export const Stars = ({ n }: { n?: number }) =>
  n ? <span class="jrate" role="img" aria-label={`${n} of 5 stars`}>{'★'.repeat(n)}<span aria-hidden="true">{'★'.repeat(5 - n)}</span></span> : null

export const fmtAt = (at: string) =>
  new Date(at).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

function ThisTrip() {
  const { byId, openItem, canEdit } = useApp()
  const entries = useJournal()
  const [editing, setEditing] = useState<JournalEntry | 'new' | null>(null)
  const [msg, setMsg] = useState('')

  const download = () => {
    const url = URL.createObjectURL(new Blob([exportJournal()], { type: 'application/json' }))
    const a = Object.assign(document.createElement('a'), { href: url, download: `trip-journal-${new Date().toISOString().slice(0, 10)}.json` })
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  const upload = async (e: Event) => {
    const input = e.currentTarget as HTMLInputElement
    const file = input.files?.[0]
    input.value = '' // picking the same file again still fires change
    if (!file) return
    if (file.size > 2_000_000) { setMsg('File is too big to be a journal'); return }
    try {
      const r = importJournal(await file.text())
      setMsg(`Imported ${plural(r.added, 'moment')}${r.skipped ? `, ${r.skipped} already here` : ''}.`)
    } catch (err) { setMsg((err as Error).message) }
  }

  return (
    <section aria-labelledby="this-trip">
      <h2 class="section" id="this-trip">This trip <small>{entries.length ? plural(entries.length, 'moment') : TRIP_YEAR}</small></h2>
      {editing
        ? <JournalEditor key={editing === 'new' ? 'new' : editing.id} entry={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />
        : canEdit && <button class="btn primary been-add" onClick={() => setEditing('new')}><Icon name="plus" size={18} />Add a moment</button>}
      {!entries.length && (
        <p class="empty been-empty">{canEdit
          ? 'Mark an idea done to rate it and add a note, or add a moment of your own. They collect here and on the map.'
          : `No moments yet. They show up here as ${displayName(GROUP)} adds them.`}</p>
      )}
      <ul class="jlist">
        {entries.map((e) => (
          <li key={e.id} class="jcard">
            <div class="jhead"><strong>{e.title}</strong><Stars n={e.rating} /></div>
            <div class="jwhen">{fmtAt(e.at)}</div>
            {e.note && <p class="jnote">{e.note}</p>}
            <div class="jbtns">
              {e.itemId && byId.has(e.itemId) && <button class="btn sm" onClick={() => openItem(e.itemId!)}>Details</button>}
              {e.lat !== undefined && <a class="btn sm" href={`#/map?lat=${e.lat}&lon=${e.lon}`}><Icon name="map" size={16} />On map</a>}
              {canEdit && <button class="btn sm" onClick={() => setEditing(e)}><Icon name="edit" size={16} />Edit</button>}
              {canEdit && <button class="btn sm danger" onClick={() => confirm(`Delete "${e.title}"? This can't be undone.`) && deleteEntry(e.id)}>Delete</button>}
            </div>
          </li>
        ))}
      </ul>
      {canEdit && (
        <div class="jbtns">
          <button class="btn sm" onClick={download} disabled={!entries.length}><Icon name="share" size={16} />Export journal</button>
          <label class="btn sm">Import journal<input type="file" accept=".json,application/json" class="sr-only" onChange={upload} /></label>
        </div>
      )}
      <p class="muted" role="status">{msg}</p>
    </section>
  )
}

/** A 2022 day: its photos as one strip, then each spot with a link to it on the map. */
function Day({ day, places, onPhotos }: { day: string; places: VisitedPlace[]; onPhotos: (photos: Photo[], start: number) => void }) {
  const hood = (p: VisitedPlace) => p.near?.area?.name ?? p.area
  const photos = places.flatMap(placePhotos)
  const count = places.reduce((n, p) => n + p.count, 0)
  return (
    <article class="been-day" aria-labelledby={`d-${day}`}>
      <header class="been-day-head">
        <h3 id={`d-${day}`}>{fmtDate(day, 'long')}, {day.slice(0, 4)}</h3>
        <span class="been-day-meta">{plural(places.length, 'spot')} · {plural(count, 'photo')}</span>
        <span class="been-day-hoods">{[...new Set(places.map(hood))].slice(0, 4).join(' · ')}</span>
      </header>
      {photos.length > 0 && (
        <div class="thumbs">
          {photos.map((ph, i) => (
            <button onClick={() => onPhotos(photos, i)} aria-label={`Photo ${i + 1} of ${photos.length}: ${ph.caption}`}>
              <img src={ph.src} alt="" loading="lazy" decoding="async" width={96} height={96} />
            </button>
          ))}
        </div>
      )}
      <ul class="been-list">
        {places.map((p) => (
          <li>
            <a href={`#/map?history=1&lat=${p.lat}&lon=${p.lon}&day=${p.day}`}>
              <span class="been-time num">{clock12(p.start.slice(11, 16))}</span>
              <span class="been-body">
                <span class="been-title">{placeLabel(p)}</span>
                <span class="been-sub">{[hood(p) !== placeLabel(p) ? hood(p) : null, plural(p.count, 'photo')].filter(Boolean).join(' · ')}</span>
              </span>
              <Icon name="map" size={16} />
            </a>
          </li>
        ))}
      </ul>
    </article>
  )
}

export function BeenView({ params }: { params: URLSearchParams }) {
  const [region, setRegion] = useState(params.get('region') ?? REGIONS[0]?.key ?? '')
  const [lightbox, setLightbox] = useState<{ photos: Photo[]; start: number } | null>(null)
  const match = REGIONS.find((r) => r.key === region)?.match ?? (() => true)

  const days = useMemo(() => {
    const out = new Map<string, VisitedPlace[]>()
    for (const p of VISITED.filter(match)) out.set(p.day, [...(out.get(p.day) ?? []), p])
    return [...out.entries()]
  }, [region])

  const spots = days.reduce((n, [, ps]) => n + ps.length, 0)
  const photos = days.reduce((n, [, ps]) => n + ps.reduce((m, p) => m + p.count, 0), 0)

  return (
    <div class="been">
      <a class="been-back" href="#/kit?section=memories"><Icon name="left" size={16} />Kit</a>
      <h1 class="page-title">Where you've been</h1>
      <ThisTrip />

      {/* An earlier trip from your photos' GPS (scripts/extract_gps.py); nothing to show until you add one. */}
      <section aria-labelledby="y-before" hidden={!VISITED.length}>
        <h2 class="section" id="y-before">{HISTORY_LABEL || 'Before'} <small>from the GPS in your photos</small></h2>
        <dl class="been-stats">
          <div><dt>Days</dt><dd class="num">{days.length}</dd></div>
          <div><dt>Spots</dt><dd class="num">{spots}</dd></div>
          <div><dt>Photos and videos</dt><dd class="num">{photos}</dd></div>
        </dl>
        <div class="been-tools">
          <div class="seg" role="group" aria-label="Region">
            {REGIONS.map((r) => <button class={region === r.key ? 'on' : ''} aria-pressed={region === r.key} onClick={() => setRegion(r.key)}>{r.label}</button>)}
          </div>
          <a class="btn" href={`#/map?history=1&region=${region}`}><Icon name="map" size={18} />See it all on the map</a>
        </div>
        <div class="been-days">
          {days.map(([day, ps]) => <Day key={day} day={day} places={ps} onPhotos={(list, start) => setLightbox({ photos: list, start })} />)}
        </div>
      </section>
      {lightbox && <Lightbox photos={lightbox.photos} start={lightbox.start} onClose={() => setLightbox(null)} />}
    </div>
  )
}
