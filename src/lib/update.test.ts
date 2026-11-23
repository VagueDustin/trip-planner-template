import { afterEach, describe, expect, it, vi } from 'vitest'
import { applyUpdate } from './update'

// A service worker as the page sees it: a state, statechange events, and messages it may act on.
class Worker extends EventTarget {
  got: unknown[] = []
  state: ServiceWorkerState
  onMessage?: (w: Worker) => void
  constructor(state: ServiceWorkerState, onMessage?: (w: Worker) => void) { super(); this.state = state; this.onMessage = onMessage }
  postMessage(m: unknown) { this.got.push(m); this.onMessage?.(this) }
  set(state: ServiceWorkerState) { this.state = state; this.dispatchEvent(new Event('statechange')) }
}
const SKIP = { type: 'SKIP_WAITING' }
const activates = (w: Worker) => setTimeout(() => w.set('activated'), 5) // what the fixed sw.js does on SKIP_WAITING
interface Reg { waiting: Worker | null; installing: Worker | null; update: () => Promise<unknown> }
const reg = (r: Partial<Reg>): Reg => ({ waiting: null, installing: null, update: async () => {}, ...r })
const run = (r: Reg | undefined, reload: () => void) => applyUpdate(r as unknown as ServiceWorkerRegistration | undefined, reload)

afterEach(() => { vi.useRealTimers() })

describe('applyUpdate', () => {
  it('tells the waiting version to take over and reloads once it has, so a hard-refreshed page (no controller) moves too', async () => {
    const waiting = new Worker('installed', activates), reload = vi.fn()
    await run(reg({ waiting }), reload)
    expect(waiting.got).toEqual([SKIP])
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
  })

  it('gets the newest sw.js first: a worker the old version left waiting ignores Update, the fixed one replaces it', async () => {
    const stale = new Worker('installed'), fresh = new Worker('installing', activates), reload = vi.fn()
    const r = reg({ waiting: stale })
    r.update = async () => {
      r.installing = fresh
      setTimeout(() => { r.installing = null; r.waiting = fresh; fresh.set('installed') }, 5) // precaching takes a moment
    }
    await run(r, reload)
    expect(stale.got).toEqual([])
    expect(fresh.got).toEqual([SKIP])
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
  })

  it('still sends Update when there is no network to check for a newer version', async () => {
    const waiting = new Worker('installed', activates), reload = vi.fn()
    await run(reg({ waiting, update: () => Promise.reject(new Error('offline')) }), reload)
    expect(waiting.got).toEqual([SKIP])
    await vi.waitFor(() => expect(reload).toHaveBeenCalledOnce())
  })

  it('reloads straight away when nothing is waiting any more (another tab already updated)', async () => {
    const reload = vi.fn()
    await run(reg({}), reload)
    expect(reload).toHaveBeenCalledOnce()
    await run(undefined, reload)
    expect(reload).toHaveBeenCalledTimes(2)
  })

  it('reloads after a while even if the new version never says it took over', async () => {
    vi.useFakeTimers()
    const waiting = new Worker('installed'), reload = vi.fn()
    await run(reg({ waiting }), reload)
    expect(reload).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(reload).toHaveBeenCalledOnce()
  })
})
