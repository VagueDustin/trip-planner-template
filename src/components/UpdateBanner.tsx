import { useEffect, useState } from 'preact/hooks'

/** Offers a new version without reloading under you in the middle of something. */
export function UpdateBanner() {
  const [apply, setApply] = useState<(() => void) | null>(null)
  const [busy, setBusy] = useState(false) // a new version can take a few seconds to download before the reload
  useEffect(() => {
    const on = (e: Event) => setApply(() => (e as CustomEvent<() => void>).detail)
    addEventListener('trip:update', on)
    return () => removeEventListener('trip:update', on)
  }, [])
  if (!apply) return null
  return (
    <div class="update" role="status">
      <span>New version ready</span>
      <button class="btn primary" disabled={busy} onClick={() => { setBusy(true); apply() }}>{busy ? 'Updating…' : 'Update'}</button>
      <button class="btn" onClick={() => setApply(null)}>Later</button>
    </div>
  )
}
