// Moving to a new version of the app when you tap Update (components/UpdateBanner.tsx, main.tsx).

/** How long Update waits for the new version to take over before reloading anyway. */
const GIVE_UP_MS = 10_000

/** Resolves once a worker has finished installing (installed, or redundant if that failed). */
const installed = (w: ServiceWorker) => new Promise<void>((ok) => {
  const done = () => { if (w.state !== 'installing') { w.removeEventListener('statechange', done); ok() } }
  w.addEventListener('statechange', done)
  done()
})

/**
 * Switch to the version waiting in `reg` and reload onto it.
 *
 * It asks for the newest sw.js first and waits while one installs: a worker the old version left
 * waiting (it imported push-sw.js, which content blockers drop) ignores Update, and the fixed one
 * replaces it. It reloads by itself once the new worker is active, because a hard-refreshed page isn't
 * controlled by any service worker, so it never hears that the new one took over.
 */
export async function applyUpdate(reg: ServiceWorkerRegistration | undefined, reload = () => location.reload()) {
  if (!reg) return reload()
  await reg.update().catch(() => {}) // offline: go with what's already waiting
  if (reg.installing) await installed(reg.installing)
  const next = reg.waiting
  if (!next) return reload() // already active, from another tab: load it
  next.addEventListener('statechange', () => { if (next.state === 'activated') reload() })
  next.postMessage({ type: 'SKIP_WAITING' })
  setTimeout(reload, GIVE_UP_MS)
}
