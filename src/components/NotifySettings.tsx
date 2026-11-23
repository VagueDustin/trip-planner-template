import { useEffect, useState } from 'preact/hooks'
import { disablePush, enablePush, isIos, pushStatus, sendTestPush, setPushPrefs, type Blocked, type Kind, type PushStatus } from '../lib/push'
import { Icon } from './Icon'
import { toast } from './Toast'
import '../styles/notify.css'

// Kit > Notifications: turn push notifications on for this device and choose what to hear about.

const BELL = 'M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0'
const KINDS: { id: Kind; label: string; note: string }[] = [
  { id: 'plan', label: 'Plan changes', note: 'Things added to, moved on or taken off your days' },
  { id: 'requests', label: 'Suggestions', note: 'Ideas people send, and what happens to yours' },
  { id: 'rsvp', label: "Who's in", note: 'When someone says they are in for something' },
  { id: 'chat', label: 'Group chat', note: 'Messages and locations the others send' },
  { id: 'checkin', label: 'Flight check-in', note: 'When online check-in opens for your flights, and where to do it' },
]

function help(why: Blocked): string {
  switch (why) {
    case 'local': return 'Notifications come from the trip server. Sign in on the trip site to turn them on.'
    case 'insecure': return "Notifications need the trip's https address. Open the site from there."
    case 'ios-old': return 'Notifications need iOS 16.4 or later. Update in Settings > General > Software Update.'
    case 'ios-browser': return 'On iPhone, notifications only work in the Home Screen app. In Safari, tap Share, then Add to Home Screen, and open Trip from your Home Screen.'
    case 'unsupported': return "This browser can't show notifications from websites. Try Safari, Chrome, Edge or Firefox."
    case 'denied': return isIos() ? 'Notifications are off for Trip. Turn them on in Settings > Notifications > Trip, then come back here.'
      : "Notifications are blocked for this site. Allow them in your browser's site settings, then reload."
    case 'no-worker': return 'The app is still setting up on this device. You can turn this on in a moment.'
    case 'push-service': return "This browser couldn't reach its push service. In Brave, turn on Use Google services for push messaging in Settings > Privacy and security, then try again."
  }
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

function line(s: PushStatus): string {
  const others = s.devices - (s.on ? 1 : 0)
  if (s.on) return others ? `On. Also on ${plural(others, 'other device')}.` : 'On. Changes to your days show up here.'
  if (others) return `Off here, on for ${plural(others, 'other device')}.`
  return s.blocked ? 'Off' : 'Off. Turn on to hear about changes to your days.'
}

export function NotifySettings() {
  const [s, setS] = useState<PushStatus | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    pushStatus().then(setS, (e: Error) => setError(e.message))
    // Back from Settings (permission, Brave's push setting): show what you changed there.
    const back = () => { if (document.visibilityState === 'visible') pushStatus().then(setS, () => {}) }
    document.addEventListener('visibilitychange', back)
    return () => document.removeEventListener('visibilitychange', back)
  }, [])
  // A first open installs the app's worker: check again once it's in.
  useEffect(() => { if (s?.blocked === 'no-worker') navigator.serviceWorker.ready.then(() => pushStatus().then(setS, () => {})) }, [s?.blocked])

  if (!s) return <p class="muted" role="status">{error ? `Couldn't check notifications. ${error}` : 'Checking notifications...'}</p>

  const run = async (f: () => Promise<PushStatus>) => {
    setBusy(true)
    try { setS(await f()) } catch (e) { toast((e as Error).message) }
    setBusy(false)
  }
  // iOS only asks for permission from a tap, so enablePush runs first thing in the click.
  const toggle = () => run(() => (s.on ? disablePush() : enablePush(s.publicKey)))
  const setKind = async (id: Kind, on: boolean) => {
    const was = s.prefs
    setS({ ...s, prefs: { ...was, [id]: on } })
    try { await setPushPrefs({ [id]: on }) } catch (e) { setS((now) => now && { ...now, prefs: was }); toast((e as Error).message) }
  }
  const test = async () => {
    setBusy(true)
    try {
      const sent = await sendTestPush()
      toast(sent ? `Sent to ${plural(sent, 'device')}. It can take a few seconds.` : 'No device took it. Turn notifications off and on again here.')
      if (!sent) setS(await pushStatus())
    } catch (e) { toast((e as Error).message) }
    setBusy(false)
  }

  return (
    <div class="ns">
      <div class={s.on ? 'ns-main on' : 'ns-main'}>
        <Icon path={BELL} size={22} />
        <span class="ns-text">
          <strong id="ns-this">This device</strong>
          <span class="muted" role="status">{line(s)}</span>
        </span>
        {/* The push service can come back, or you fixed it in settings: that one you can try again. */}
        <button class="ns-switch" role="switch" aria-checked={s.on} aria-labelledby="ns-this" disabled={busy || (!!s.blocked && s.blocked !== 'push-service' && !s.on)} onClick={toggle} />
      </div>
      {s.blocked && <p class="ns-help"><Icon name="info" size={18} /><span>{help(s.blocked)}</span></p>}
      {s.devices > 0 && (
        <>
          <fieldset class="ns-kinds">
            <legend class="eyebrow">What to hear about <span>on all your devices</span></legend>
            {KINDS.map((k) => (
              <label class="ns-kind">
                <input type="checkbox" checked={s.prefs[k.id]} onChange={(e) => setKind(k.id, e.currentTarget.checked)} />
                <span><strong>{k.label}</strong><small>{k.note}</small></span>
              </label>
            ))}
          </fieldset>
          <button class="btn" onClick={test} disabled={busy}><Icon name="send" size={18} />Send a test</button>
        </>
      )}
    </div>
  )
}
