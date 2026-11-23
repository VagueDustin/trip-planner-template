// The group chat (lib/social.ts): messages and shared spots for everyone on the trip, with Google
// Maps links on each spot. Kept with the shared state on the server; polled faster while open.
import { useEffect, useRef, useState } from 'preact/hooks'
import { parseMapsLink } from '../components/AddPlan'
import { Icon } from '../components/Icon'
import { ago } from '../components/Suggestions'
import { toast } from '../components/Toast'
import { useApp } from '../ctx'
import { displayName } from '../data/trip'
import { directionsUrl } from '../lib/geo'
import { deleteChat, refreshChat, sendChat, useChat, type ChatPin } from '../lib/social'
import '../styles/chat.css'

const POLL_MS = 8000
const SEEN = 'chatSeen'

/** Google Maps on that exact spot (opens the app on a phone). */
export const pinUrl = (p: ChatPin) => `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lon}`

/** When this device last had the chat open, for the tab's unread count. */
export const chatSeen = () => { try { return localStorage.getItem(SEEN) ?? '' } catch { return '' } }
const markSeen = (at: string) => { try { localStorage.setItem(SEEN, at) } catch { /* private mode */ } }

const fail = (e: unknown) => toast((e as Error).message)

export function ChatView() {
  const { user, canEdit } = useApp()
  const chat = useChat()
  const me = user || 'me'
  const [text, setText] = useState('')
  const [pin, setPin] = useState<ChatPin | null>(null)
  const [picking, setPicking] = useState(false)
  const [link, setLink] = useState('')
  const [busy, setBusy] = useState(false)
  const end = useRef<HTMLDivElement>(null)

  useEffect(() => {
    refreshChat()
    const id = setInterval(() => document.visibilityState === 'visible' && refreshChat(), POLL_MS)
    return () => clearInterval(id)
  }, [])
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'end' })
    const last = chat.at(-1)
    if (last) markSeen(last.at)
    dispatchEvent(new CustomEvent('trip:chat-seen'))
  }, [chat.length])

  const here = () => {
    if (!navigator.geolocation) return toast("This device can't share its location. Paste a Google Maps link instead.")
    navigator.geolocation.getCurrentPosition(
      (p) => { setPin({ lat: +p.coords.latitude.toFixed(6), lon: +p.coords.longitude.toFixed(6), label: pin?.label }); setPicking(false) },
      (e) => toast(e.code === 1 ? 'Location is turned off for this site.' : "Can't find your location right now."), // 1 = denied
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 30000 })
  }
  const fromLink = (v: string) => {
    setLink(v)
    const p = parseMapsLink(v)
    if (p) { setPin({ ...p, label: pin?.label }); setPicking(false); setLink('') }
  }

  const send = (e: Event) => {
    e.preventDefault()
    if (!text.trim() && !pin) return
    setBusy(true)
    sendChat(text, user, pin ? { ...pin, label: pin.label?.trim() || undefined } : undefined)
      .then(() => { setText(''); setPin(null) }).catch(fail).finally(() => setBusy(false))
  }

  return (
    <div class="chat">
      <header class="chat-head">
        <h1 class="page-title">Group chat</h1>
        <p class="muted">Everyone on the trip sees this. Share a spot and the others get a Google Maps link to it.</p>
      </header>

      <ol class="chat-list" aria-live="polite">
        {!chat.length && <li class="empty">No messages yet. Say hi, or share where you are.</li>}
        {chat.map((m) => {
          const mine = m.by === me
          return (
            <li key={m.id} class={`chat-msg${mine ? ' mine' : ''}`}>
              <p class="chat-meta"><strong>{mine ? 'You' : displayName(m.by)}{m.via && <span class="chat-via"> via Claude</span>}</strong><span>{ago(m.at)}</span></p>
              <div class="chat-bubble">
                {m.text && <p class="chat-text">{m.text}</p>}
                {m.pin && (
                  <div class="chat-pin">
                    <p><Icon name="pin" size={16} /><span>{m.pin.label || `${m.pin.lat.toFixed(5)}, ${m.pin.lon.toFixed(5)}`}</span></p>
                    <div class="chat-pin-links">
                      <a class="btn sm" href={pinUrl(m.pin)} target="_blank" rel="noopener"><Icon name="map" size={16} />Open in Maps</a>
                      <a class="btn sm primary" href={directionsUrl(m.pin.lat, m.pin.lon)} target="_blank" rel="noopener"><Icon name="route" size={16} />Directions</a>
                    </div>
                  </div>
                )}
                {(mine || canEdit) && (
                  <button class="chat-del" aria-label="Delete message" title="Delete"
                    onClick={() => confirm('Delete this message for everyone?') && deleteChat(m.id).catch(fail)}><Icon name="trash" size={14} /></button>
                )}
              </div>
            </li>
          )
        })}
      </ol>
      <div ref={end} />

      <form class="chat-form" onSubmit={send}>
        {pin && (
          <div class="chat-draft-pin">
            <Icon name="pin" size={16} />
            <input class="input" maxLength={80} placeholder="Name this spot (optional)" value={pin.label ?? ''}
              onInput={(e) => setPin({ ...pin, label: e.currentTarget.value })} aria-label="Name of the spot" />
            <a class="btn sm ghost" href={pinUrl(pin)} target="_blank" rel="noopener" aria-label="Check it in Google Maps"><Icon name="external" size={16} /></a>
            <button type="button" class="btn sm ghost" onClick={() => setPin(null)} aria-label="Remove the spot"><Icon name="x" size={16} /></button>
          </div>
        )}
        {picking && !pin && (
          <div class="chat-picker">
            <button type="button" class="btn" onClick={here}><Icon name="locate" size={18} />Where I am now</button>
            <input class="input" value={link} placeholder="or paste a Google Maps link" aria-label="Google Maps link"
              onInput={(e) => fromLink(e.currentTarget.value)} />
            {link && !parseMapsLink(link) && <p class="plan-hint"><Icon name="alert" size={14} />No spot in that link. Short maps.app.goo.gl links don't carry one: open it, then copy the full link.</p>}
          </div>
        )}
        <div class="chat-compose">
          <button type="button" class={`btn ghost${picking || pin ? ' on' : ''}`} aria-label="Share a location" aria-pressed={picking || !!pin}
            onClick={() => setPicking(!picking)}><Icon name="pin" size={20} /></button>
          <label class="sr-only" for="chat-text">Message</label>
          <textarea id="chat-text" class="input" rows={1} maxLength={2000} value={text} placeholder="Message the group"
            onInput={(e) => setText(e.currentTarget.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && matchMedia('(hover: hover)').matches) send(e) }} />
          <button class="btn primary" disabled={busy || (!text.trim() && !pin)} aria-label="Send"><Icon name="send" size={18} /></button>
        </div>
      </form>
    </div>
  )
}
