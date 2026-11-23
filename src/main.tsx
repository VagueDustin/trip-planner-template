import { render } from 'preact'
import { registerSW } from 'virtual:pwa-register'
import './index.css'
import { App } from './app.tsx'
import { startSync } from './lib/sync'
import { applyTheme } from './lib/theme'
import { applyUpdate } from './lib/update'

applyTheme()
render(<App />, document.getElementById('app')!)
startSync()

// Precache the app and data for offline use. A new version waits until you tap Update.
let reg: ServiceWorkerRegistration | undefined
registerSW({
  immediate: true,
  onNeedRefresh: () => dispatchEvent(new CustomEvent('trip:update', { detail: () => applyUpdate(reg) })),
  // A home-screen app can stay open for days: look for a new version hourly while it's on screen,
  // each time you come back to it, and now (a hard refresh skips the service worker, so it doesn't look).
  onRegisteredSW: (_url, r) => {
    if (!r) return
    reg = r
    const check = () => { if (document.visibilityState === 'visible' && navigator.onLine && !r.installing) r.update().catch(() => {}) }
    check()
    setInterval(check, 3600_000)
    document.addEventListener('visibilitychange', check)
  },
})
