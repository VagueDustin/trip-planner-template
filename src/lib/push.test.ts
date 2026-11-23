import { afterEach, describe, expect, it, vi } from 'vitest'
import { blocked, isIos } from './push'

const IPHONE = (v: string) => `Mozilla/5.0 (iPhone; CPU iPhone OS ${v} like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${v.replace('_', '.')} Mobile/15E148 Safari/604.1`
const IPAD = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15'
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36'

/** A browser window with just what blocked() looks at; push works unless told otherwise. */
function win({ ua = ANDROID, secure = true, standalone, displayStandalone = false, push = true, permission = 'default', platform = 'Linux armv8l', touch = 5 }:
  { ua?: string; secure?: boolean; standalone?: boolean; displayStandalone?: boolean; push?: boolean; permission?: NotificationPermission; platform?: string; touch?: number } = {}) {
  const navigator = { userAgent: ua, platform, maxTouchPoints: touch, standalone, ...(push ? { serviceWorker: {} } : {}) }
  return {
    isSecureContext: secure, navigator, matchMedia: (q: string) => ({ matches: displayStandalone && q === '(display-mode: standalone)' }),
    ...(push ? { PushManager: class {}, Notification: { permission } } : {}),
  } as unknown as Window & typeof globalThis
}

describe('blocked', () => {
  it('lets Android, desktop and the iPhone home-screen app through', () => {
    expect(blocked(win())).toBeNull()
    expect(blocked(win({ ua: IPHONE('17_5'), standalone: true, platform: 'iPhone' }))).toBeNull()
    expect(blocked(win({ ua: IPHONE('16_4'), displayStandalone: true, platform: 'iPhone' }))).toBeNull()
    expect(blocked(win({ ua: IPAD, platform: 'MacIntel', standalone: true }))).toBeNull()
  })
  it('needs https', () => expect(blocked(win({ secure: false }))).toBe('insecure'))
  it('on iPhone: iOS 16.4 or later, opened from the Home Screen', () => {
    expect(blocked(win({ ua: IPHONE('16_3'), standalone: true, platform: 'iPhone' }))).toBe('ios-old')
    expect(blocked(win({ ua: IPHONE('15_8'), standalone: true, platform: 'iPhone' }))).toBe('ios-old')
    // Safari tabs have no PushManager: the advice is the Home Screen, not "this browser can't".
    expect(blocked(win({ ua: IPHONE('18_1'), platform: 'iPhone', push: false }))).toBe('ios-browser')
    expect(blocked(win({ ua: IPAD, platform: 'MacIntel', push: false }))).toBe('ios-browser')
  })
  it('browsers without push, and permission you turned down', () => {
    expect(blocked(win({ push: false }))).toBe('unsupported')
    expect(blocked(win({ permission: 'denied' }))).toBe('denied')
    expect(blocked(win({ ua: IPHONE('17_5'), standalone: true, platform: 'iPhone', permission: 'denied' }))).toBe('denied')
    expect(blocked(win({ permission: 'granted' }))).toBeNull()
  })
  it('tells an iPad from a Mac by its touch screen', () => {
    expect(isIos({ userAgent: IPAD, platform: 'MacIntel', maxTouchPoints: 5 } as Navigator)).toBe(true)
    expect(isIos({ userAgent: IPAD, platform: 'MacIntel', maxTouchPoints: 0 } as Navigator)).toBe(false)
    expect(isIos({ userAgent: ANDROID, platform: 'Linux', maxTouchPoints: 5 } as Navigator)).toBe(false)
  })
})

/**
 * push.ts on a signed-in Android phone whose service worker is active, or still installing (a first
 * open), and whose push service takes the subscription or refuses it with `fail`.
 */
async function load({ active = true, fail = '' } = {}) {
  const endpoint = 'https://fcm.googleapis.com/fcm/send/x'
  const reg = {
    active: active ? {} : null,
    pushManager: {
      getSubscription: async () => null,
      subscribe: vi.fn(async () => {
        if (!reg.active) throw new DOMException('Subscribing for push requires an active service worker', 'InvalidStateError')
        if (fail) throw new DOMException('Registration failed - push service error', fail)
        return { endpoint, toJSON: () => ({ endpoint }) }
      }),
    },
  }
  let activate = () => {}
  const ready = new Promise((ok) => { if (active) ok(reg); else activate = () => { reg.active = {}; ok(reg) } })
  const w = win()
  const N = w.Notification as { permission: NotificationPermission; requestPermission?: () => Promise<NotificationPermission> }
  N.requestPermission = async () => (N.permission = 'granted')
  Object.assign(w.navigator, { onLine: true, serviceWorker: { getRegistration: async () => reg, ready } })
  const devices: { endpoint: string; at: string }[] = []
  vi.stubGlobal('window', w)
  vi.stubGlobal('navigator', w.navigator)
  vi.stubGlobal('Notification', N)
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    if (path === '/api/push/subscribe') devices.push({ endpoint: JSON.parse(String(init?.body)).subscription.endpoint, at: '' })
    return Response.json({ publicKey: 'BAAA', devices, prefs: { plan: true, requests: true, rsvp: true } })
  })
  vi.stubEnv('DEV', false) // not `npm run dev`, where there is no server
  vi.resetModules()
  return { push: await import('./push'), subscribe: reg.pushManager.subscribe, activate }
}

describe('turning it on', () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs() })

  it('waits for a worker that is still installing, as on a fresh Home Screen app', async () => {
    const { push, subscribe, activate } = await load({ active: false })
    expect((await push.pushStatus()).blocked).toBe('no-worker')
    const on = push.enablePush('BAAA')
    await new Promise((ok) => setTimeout(ok))
    expect(subscribe).not.toHaveBeenCalled()
    activate()
    expect(await on).toMatchObject({ blocked: null, on: true, devices: 1 })
  })

  it("says so when the browser's push service refuses, as Brave's does unless you turn it on", async () => {
    const { push } = await load({ fail: 'AbortError' })
    expect(await push.enablePush('BAAA')).toMatchObject({ blocked: 'push-service', on: false })
  })
})
