import { useEffect, useState } from 'preact/hooks'
import { TRIP_NAME, TRIP_TAGLINE } from '../data/trip'
import { useApp } from '../ctx'
import { useChat } from '../lib/social'
import type { Route } from '../store'
import { chatSeen } from '../views/ChatView'
import { Icon } from './Icon'

// Bottom tabs on phones; the same links become a left rail on laptops (index.css). Chat counts what's unread.
const TABS = [
  { href: '#/', view: ['today', 'day', 'days'], label: 'Today', icon: 'today' },
  { href: '#/explore', view: ['explore', 'nearby'], label: 'Explore', icon: 'compass' },
  { href: '#/ask', view: ['ask'], label: 'Ask', icon: 'sparkle', cls: 'tab-ask' },
  { href: '#/map', view: ['map'], label: 'Map', icon: 'map' },
  { href: '#/chat', view: ['chat'], label: 'Chat', icon: 'chat' },
  { href: '#/kit', view: ['kit', 'been'], label: 'Kit', icon: 'kit' },
] as const

/** Messages from the others since this device last had the chat open. */
function useUnread() {
  const { user } = useApp()
  const chat = useChat()
  const [seen, setSeen] = useState(chatSeen)
  useEffect(() => {
    const on = () => setSeen(chatSeen())
    addEventListener('trip:chat-seen', on)
    return () => removeEventListener('trip:chat-seen', on)
  }, [])
  return chat.filter((m) => m.by !== (user || 'me') && m.at > seen).length
}

export function TabBar({ route }: { route: Route }) {
  const unread = useUnread()
  return (
    <nav class="tabbar" aria-label="Sections">
      <div class="rail-brand"><strong>{TRIP_NAME}</strong><span>{TRIP_TAGLINE}</span></div>
      {TABS.map((t) => {
        const on = (t.view as readonly string[]).includes(route.view)
        return (
          <a href={t.href} class={`tab ${'cls' in t ? t.cls : ''}${on ? ' on' : ''}`} aria-current={on ? 'page' : undefined}>
            <span class="tab-icon"><Icon name={t.icon} size={'cls' in t ? 22 : 21} />
              {t.icon === 'chat' && unread > 0 && !on && <b class="tab-badge" aria-label={`${unread} unread`}>{unread > 9 ? '9+' : unread}</b>}</span>
            <span>{t.label}</span>
          </a>
        )
      })}
    </nav>
  )
}
