import { useEffect, useRef } from 'preact/hooks'
import { CITY } from '../data/trip'
import type { City } from '../data/types'
import { useBases, type Base } from '../lib/base'
import { Icon } from './Icon'
import '../styles/kit.css'

// Full-screen, black on white, so staff or a taxi driver can read it in a dark bar or a bright street.
// Bundled data and the saved base only, so it works offline. Owned by the Kit workstream.

/** One line of the card: `big` for the text to read, `local` (or big) for text in the card's language. */
export interface ShowLine { text: string; big?: boolean; local?: boolean }

export function ShowCard({ lines, lang, label, onClose }: { lines: ShowLine[]; lang?: string; label: string; onClose: () => void }) {
  const ref = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    ref.current?.focus()
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      else if (e.key === 'Tab') e.preventDefault() // the close button is the only stop: keep focus in the card
    }
    addEventListener('keydown', key)
    document.body.classList.add('locked')
    return () => { removeEventListener('keydown', key); document.body.classList.remove('locked'); opener?.focus?.() }
  }, [])
  return (
    <div class="show-card" role="dialog" aria-modal="true" aria-label={label} onClick={onClose}>
      <button class="show-close" ref={ref} aria-label="Close"><Icon name="x" size={26} /></button>
      <div class="show-lines">
        {lines.map((l) => <p class={l.big ? 'show-big' : 'show-small'} lang={l.big || l.local ? lang : undefined}>{l.text}</p>)}
      </div>
      <small class="show-hint">Tap anywhere to close</small>
    </div>
  )
}

const TAXI: Partial<Record<City, { lang: string; please: string }>> = {
  tokyo: { lang: 'ja', please: 'この住所までお願いします。' },
  kyoto: { lang: 'ja', please: 'この住所までお願いします。' },
  osaka: { lang: 'ja', please: 'この住所までお願いします。' },
  seoul: { lang: 'ko', please: '이 주소로 가 주세요.' },
}

/** "Take me home": the stay's local address for a taxi driver. Null when no address is saved for the city. */
/** `base`: where you're staying when it isn't the city's saved base (a stay from Your trip). */
export function TaxiCard({ city, base, onClose }: { city: City; base?: Pick<Base, 'label' | 'name' | 'name_local' | 'address_local' | 'phone'>; onClose: () => void }) {
  const [bases] = useBases()
  const b = base ?? bases[city]
  if (!b?.address_local && !b?.name_local) return null
  const t = TAXI[city]
  return (
    <ShowCard label={`Address of ${b.name ?? b.label}`} lang={t?.lang} onClose={onClose} lines={[
      ...(t ? [{ text: t.please, local: true }] : []),
      ...(b.name_local ? [{ text: b.name_local, big: true }] : []),
      ...(b.address_local ? [{ text: b.address_local, big: true }] : []),
      ...(b.phone ? [{ text: b.phone }] : []),
      { text: `${b.name ?? b.label}, ${CITY[city].name}` },
    ]} />
  )
}
