import { isLocal } from './sync'

// Push notifications on this device (server/push.mjs sends them, the service worker in src/sw.ts shows them):
// whether this browser can have them, turning them on and off, and what to hear about. What you
// hear about is yours on every device; on or off is per device.

export type Kind = 'plan' | 'requests' | 'rsvp' | 'chat' | 'checkin'
export type Prefs = Record<Kind, boolean>
/** Why push can't work here: the help shown in Kit says what to do about each. */
export type Blocked = 'local' | 'insecure' | 'ios-old' | 'ios-browser' | 'unsupported' | 'denied' | 'no-worker' | 'push-service'
export interface PushStatus { blocked: Blocked | null; on: boolean; devices: number; prefs: Prefs; publicKey: string }
interface Server { publicKey: string; devices: { endpoint: string; at: string }[]; prefs: Prefs }

/** iPhone and iPad (iPadOS asks for desktop pages, so it looks like a Mac with a touch screen). */
export const isIos = (nav: Navigator = navigator) => /iPhone|iPad|iPod/.test(nav.userAgent) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1)

/** What stops push in this browser, or null when it can work. */
export function blocked(w: Window & typeof globalThis = window): Blocked | null {
  const nav = w.navigator
  if (!w.isSecureContext) return 'insecure'
  if (isIos(nav)) {
    // Web push came to iOS in 16.4, and only for sites added to the Home Screen.
    const [, major, minor] = (nav.userAgent.match(/OS (\d+)_(\d+)/) ?? nav.userAgent.match(/Version\/(\d+)\.(\d+)/) ?? []).map(Number)
    if (major && (major < 16 || (major === 16 && minor < 4))) return 'ios-old'
    if (!(nav as Navigator & { standalone?: boolean }).standalone && !w.matchMedia?.('(display-mode: standalone)').matches) return 'ios-browser'
  }
  if (!('serviceWorker' in nav) || !('PushManager' in w) || !('Notification' in w)) return 'unsupported'
  if (w.Notification.permission === 'denied') return 'denied'
  return null
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  if (!navigator.onLine) throw new Error('You are offline. Try again with a connection.')
  const r = await fetch(path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined })
  if (r.status === 401) { location.href = '/login'; throw new Error('Signed out.') }
  const data = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(data.message || `Server error ${r.status}.`)
  return data as T
}

const b64 = (bytes: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const unb64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
const subscription = async () => (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription() ?? null

function status(server: Server, sub: PushSubscription | null, why: Blocked | null): PushStatus {
  const on = !why && !!sub && Notification.permission === 'granted' && server.devices.some((d) => d.endpoint === sub.endpoint)
  return { blocked: why, on, devices: server.devices.length, prefs: server.prefs, publicKey: server.publicKey }
}

/** This device's state, and what the server keeps for you. */
export async function pushStatus(): Promise<PushStatus> {
  const off = { on: false, devices: 0, prefs: { plan: true, requests: true, rsvp: true, chat: true, checkin: true }, publicKey: '' }
  if (isLocal) return { blocked: 'local', ...off }
  const why = blocked()
  const server = await call<Server>('GET', '/api/push')
  if (why) return status(server, null, why)
  // The service worker installs on first open (a Home Screen app has its own, so it installs again
  // there), and push needs it active.
  if (!(await navigator.serviceWorker.getRegistration())?.active) return status(server, null, 'no-worker')
  return status(server, await subscription(), null)
}

/**
 * Turn notifications on here. Call it straight from a tap: iOS only asks for permission in one,
 * so the permission prompt comes before anything else is awaited.
 */
export async function enablePush(publicKey: string): Promise<PushStatus> {
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') return pushStatus()
  // subscribe() needs an active worker: wait for one still installing, never for one that isn't there.
  if (!(await navigator.serviceWorker.getRegistration())) return pushStatus()
  const reg = await navigator.serviceWorker.ready
  let sub = await reg.pushManager.getSubscription()
  // Made for other keys (the server's were made again): push services would refuse it.
  const key = sub?.options?.applicationServerKey
  if (sub && key && b64(key) !== publicKey) { await sub.unsubscribe(); sub = null }
  try {
    sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: unb64(publicKey) })
  } catch (e) {
    // The browser's push service refused: Brave unless Google push messaging is on, or it's out of reach.
    if ((e as Error).name === 'AbortError') return { ...(await pushStatus()), blocked: 'push-service' }
    throw e
  }
  return status(await call<Server>('POST', '/api/push/subscribe', { subscription: sub.toJSON() }), sub, null)
}

/** Turn notifications off here; your other devices keep theirs. */
export async function disablePush(): Promise<PushStatus> {
  const sub = await subscription()
  if (!sub) return pushStatus()
  const server = await call<Server>('POST', '/api/push/unsubscribe', { endpoint: sub.endpoint })
  await sub.unsubscribe()
  return status(server, null, null)
}

/** What you want to hear about, on all your devices. */
export async function setPushPrefs(prefs: Partial<Prefs>): Promise<Prefs> {
  return (await call<Server>('PUT', '/api/push/prefs', prefs)).prefs
}

/** Send a test notification to all your devices; returns how many took it. */
export async function sendTestPush(): Promise<number> {
  return (await call<{ sent: number }>('POST', '/api/push/test')).sent
}
